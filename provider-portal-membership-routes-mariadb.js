'use strict';

const express = require('express');
const { z } = require('zod');
const createProviderContext = require('./provider-portal-context');

const roleSchema = z.object({ role: z.enum(['provider_admin', 'provider_operator']) }).strict();

function createMariaDbProviderMembershipRouter({ pool, authenticate } = {}) {
  if (!pool || pool.dialect !== 'mariadb' || typeof pool.query !== 'function' || typeof pool.transaction !== 'function') {
    throw new TypeError('A MariaDB adapter with query() and transaction() is required.');
  }
  if (typeof authenticate !== 'function') throw new TypeError('Authentication middleware is required.');
  const router = express.Router();
  router.use(authenticate);
  const providerContext = createProviderContext(pool);

  router.get('/members', providerContext, async (req, res, next) => {
    if (req.provider.role !== 'provider_admin') return res.status(403).json({ error: 'Solo l’amministratore dell’impresa può gestire i collaboratori.' });
    try {
      const result = await pool.query(
        'SELECT access.id, access.user_id AS userId, account.email, account.display_name AS displayName, access.role, access.status, access.created_at AS createdAt FROM provider_user_access access JOIN app_users account ON account.id = access.user_id WHERE access.provider_id = ? ORDER BY access.created_at, access.id LIMIT 100',
        [req.provider.providerId]
      );
      return res.status(200).set('Cache-Control', 'no-store').json({ data: result.rows });
    } catch (error) { return next(error); }
  });

  router.patch('/members/:accessId/role', providerContext, async (req, res, next) => {
    if (req.provider.role !== 'provider_admin') return res.status(403).json({ error: 'Solo l’amministratore dell’impresa può modificare i ruoli.' });
    const accessId = z.string().uuid().safeParse(req.params.accessId);
    const parsed = roleSchema.safeParse(req.body);
    if (!accessId.success || !parsed.success) return res.status(400).json({ error: 'Identificativo o ruolo non valido.' });
    try {
      const outcome = await pool.transaction(async tx => {
        const provider = await tx.query('SELECT id FROM providers WHERE id = ? AND status = \'verified\' FOR UPDATE', [req.provider.providerId]);
        if (!provider.rowCount) return { status: 409, error: 'L’impresa non è più verificata: operazione non consentita.' };
        const found = await tx.query('SELECT id, user_id AS userId, role, status FROM provider_user_access WHERE id = ? AND provider_id = ? FOR UPDATE', [accessId.data, req.provider.providerId]);
        if (!found.rowCount) return { status: 404, error: 'Collaboratore non trovato.' };
        const member = found.rows[0];
        if (member.status !== 'active') return { status: 409, error: 'Il collaboratore non è attivo.' };
        if (member.role === 'provider_admin' && parsed.data.role !== 'provider_admin') {
          const admins = await tx.query("SELECT COUNT(*) AS adminCount FROM provider_user_access WHERE provider_id = ? AND status = 'active' AND role = 'provider_admin'", [req.provider.providerId]);
          if (Number(admins.rows[0]?.adminCount || 0) <= 1) return { status: 409, error: 'Non puoi rimuovere l’ultimo amministratore attivo dell’impresa.' };
        }
        if (member.role === parsed.data.role) return { status: 200, data: { accessId: member.id, role: member.role } };
        await tx.query('UPDATE provider_user_access SET role = ? WHERE id = ? AND provider_id = ? AND status = \'active\'', [parsed.data.role, member.id, req.provider.providerId]);
        await tx.query('INSERT INTO provider_portal_audit_log(provider_id, user_id, action, reason) VALUES(?, ?, \'provider.membership.role_changed\', ?)', [req.provider.providerId, req.user.id, 'Ruolo modificato per accesso ' + member.id + ': ' + member.role + ' → ' + parsed.data.role]);
        return { status: 200, data: { accessId: member.id, role: parsed.data.role } };
      });
      if (outcome.error) return res.status(outcome.status).json({ error: outcome.error });
      return res.status(outcome.status).set('Cache-Control', 'no-store').json({ data: outcome.data });
    } catch (error) { return next(error); }
  });

  router.delete('/members/:accessId', providerContext, async (req, res, next) => {
    if (req.provider.role !== 'provider_admin') return res.status(403).json({ error: 'Solo l’amministratore dell’impresa può revocare collaboratori.' });
    const accessId = z.string().uuid().safeParse(req.params.accessId);
    if (!accessId.success) return res.status(400).json({ error: 'Identificativo collaboratore non valido.' });
    try {
      const outcome = await pool.transaction(async tx => {
        const provider = await tx.query('SELECT id FROM providers WHERE id = ? AND status = \'verified\' FOR UPDATE', [req.provider.providerId]);
        if (!provider.rowCount) return { status: 409, error: 'L’impresa non è più verificata: operazione non consentita.' };
        const found = await tx.query('SELECT id, user_id AS userId, role, status FROM provider_user_access WHERE id = ? AND provider_id = ? FOR UPDATE', [accessId.data, req.provider.providerId]);
        if (!found.rowCount) return { status: 404, error: 'Collaboratore non trovato.' };
        const member = found.rows[0];
        if (member.status !== 'active') return { status: 409, error: 'Il collaboratore non è attivo.' };
        if (member.role === 'provider_admin') {
          const admins = await tx.query("SELECT COUNT(*) AS adminCount FROM provider_user_access WHERE provider_id = ? AND status = 'active' AND role = 'provider_admin'", [req.provider.providerId]);
          if (Number(admins.rows[0]?.adminCount || 0) <= 1) return { status: 409, error: 'Non puoi revocare l’ultimo amministratore attivo dell’impresa.' };
        }
        await tx.query("UPDATE provider_user_access SET status = 'revoked' WHERE id = ? AND provider_id = ? AND status = 'active'", [member.id, req.provider.providerId]);
        await tx.query('INSERT INTO provider_portal_audit_log(provider_id, user_id, action, reason) VALUES(?, ?, \'provider.membership.revoked\', ?)', [req.provider.providerId, req.user.id, 'Accesso revocato: ' + member.id]);
        return { status: 200, data: { accessId: member.id, status: 'revoked' } };
      });
      if (outcome.error) return res.status(outcome.status).json({ error: outcome.error });
      return res.status(outcome.status).set('Cache-Control', 'no-store').json({ data: outcome.data });
    } catch (error) { return next(error); }
  });

  return router;
}

module.exports = createMariaDbProviderMembershipRouter;
