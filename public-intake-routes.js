'use strict';

const express = require('express');
const { z } = require('zod');

const citySchema = z.string().trim().min(2).max(100);
const providerSchema = z.object({
  businessName: z.string().trim().min(2).max(180),
  vatNumber: z.string().trim().min(8).max(20),
  city: citySchema,
  province: z.string().trim().max(80).optional().default(''),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().max(40).optional().default(''),
  website: z.string().trim().url().max(500).optional().or(z.literal('')),
  acceptsVerification: z.literal(true)
}).strict();

const inquirySchema = z.object({
  city: citySchema,
  serviceType: z.enum(['Sepoltura', 'Cremazione', 'Cremazione + Sepoltura', 'Rimpatrio internazionale', 'Non so, desidero assistenza']),
  destinationCountry: z.string().trim().max(100).optional().default(''),
  budgetEuro: z.number().int().positive().max(100000).optional(),
  notes: z.string().trim().max(1500).optional().default(''),
  contactEmail: z.string().trim().email().max(254).optional(),
  contactPhone: z.string().trim().max(40).optional(),
  privacyConsent: z.literal(true)
}).strict().refine(value => Boolean(value.contactEmail || value.contactPhone), {
  message: 'Inserire almeno un recapito per poter essere ricontattati.'
});

function createPublicIntakeRouter({ pool, database, emailNotifications, stagingSubmissionGuard, submissionLimiter } = {}) {
  const db = database || pool;
  const dialect = database?.dialect || 'postgres';
  if (!db || typeof db.query !== 'function') throw new TypeError('A supported database adapter is required.');
  if (!['postgres', 'mariadb'].includes(dialect)) throw new TypeError('Unsupported public-intake database dialect.');
  if (typeof stagingSubmissionGuard !== 'function' || typeof submissionLimiter !== 'function') {
    throw new TypeError('Staging and rate-limit middleware are required.');
  }

  async function insertPublicRecord(table, columns, values, postgresSql) {
    if (dialect === 'postgres') {
      const result = await db.query(postgresSql, values);
      return result.rows[0];
    }
    const placeholders = values.map(() => '?').join(', ');
    const insert = await db.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`,
      values
    );
    if (!insert.insertId) throw new Error('MariaDB insert did not return an insert ID.');
    const selected = await db.query(
      `SELECT id, created_at AS createdAt FROM ${table} WHERE id = ? LIMIT 1`,
      [insert.insertId]
    );
    if (!selected.rows[0]) throw new Error('Inserted MariaDB public-intake record could not be reloaded.');
    return selected.rows[0];
  }

  const router = express.Router();

  router.post('/inquiries', stagingSubmissionGuard, submissionLimiter, async (req, res, next) => {
    const parsed = inquirySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Dati non validi',
        details: parsed.error.issues.map(issue => ({ field: issue.path.join('.'), message: issue.message }))
      });
    }

    const value = parsed.data;
    try {
      const row = await insertPublicRecord(
        'inquiries',
        ['city', 'service_type', 'destination_country', 'budget_euro', 'notes', 'contact_email', 'contact_phone', 'privacy_consent', 'status'],
        [value.city, value.serviceType, value.destinationCountry || null, value.budgetEuro ?? null,
          value.notes || null, value.contactEmail || null, value.contactPhone || null, true, 'received'],
        `INSERT INTO inquiries (city, service_type, destination_country, budget_euro, notes, contact_email, contact_phone, privacy_consent, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, created_at AS "createdAt"`
      );
      await emailNotifications?.notifyInquiry?.({
        id: row.id,
        city: value.city,
        serviceType: value.serviceType,
        contactEmail: value.contactEmail
      });
      return res.status(201).json({
        data: row,
        message: 'Richiesta ricevuta. Non è ancora stata inoltrata a un’impresa.'
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/provider-applications', stagingSubmissionGuard, submissionLimiter, async (req, res, next) => {
    const parsed = providerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Dati non validi',
        details: parsed.error.issues.map(issue => ({ field: issue.path.join('.'), message: issue.message }))
      });
    }

    const value = parsed.data;
    try {
      const row = await insertPublicRecord(
        'provider_applications',
        ['business_name', 'vat_number', 'city', 'province', 'email', 'phone', 'website', 'status'],
        [value.businessName, value.vatNumber, value.city, value.province, value.email, value.phone, value.website || null, 'pending'],
        `INSERT INTO provider_applications (business_name, vat_number, city, province, email, phone, website, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, created_at AS "createdAt"`
      );
      await emailNotifications?.notifyProviderApplication?.({
        id: row.id,
        businessName: value.businessName,
        city: value.city,
        email: value.email
      });
      return res.status(201).json({
        data: row,
        message: 'Candidatura ricevuta: l’impresa non è ancora pubblicata né verificata.'
      });
    } catch (error) {
      if (error.code === '23505' || error.code === 'ER_DUP_ENTRY' || Number(error.errno) === 1062) {
        return res.status(409).json({ error: 'Partita IVA già presente in una candidatura.' });
      }
      return next(error);
    }
  });

  return router;
}

module.exports = createPublicIntakeRouter;
