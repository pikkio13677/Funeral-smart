'use strict';

// MariaDB provider portal read routes for isolated conversion/staging work.
// Converted write, invitation, and membership handlers are composed by the standalone router.
const express = require('express');
const { z } = require('zod');
const createProviderContext = require('./provider-portal-context');

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(10000).default(0)
}).strict();

function createMariaDbProviderPortalReadRouter(pool, options = {}) {
  if (!pool || pool.dialect !== 'mariadb' || typeof pool.query !== 'function') {
    throw new TypeError('MariaDB provider read router requires the MariaDB adapter.');
  }
  if (typeof options.authenticate !== 'function') throw new TypeError('Authentication middleware required.');

  const router = express.Router();
  router.use(options.authenticate, createProviderContext(pool));

  router.get('/me', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ data: {
      providerId: req.provider.providerId,
      businessName: req.provider.businessName,
      role: req.provider.role,
      permissions: {
        viewInquiries: true, respondToInquiries: true,
        manageInvitations: req.provider.role === 'provider_admin' && options.capabilities?.manageInvitations === true,
        manageMembers: req.provider.role === 'provider_admin' && options.capabilities?.manageMembers === true,
        manageMemberRoles: req.provider.role === 'provider_admin' && options.capabilities?.manageMembers === true,
        viewActivityLog: req.provider.role === 'provider_admin',
        viewBusinessAnalytics: req.provider.role === 'provider_admin'
      },
      status: 'verified', conversionStatus: options.capabilities ? 'mariadb-staging' : 'read-only'
    } });
  });

  router.get('/dashboard', async (req, res, next) => {
    try {
      const summary = await pool.query(
        `SELECT
          COALESCE(SUM(CASE WHEN response.id IS NULL THEN 1 ELSE 0 END), 0) AS newCount,
          COALESCE(SUM(CASE WHEN response.status = 'accepted' THEN 1 ELSE 0 END), 0) AS acceptedCount,
          COALESCE(SUM(CASE WHEN response.status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejectedCount,
          COUNT(*) AS activeCount
         FROM inquiry_provider_assignments assignment
         JOIN inquiries inquiry ON inquiry.id = assignment.inquiry_id
         LEFT JOIN provider_inquiry_responses response
           ON response.assignment_id = assignment.id AND response.provider_id = assignment.provider_id
         WHERE assignment.provider_id = ? AND assignment.status = 'active'
           AND inquiry.status NOT IN ('closed', 'deleted')`,
        [req.provider.providerId]
      );
      const recent = await pool.query(
        `SELECT assignment.id AS assignmentId, inquiry.city,
          inquiry.service_type AS serviceType, inquiry.destination_country AS destinationCountry,
          inquiry.created_at AS receivedAt, assignment.assigned_at AS assignedAt,
          response.status AS responseStatus
         FROM inquiry_provider_assignments assignment
         JOIN inquiries inquiry ON inquiry.id = assignment.inquiry_id
         LEFT JOIN provider_inquiry_responses response
           ON response.assignment_id = assignment.id AND response.provider_id = assignment.provider_id
         WHERE assignment.provider_id = ? AND assignment.status = 'active'
           AND inquiry.status NOT IN ('closed', 'deleted')
         ORDER BY assignment.assigned_at DESC, assignment.id DESC LIMIT 5`,
        [req.provider.providerId]
      );
      res.set('Cache-Control', 'no-store').json({
        data: { provider: { businessName: req.provider.businessName, role: req.provider.role },
          counts: summary.rows[0] || { newCount: 0, acceptedCount: 0, rejectedCount: 0, activeCount: 0 },
          recent: recent.rows }
      });
    } catch (error) { next(error); }
  });

  router.get('/inquiries', async (req, res, next) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Parametri di paginazione non validi.' });
    try {
      const result = await pool.query(
        `SELECT assignment.id AS assignmentId, inquiry.city,
          inquiry.service_type AS serviceType, inquiry.destination_country AS destinationCountry,
          inquiry.created_at AS receivedAt, assignment.assigned_at AS assignedAt,
          response.status AS responseStatus
         FROM inquiry_provider_assignments assignment
         JOIN inquiries inquiry ON inquiry.id = assignment.inquiry_id
         LEFT JOIN provider_inquiry_responses response
           ON response.assignment_id = assignment.id AND response.provider_id = assignment.provider_id
         WHERE assignment.provider_id = ? AND assignment.status = 'active'
           AND inquiry.status NOT IN ('closed', 'deleted')
         ORDER BY assignment.assigned_at DESC, assignment.id DESC LIMIT ? OFFSET ?`,
        [req.provider.providerId, parsed.data.limit, parsed.data.offset]
      );
      res.set('Cache-Control', 'no-store').json({ data: result.rows,
        pagination: { limit: parsed.data.limit, offset: parsed.data.offset, returned: result.rows.length } });
    } catch (error) { next(error); }
  });

  router.get('/inquiries/:assignmentId', async (req, res, next) => {
    const id = z.string().uuid().safeParse(req.params.assignmentId);
    if (!id.success) return res.status(400).json({ error: 'Identificativo incarico non valido.' });
    try {
      const result = await pool.query(
        `SELECT assignment.id AS assignmentId, inquiry.city,
          inquiry.service_type AS serviceType, inquiry.destination_country AS destinationCountry,
          inquiry.created_at AS receivedAt, assignment.assigned_at AS assignedAt,
          response.status AS responseStatus,
          CASE WHEN response.status = 'accepted' THEN inquiry.contact_email ELSE NULL END AS contactEmail,
          CASE WHEN response.status = 'accepted' THEN inquiry.contact_phone ELSE NULL END AS contactPhone
         FROM inquiry_provider_assignments assignment
         JOIN inquiries inquiry ON inquiry.id = assignment.inquiry_id
         LEFT JOIN provider_inquiry_responses response
           ON response.assignment_id = assignment.id AND response.provider_id = assignment.provider_id
         WHERE assignment.id = ? AND assignment.provider_id = ? AND assignment.status = 'active'
           AND inquiry.status NOT IN ('closed', 'deleted') LIMIT 1`,
        [id.data, req.provider.providerId]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Incarico non trovato o non più disponibile.' });
      res.set('Cache-Control', 'no-store').json({ data: result.rows[0] });
    } catch (error) { next(error); }
  });

  router.get('/activity', async (req, res, next) => {
    if (req.provider.role !== 'provider_admin') return res.status(403).json({ error: 'Solo l’amministratore dell’impresa può consultare il registro attività.' });
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Parametri di paginazione non validi.' });
    try {
      const result = await pool.query(
        `SELECT audit.id, audit.action, audit.created_at AS createdAt,
          actor.display_name AS actorDisplayName, actor.username AS actorUsername,
          inquiry.city, inquiry.service_type AS serviceType
         FROM provider_portal_audit_log audit
         LEFT JOIN app_users actor ON actor.id = audit.user_id
         LEFT JOIN inquiry_provider_assignments assignment
           ON assignment.id = audit.assignment_id AND assignment.provider_id = audit.provider_id
         LEFT JOIN inquiries inquiry ON inquiry.id = assignment.inquiry_id
         WHERE audit.provider_id = ? ORDER BY audit.created_at DESC, audit.id DESC LIMIT ? OFFSET ?`,
        [req.provider.providerId, parsed.data.limit, parsed.data.offset]
      );
      res.set('Cache-Control', 'no-store').json({ data: result.rows,
        pagination: { limit: parsed.data.limit, offset: parsed.data.offset, returned: result.rows.length } });
    } catch (error) { next(error); }
  });

  router.post('/inquiries/:assignmentId/response', async (req, res, next) => {
    const id = z.string().uuid().safeParse(req.params.assignmentId);
    const body = z.object({
      status: z.enum(['accepted', 'rejected']),
      reason: z.string().trim().min(10).max(500)
    }).strict().safeParse(req.body);
    if (!id.success || !body.success) {
      return res.status(400).json({ error: 'Risposta o motivazione non valide.' });
    }
    if (typeof pool.transaction !== 'function') {
      return res.status(503).json({ error: 'Transazioni MariaDB non disponibili.' });
    }
    try {
      const outcome = await pool.transaction(async tx => {
        // Lock the assignment first, then its inquiry. The provider scope is
        // derived from the authenticated membership middleware, never input.
        const assignment = await tx.query(
          'SELECT id, inquiry_id AS inquiryId, status FROM inquiry_provider_assignments WHERE id = ? AND provider_id = ? FOR UPDATE',
          [id.data, req.provider.providerId]
        );
        if (!assignment.rowCount || assignment.rows[0].status !== 'active') {
          return { status: 404, body: { error: 'Incarico non trovato o non più disponibile.' } };
        }
        const inquiry = await tx.query(
          'SELECT id, status FROM inquiries WHERE id = ? FOR UPDATE',
          [assignment.rows[0].inquiryId]
        );
        if (!inquiry.rowCount || ['closed', 'deleted'].includes(inquiry.rows[0].status)) {
          return { status: 409, body: { error: 'La richiesta non è più disponibile.' } };
        }
        const existing = await tx.query(
          'SELECT id FROM provider_inquiry_responses WHERE assignment_id = ? LIMIT 1',
          [id.data]
        );
        if (existing.rowCount) {
          return { status: 409, body: { error: 'Hai già risposto a questo incarico.' } };
        }
        const responseId = require('node:crypto').randomUUID();
        await tx.query(
          'INSERT INTO provider_inquiry_responses (id, assignment_id, provider_id, status, reason, responded_by_user_id) VALUES (?, ?, ?, ?, ?, ?)',
          [responseId, id.data, req.provider.providerId, body.data.status, body.data.reason, req.user.id]
        );
        await tx.query(
          'INSERT INTO provider_portal_audit_log (provider_id, user_id, assignment_id, action, reason) VALUES (?, ?, ?, ?, ?)',
          [req.provider.providerId, req.user.id, id.data, body.data.status === 'accepted' ? 'inquiry.accepted' : 'inquiry.rejected', body.data.reason]
        );
        return { status: 200, body: { data: { id: responseId, assignmentId: id.data, status: body.data.status } } };
      });
      return res.status(outcome.status).json(outcome.body);
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'Hai già risposto a questo incarico.' });
      }
      return next(error);
    }
  });

  router.use(require('./provider-portal-analytics-routes-mariadb')(pool));
  return router;
}

module.exports = createMariaDbProviderPortalReadRouter;
