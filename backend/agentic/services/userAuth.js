/**
 * userAuth — shared sign-in helpers: the SSO domain list, matching a
 * Microsoft identity to a local account, and login tracking.
 */

/** SSO_ALLOWED_DOMAIN: comma-separated, e.g. "ipsaecorp.com,ipsaecorp.org". */
function allowedDomains(raw = process.env.SSO_ALLOWED_DOMAIN) {
  const list = String(raw || '')
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean);
  return list.length ? list : ['ipsaecorp.com'];
}

function isAllowedDomain(email, domains = allowedDomains()) {
  const at = String(email || '').lastIndexOf('@');
  if (at === -1) return false;
  return domains.includes(String(email).slice(at + 1).trim().toLowerCase());
}

/**
 * Tenant-verified addresses from Graph /me, primary first: mail,
 * userPrincipalName, then SMTP proxyAddresses. otherMails is left out on
 * purpose: it is not verified by the tenant, so it must not unlock an account.
 */
function graphAddresses(me) {
  const out = [];
  const add = (v) => {
    const e = String(v || '').trim().toLowerCase();
    if (e.includes('@') && !out.includes(e)) out.push(e);
  };
  add(me?.mail);
  add(me?.userPrincipalName);
  for (const p of me?.proxyAddresses || []) {
    const m = /^smtp:(.+)$/i.exec(String(p));
    if (m) add(m[1]);
  }
  return out;
}

/** Local account for a Microsoft identity: ms_object_id first, then any address. */
async function findMicrosoftUser(db, objectId, addresses) {
  if (objectId) {
    const byOid = await db.query('SELECT * FROM users WHERE ms_object_id = $1', [objectId]);
    if (byOid.rows[0]) return byOid.rows[0];
  }
  if (!addresses.length) return null;
  const byEmail = await db.query(
    `SELECT * FROM users WHERE LOWER(email) = ANY($1::text[])
     ORDER BY array_position($1::text[], LOWER(email)), id
     LIMIT 1`,
    [addresses]
  );
  return byEmail.rows[0] || null;
}

/** Never throws: a tracking failure must not block a login. */
async function recordLogin(db, userId, method, req) {
  try {
    await db.query(
      'UPDATE users SET last_login_at = NOW(), last_login_method = $2 WHERE id = $1',
      [userId, method]
    );
    await db.query(
      'INSERT INTO user_login_events (user_id, method, ip, user_agent) VALUES ($1, $2, $3, $4)',
      [userId, method, req?.ip || null, String(req?.get?.('user-agent') || '').slice(0, 500) || null]
    );
  } catch (err) {
    console.warn(`login tracking failed for user ${userId}: ${err.message}`);
  }
}

module.exports = { allowedDomains, isAllowedDomain, graphAddresses, findMicrosoftUser, recordLogin };
