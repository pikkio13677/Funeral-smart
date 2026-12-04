'use strict';

const express = require('express');
const crypto = require('node:crypto');
const { z } = require('zod');
const createProviderContext = require('./provider-portal-context');

const inviteSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(['provider_admin', 'provider_operator'])
}).strict();
const acceptSchema = z.object({ token: z.string().min(32).max(200) }).strict();
const normalizeEmail = value => value.trim().toLowerCase();
const hashToken = value => crypto.createHash('sha256').update(value, 'utf8').digest('hex');

function createMariaDbProviderInvitationRouter({ pool, authenticate, sendInvitationEmail, publicAppUrl } = {}) {
  if (!pool || pool.dialect !== 'mariadb' || typeof pool.query !== 'function' || typeof pool.transaction !== 'function') {
    throw new TypeError('A MariaDB adapter with query() and transaction() is required.');
  }
  if (typeof authenticate !== 'function') throw new TypeError('Authentication middleware is required.');
  const router = express.Router();
  const providerContext = createProviderContext(pool);
  router.use(authenticate);

  async function createInvitation(providerId, req, res, next) {
    const parsed = inviteSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Indirizzo email o ruolo non validi.' });
    if (typeof sendInvitationEmail !== 'function' || !publicAppUrl) {
      return res.status(503).json({ error: 'Inviti temporaneamente non disponibili: servizio email non configurato.' });
    }
    let baseUrl;
    try {
      baseUrl = new URL(publicAppUrl);
      if (baseUrl.protocol !== 'https:') throw new Error('HTTPS required');
    } catch (_) {
      return res.status(503).json({ error: 'Indirizzo pubblico HTTPS non configurato correttamente.' });
    }
    const email = normalizeEmail(parsed.data.email);
    const token = crypto.randomBytes(32).toString('base64url');
    const invitationId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
    let businessName;
    try {
      const result = await pool.transaction(async tx => {
        const provider = await tx.query("SELECT business_name AS businessName FROM providers WHERE id = ? AND status = 'verified' FOR UPDATE", [providerId]);
        if (!provider.rowCount) return { status: 404, error: 'Impresa verificata non trovata.' };
        businessName = provider.rows[0].businessName;
        const existing = await tx.query(
          'SELECT access.id, access.status FROM provider_user_access access JOIN app_users account ON account.id = access.user_id WHERE access.provider_id = ? AND LOWER(account.email) = ? LIMIT 1 FOR UPDATE',
          [providerId, email]
        );
        if (existing.rowCount) {
          if (existing.rows[0].status === 'active') {
            return { status: 409, error: 'Questo indirizzo appartiene già a un utente attivo dell’impresa.' };
          }
          // The schema intentionally keeps one membership row per provider/user.
          // Do not issue an invitation that acceptance cannot fulfill after revocation
          // or suspension; restoring access must be an explicit admin/support action.
          return { status: 409, error: 'Questo account ha un accesso precedente revocato o sospeso. Contatta l’assistenza per verificare il ripristino.' };
        }
        const pending = await tx.query(
          "SELECT id FROM provider_user_invitations WHERE provider_id = ? AND email = ? AND status = 'pending' AND expires_at > NOW(3) LIMIT 1",
          [providerId, email]
        );
        if (pending.rowCount) return { status: 409, error: 'Esiste già un invito in attesa per questo indirizzo.' };
        await tx.query(
          'INSERT INTO provider_user_invitations (id, provider_id, email, role, token_hash, invited_by_user_id, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [invitationId, providerId, email, parsed.data.role, hashToken(token), req.user.id, expiresAt]
        );
        return { status: 201 };
      });
      if (result.status !== 201) return res.status(result.status).json({ error: result.error });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Esiste già un invito o un accesso per questo indirizzo.' });
      return next(error);
    }

    const url = new URL('/provider/invito/accetta', baseUrl);
    url.searchParams.set('token', token);
    try {
      await sendInvitationEmail({ to: email, businessName, invitationUrl: url.toString(), expiresAt, role: parsed.data.role });
    } catch (_) {
      try {
        await pool.query("UPDATE provider_user_invitations SET status = 'revoked', revoked_at = NOW(3) WHERE id = ? AND status = 'pending'", [invitationId]);
      } catch (_) {}
      return res.status(503).json({ error: 'Invito non inviato. È stato annullato: riprova più tardi.' });
    }
    return res.status(201).json({ message: 'Invito inviato. Il collegamento è valido per 72 ore.', data: { invitationId, email, role: parsed.data.role, expiresAt } });
  }

  router.post('/providers/:providerId/invitations', async (req, res, next) => {
    if (!['admin', 'platform_owner'].includes(req.user?.role)) return res.status(403).json({ error: 'Solo un amministratore della piattaforma può attivare il primo accesso dell’impresa.' });
    const providerId = z.string().uuid().safeParse(req.params.providerId);
    if (!providerId.success) return res.status(400).json({ error: 'Identificativo impresa non valido.' });
    return createInvitation(providerId.data, req, res, next);
  });

  router.post('/invitations', providerContext, async (req, res, next) => {
    if (req.provider.role !== 'provider_admin') return res.status(403).json({ error: 'Solo l’amministratore dell’impresa può invitare collaboratori.' });
    return createInvitation(req.provider.providerId, req, res, next);
  });

  router.get('/invitations', providerContext, async (req, res, next) => {
    if (req.provider.role !== 'provider_admin') return res.status(403).json({ error: 'Solo l’amministratore dell’impresa può gestire gli inviti.' });
    try {
      const result = await pool.query(
        "SELECT id, email, role, CASE WHEN status = 'pending' AND expires_at <= NOW(3) THEN 'expired' ELSE status END AS status, created_at AS createdAt, expires_at AS expiresAt, accepted_at AS acceptedAt, revoked_at AS revokedAt FROM provider_user_invitations WHERE provider_id = ? ORDER BY created_at DESC, id DESC LIMIT 50",
        [req.provider.providerId]
      );
      return res.status(200).set('Cache-Control', 'no-store').json({ data: result.rows });
    } catch (error) { return next(error); }
  });

  router.delete('/invitations/:invitationId', providerContext, async (req, res, next) => {
    if (req.provider.role !== 'provider_admin') return res.status(403).json({ error: 'Solo l’amministratore dell’impresa può revocare gli inviti.' });
    const invitationId = z.string().uuid().safeParse(req.params.invitationId);
    if (!invitationId.success) return res.status(400).json({ error: 'Identificativo invito non valido.' });
    try {
      const result = await pool.transaction(async tx => {
        const found = await tx.query('SELECT id, status, expires_at AS expiresAt FROM provider_user_invitations WHERE id = ? AND provider_id = ? FOR UPDATE', [invitationId.data, req.provider.providerId]);
        if (!found.rowCount) return { status: 404, error: 'Invito non trovato.' };
        const invite = found.rows[0];
        if (invite.status !== 'pending') return { status: 409, error: 'Solo un invito in attesa può essere revocato.' };
        if (new Date(invite.expiresAt).getTime() <= Date.now()) {
          await tx.query("UPDATE provider_user_invitations SET status = 'expired' WHERE id = ? AND status = 'pending'", [invite.id]);
          return { status: 410, error: 'L’invito è scaduto e non può essere revocato.' };
        }
        await tx.query("UPDATE provider_user_invitations SET status = 'revoked', revoked_at = NOW(3) WHERE id = ? AND provider_id = ? AND status = 'pending'", [invite.id, req.provider.providerId]);
        await tx.query("INSERT INTO provider_portal_audit_log(provider_id, user_id, action, reason) VALUES(?, ?, 'provider.invitation.revoked', 'Invito revocato dall’amministratore dell’impresa')", [req.provider.providerId, req.user.id]);
        return { status: 200, data: { invitationId: invite.id, status: 'revoked' } };
      });
      if (result.error) return res.status(result.status).json({ error: result.error });
      return res.status(result.status).set('Cache-Control', 'no-store').json({ message: 'Invito revocato. Il collegamento non è più utilizzabile.', data: result.data });
    } catch (error) { return next(error); }
  });

  router.post('/invitations/accept', async (req, res, next) => {
    if (!req.user?.id) return res.status(401).json({ error: 'Accedi con il tuo account prima di accettare l’invito.' });
    const parsed = acceptSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Link di invito non valido.' });
    try {
      const result = await pool.transaction(async tx => {
        const found = await tx.query("SELECT id, provider_id AS providerId, email, role, status, expires_at AS expiresAt, invited_by_user_id AS invitedByUserId FROM provider_user_invitations WHERE token_hash = ? FOR UPDATE", [hashToken(parsed.data.token)]);
        if (!found.rowCount || found.rows[0].status !== 'pending') return { status: 400, error: 'Invito non valido, revocato o già utilizzato.' };
        const invite = found.rows[0];
        if (new Date(invite.expiresAt).getTime() <= Date.now()) {
          await tx.query("UPDATE provider_user_invitations SET status = 'expired' WHERE id = ? AND status = 'pending'", [invite.id]);
          return { status: 410, error: 'Invito scaduto. Chiedi all’impresa di inviarne uno nuovo.' };
        }
        const users = await tx.query('SELECT id, email, email_verified_at AS emailVerifiedAt, active FROM app_users WHERE id = ? FOR UPDATE', [req.user.id]);
        if (!users.rowCount || !users.rows[0].active) return { status: 401, error: 'Account non attivo.' };
        const user = users.rows[0];
        if (!user.email || !user.emailVerifiedAt || normalizeEmail(user.email) !== normalizeEmail(invite.email)) return { status: 403, error: 'Accedi con un account che abbia l’indirizzo email dell’invito verificato.' };
        const providers = await tx.query("SELECT id FROM providers WHERE id = ? AND status = 'verified' FOR UPDATE", [invite.providerId]);
        if (!providers.rowCount) return { status: 409, error: 'L’impresa non è più verificata e l’invito non può essere accettato.' };
        const existing = await tx.query('SELECT id FROM provider_user_access WHERE provider_id = ? AND user_id = ? FOR UPDATE', [invite.providerId, req.user.id]);
        if (existing.rowCount) return { status: 409, error: 'Questo account ha già un accesso registrato per l’impresa.' };
        const accessId = crypto.randomUUID();
        await tx.query("INSERT INTO provider_user_access(id, provider_id, user_id, role, status, invited_by_user_id) VALUES(?, ?, ?, ?, 'active', ?)", [accessId, invite.providerId, req.user.id, invite.role, invite.invitedByUserId || null]);
        await tx.query("UPDATE provider_user_invitations SET status = 'accepted', accepted_at = NOW(3), accepted_by_user_id = ? WHERE id = ? AND status = 'pending'", [req.user.id, invite.id]);
        await tx.query("INSERT INTO provider_portal_audit_log(provider_id, user_id, action, reason) VALUES(?, ?, 'provider.invitation.accepted', 'Accesso attivato tramite invito verificato')", [invite.providerId, req.user.id]);
        return { status: 201, data: { accessId, providerId: invite.providerId, role: invite.role } };
      });
      if (result.error) return res.status(result.status).json({ error: result.error });
      return res.status(result.status).set('Cache-Control', 'no-store').json({ message: 'Invito accettato. Ora puoi accedere al portale dell’impresa.', data: result.data });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Questo accesso è già stato attivato.' });
      return next(error);
    }
  });

  return router;
}

module.exports = createMariaDbProviderInvitationRouter;
