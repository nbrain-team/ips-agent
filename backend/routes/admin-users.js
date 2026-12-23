/**
 * /api/admin/users — user management: list, create, set role, activate,
 * reset/set password, and data-source permissions. Admin (or user_manager for
 * non-role changes). Data-source permissions are admin-only.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const requireAdminFactory = require('../middleware/requireAdmin');
const requireUserManagerFactory = require('../middleware/requireUserManager');
const dataAccess = require('../agentic/services/dataAccess');
const { isAllowedDomain } = require('../agentic/services/userAuth');
const privateMail = require('../agentic/config/privateMail');

const ROLES = ['user', 'user_manager', 'admin'];

module.exports = function adminUsersRoutes(dbPool, billingDbPool = null) {
  const router = express.Router();
  const requireAdmin = requireAdminFactory(dbPool);
  const requireUserManager = requireUserManagerFactory(dbPool);

  async function audit(actorId, targetId, action, details) {
    await dbPool
      .query(
        `INSERT INTO user_admin_audit (actor_user_id, target_user_id, action, details)
         VALUES ($1, $2, $3, $4)`,
        [actorId || null, targetId || null, action, details ? JSON.stringify(details) : null]
      )
      .catch((err) => console.warn(`user_admin_audit insert failed: ${err.message}`));
  }

  async function saveDataSources(userId, sources, actorId) {
    if (sources === null) {
      await dbPool.query('DELETE FROM user_data_access WHERE user_id = $1', [userId]);
      return;
    }
    await dbPool.query(
      `INSERT INTO user_data_access (user_id, sources, updated_by, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (user_id) DO UPDATE
         SET sources = EXCLUDED.sources, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [userId, sources, actorId]
    );
  }

  router.get('/data-sources', requireUserManager, (_req, res) => {
    res.json({ sources: dataAccess.catalog({ billingDbPool }) });
  });

  router.get('/', requireUserManager, async (_req, res) => {
    const result = await dbPool.query(
      `SELECT u.id, u.email, u.name, u.role, u.is_active, u.must_change_password, u.created_at,
              u.last_login_at, u.last_login_method,
              a.sources AS data_sources, a.updated_at AS data_sources_updated_at
       FROM users u
       LEFT JOIN user_data_access a ON a.user_id = u.id
       ORDER BY u.created_at ASC`
    );
    res.json(result.rows);
  });

  router.post('/', requireUserManager, async (req, res) => {
    const { email, name, role, password } = req.body || {};
    if (!email) return res.status(400).json({ error: 'email required' });
    // IPS rule: manually created users outside the SSO_ALLOWED_DOMAIN domains
    // default to admin (they can see all mailboxes). IPS-domain users default to 'user'.
    const defaultRole = isAllowedDomain(email) ? 'user' : 'admin';
    const finalRole = ROLES.includes(role) ? role : defaultRole;
    if (finalRole === 'admin' && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only admins can create admins' });
    }
    // An account under a private person's address would open their mailbox.
    if (privateMail.personFor(email) && !privateMail.samePerson(email, req.user.email)) {
      return res.status(403).json({ error: `Only ${privateMail.personFor(email).name} can add an account with this address` });
    }
    let sources = null;
    if (req.body?.data_sources !== undefined) {
      if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Only admins can set data-source permissions' });
      }
      try {
        sources = dataAccess.normalizeSources(req.body.data_sources);
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }
    const tempPassword = password || crypto.randomBytes(9).toString('base64url');
    const hash = await bcrypt.hash(tempPassword, 12);
    try {
      const result = await dbPool.query(
        `INSERT INTO users (email, name, password_hash, role, must_change_password)
         VALUES (LOWER($1), $2, $3, $4, true)
         RETURNING id, email, name, role`,
        [email, name || null, hash, finalRole]
      );
      const user = result.rows[0];
      if (sources !== null && finalRole !== 'admin') await saveDataSources(user.id, sources, req.user.id);
      await audit(req.user.id, user.id, 'user_created', { role: finalRole, data_sources: sources });
      res.json({ user: { ...user, data_sources: finalRole === 'admin' ? null : sources }, temp_password: tempPassword });
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ error: 'Email already exists' });
      throw err;
    }
  });

  router.put('/:id', requireAdmin, async (req, res) => {
    const { role, is_active, name } = req.body || {};
    if (role !== undefined && !ROLES.includes(role)) {
      return res.status(400).json({ error: `role must be one of: ${ROLES.join(', ')}` });
    }
    const sets = [];
    const params = [];
    if (role !== undefined) { params.push(role); sets.push(`role = $${params.length}`); }
    if (is_active !== undefined) { params.push(is_active); sets.push(`is_active = $${params.length}`); }
    if (name !== undefined) { params.push(name); sets.push(`name = $${params.length}`); }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to update' });
    // Role change or deactivation must revoke the user's existing sessions.
    if (role !== undefined || is_active === false) {
      sets.push('token_version = token_version + 1');
    }
    params.push(req.params.id);
    const result = await dbPool.query(
      `UPDATE users SET ${sets.join(', ')} WHERE id = $${params.length}
       RETURNING id, email, name, role, is_active`,
      params
    );
    if (!result.rowCount) return res.status(404).json({ error: 'User not found' });
    await audit(req.user.id, result.rows[0].id, 'user_updated', { role, is_active, name });
    res.json(result.rows[0]);
  });

  // data_sources: null = every source; [] or a list = only those.
  router.put('/:id/data-access', requireAdmin, async (req, res) => {
    let sources;
    try {
      sources = dataAccess.normalizeSources(req.body?.data_sources);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    const target = await dbPool.query('SELECT id, role FROM users WHERE id = $1', [req.params.id]);
    if (!target.rowCount) return res.status(404).json({ error: 'User not found' });
    await saveDataSources(target.rows[0].id, sources, req.user.id);
    await audit(req.user.id, target.rows[0].id, 'data_access_updated', { data_sources: sources });
    res.json({ id: target.rows[0].id, data_sources: sources });
  });

  router.post('/:id/reset-password', requireUserManager, async (req, res) => {
    const target = await dbPool.query('SELECT id, email, role FROM users WHERE id = $1', [req.params.id]);
    if (!target.rowCount) return res.status(404).json({ error: 'User not found' });
    const { email, role } = target.rows[0];
    if (role === 'admin' && req.user.role !== 'admin') {
      return res.status(403).json({ error: "Only an administrator can reset an administrator's password" });
    }
    // The new password is shown to whoever resets it, so it would open the mailbox.
    if (privateMail.personFor(email) && !privateMail.samePerson(email, req.user.email)) {
      return res.status(403).json({
        error: `${privateMail.personFor(email).name}'s email is private, so nobody else can reset this password. They can sign in with Microsoft, or ask nBrain.`,
      });
    }
    const newPassword = req.body?.password || crypto.randomBytes(9).toString('base64url');
    const hash = await bcrypt.hash(newPassword, 12);
    await dbPool.query(
      `UPDATE users SET password_hash = $1, must_change_password = true,
              token_version = token_version + 1
       WHERE id = $2`,
      [hash, req.params.id]
    );
    await audit(req.user.id, parseInt(req.params.id, 10) || null, 'password_reset', null);
    res.json({ success: true, temp_password: newPassword });
  });

  return router;
};
