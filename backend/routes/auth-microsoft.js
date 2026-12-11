/**
 * /api/auth/microsoft — Microsoft Entra ID SSO (authorization-code flow).
 *
 * Flow: GET /api/auth/microsoft → 302 to login.microsoftonline.com →
 * GET /api/auth/microsoft/callback (proxied through the frontend domain so
 * the session cookie lands on the web origin) → session cookie → /dashboards.
 *
 * Provisioning rules:
 *  - Accounts are matched by Entra object id, then by any tenant-verified
 *    address (mail, UPN, proxyAddresses), case-insensitive.
 *  - Unknown sign-ins in an SSO_ALLOWED_DOMAIN domain (comma-separated,
 *    default ipsaecorp.com) are auto-provisioned as role 'user' with NO data
 *    sources until an admin grants them.
 *  - Other addresses must be pre-created by an admin.
 *  - Existing users keep their role and data access; we attach ms_object_id
 *    and clear must_change_password (Microsoft proved who they are).
 */
const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { isConfigured, GRAPH } = require('../agentic/services/msGraph');
const { allowedDomains, isAllowedDomain, graphAddresses, findMicrosoftUser, recordLogin } = require('../agentic/services/userAuth');

const COOKIE_OPTS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

function frontendUrl() {
  return process.env.FRONTEND_URL || 'http://localhost:3000';
}

function redirectUri() {
  return process.env.MS_GRAPH_REDIRECT_URI || `${frontendUrl()}/api/auth/microsoft/callback`;
}

module.exports = function microsoftAuthRoutes(dbPool) {
  const router = express.Router();

  async function fetchMe(accessToken) {
    const headers = { Authorization: `Bearer ${accessToken}` };
    for (const select of ['id,displayName,mail,userPrincipalName,proxyAddresses', 'id,displayName,mail,userPrincipalName']) {
      const res = await fetch(`${GRAPH}/me?$select=${select}`, { headers });
      if (res.ok) return res.json();
    }
    return null;
  }

  // New SSO accounts start with an empty grant (no data sources).
  async function provisionUser(me, email) {
    const randomHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 12);
    const client = await dbPool.connect();
    try {
      await client.query('BEGIN');
      const created = await client.query(
        `INSERT INTO users (email, name, password_hash, role, is_active, must_change_password, ms_object_id, auth_provider)
         VALUES ($1, $2, $3, 'user', true, false, $4, 'microsoft') RETURNING *`,
        [email, me.displayName || null, randomHash, me.id]
      );
      await client.query(
        `INSERT INTO user_data_access (user_id, sources, updated_by, updated_at) VALUES ($1, '{}', NULL, NOW())`,
        [created.rows[0].id]
      );
      await client.query('COMMIT');
      console.log(`👤 SSO auto-provisioned user ${created.rows[0].id} (no data sources until granted)`);
      return created.rows[0];
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      // A concurrent sign-in created the same account first.
      if (err.code === '23505') {
        const existing = await findMicrosoftUser(dbPool, me.id, [email]);
        if (existing) return existing;
      }
      throw err;
    } finally {
      client.release();
    }
  }

  router.get('/microsoft', (_req, res) => {
    if (!isConfigured()) {
      return res.redirect(`${frontendUrl()}/login?error=sso_not_configured`);
    }
    const state = jwt.sign({ p: 'ms_oauth' }, process.env.JWT_SECRET, { expiresIn: '10m' });
    const params = new URLSearchParams({
      client_id: process.env.MS_GRAPH_CLIENT_ID,
      response_type: 'code',
      redirect_uri: redirectUri(),
      response_mode: 'query',
      scope: 'openid profile email User.Read',
      state,
    });
    res.redirect(
      `https://login.microsoftonline.com/${process.env.MS_GRAPH_TENANT_ID}/oauth2/v2.0/authorize?${params}`
    );
  });

  router.get('/microsoft/callback', async (req, res) => {
    const fail = (code) => res.redirect(`${frontendUrl()}/login?error=${code}`);
    try {
      const { code, state, error } = req.query;
      if (error) return fail('sso_denied');
      if (!code || !state) return fail('sso_failed');
      try {
        jwt.verify(state, process.env.JWT_SECRET);
      } catch (_e) {
        return fail('sso_failed');
      }

      // Exchange code for a delegated token
      const tokenRes = await fetch(
        `https://login.microsoftonline.com/${process.env.MS_GRAPH_TENANT_ID}/oauth2/v2.0/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: process.env.MS_GRAPH_CLIENT_ID,
            client_secret: process.env.MS_GRAPH_CLIENT_SECRET,
            grant_type: 'authorization_code',
            code: String(code),
            redirect_uri: redirectUri(),
            scope: 'openid profile email User.Read',
          }),
        }
      );
      const tokens = await tokenRes.json();
      if (!tokenRes.ok) {
        console.warn('MS token exchange failed:', tokens.error_description || tokens.error);
        return fail('sso_failed');
      }

      // Who signed in?
      const me = await fetchMe(tokens.access_token);
      if (!me?.id) return fail('sso_failed');
      const addresses = graphAddresses(me);
      if (!addresses.length) return fail('sso_failed');

      // Find or provision the local user
      let user = await findMicrosoftUser(dbPool, me.id, addresses);
      if (!user) {
        const domains = allowedDomains();
        if (!addresses.some((a) => isAllowedDomain(a, domains))) return fail('not_authorized');
        user = await provisionUser(me, addresses[0]);
      }
      if (!user.is_active) return fail('account_disabled');
      if (user.ms_object_id && user.ms_object_id !== me.id) {
        console.warn(`SSO: user ${user.id} re-linked to a different Entra object id`);
      }
      const updated = await dbPool.query(
        `UPDATE users SET ms_object_id = $1, auth_provider = 'microsoft', name = COALESCE(name, $2),
                must_change_password = false
         WHERE id = $3 RETURNING *`,
        [me.id, me.displayName || null, user.id]
      );
      user = updated.rows[0];
      await recordLogin(dbPool, user.id, 'microsoft', req);

      const session = jwt.sign(
        { sub: user.id, role: user.role, tv: user.token_version || 0 },
        process.env.JWT_SECRET,
        { expiresIn: '7d' }
      );
      res.cookie('session', session, COOKIE_OPTS);
      res.redirect(`${frontendUrl()}/dashboards`);
    } catch (err) {
      console.error('MS SSO callback error:', err.message);
      fail('sso_failed');
    }
  });

  return router;
};
