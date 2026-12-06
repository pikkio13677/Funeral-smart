'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mariadb = require('mariadb');
const express = require('express');
const http = require('node:http');
const { createMariaDbAdapter } = require('../database-adapter-mariadb');
const createProviderPortalRouter = require('../provider-portal-router-mariadb');

const urlValue = process.env.MARIADB_TEST_URL;

test('MariaDB provider portal isolates two companies across reads, mutations and revoked membership', {
  skip: !urlValue,
  timeout: 30000
}, async (t) => {
  const url = new URL(urlValue);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname) || !database.endsWith('_test')) {
    throw new Error('Safety stop: provider isolation integration requires loopback and _test database.');
  }

  const pool = mariadb.createPool({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    connectionLimit: 8
  });
  const adapter = createMariaDbAdapter(pool);
  const alphaAdminId = crypto.randomUUID();
  const betaAdminId = crypto.randomUUID();
  const revokedUserId = crypto.randomUUID();
  const alphaProviderId = crypto.randomUUID();
  const betaProviderId = crypto.randomUUID();
  const alphaAccessId = crypto.randomUUID();
  const betaAccessId = crypto.randomUUID();
  const revokedAccessId = crypto.randomUUID();
  const alphaInvitationId = crypto.randomUUID();
  const betaInvitationId = crypto.randomUUID();
  const alphaAssignmentId = crypto.randomUUID();
  const betaAssignmentId = crypto.randomUUID();
  const alphaToken = crypto.randomBytes(32).toString('base64url');
  const betaToken = crypto.randomBytes(32).toString('base64url');
  let alphaInquiryId;
  let betaInquiryId;
  let server;

  const account = (id, prefix, label) => [
    id, prefix + '-' + id.slice(0, 8), label,
    prefix + '-' + id.slice(0, 8) + '@example.invalid'
  ];

  try {
    await pool.query(
      "INSERT INTO app_users(id,username,display_name,password_hash,role,email,email_verified_at) VALUES(?,?,?,'integration-test-hash','operator',?,NOW(3))",
      account(alphaAdminId, 'alpha-admin', 'Alpha Admin')
    );
    await pool.query(
      "INSERT INTO app_users(id,username,display_name,password_hash,role,email,email_verified_at) VALUES(?,?,?,'integration-test-hash','operator',?,NOW(3))",
      account(betaAdminId, 'beta-admin', 'Beta Admin')
    );
    await pool.query(
      "INSERT INTO app_users(id,username,display_name,password_hash,role,email,email_verified_at) VALUES(?,?,?,'integration-test-hash','operator',?,NOW(3))",
      account(revokedUserId, 'alpha-revoked', 'Alpha Revoked Collaborator')
    );

    await pool.query(
      "INSERT INTO providers(id,business_name,vat_number,city,status,verification_date) VALUES(?,?,?,'Brescia','verified',NOW(3))",
      [alphaProviderId, 'Impresa Alfa Isolamento Test', 'IA' + alphaProviderId.slice(0, 8)]
    );
    await pool.query(
      "INSERT INTO providers(id,business_name,vat_number,city,status,verification_date) VALUES(?,?,?,'Bergamo','verified',NOW(3))",
      [betaProviderId, 'Impresa Beta Isolamento Test', 'IB' + betaProviderId.slice(0, 8)]
    );
    await pool.query(
      "INSERT INTO provider_user_access(id,provider_id,user_id,role,invited_by_user_id,status) VALUES(?,?,?,'provider_admin',?,'active')",
      [alphaAccessId, alphaProviderId, alphaAdminId, alphaAdminId]
    );
    await pool.query(
      "INSERT INTO provider_user_access(id,provider_id,user_id,role,invited_by_user_id,status) VALUES(?,?,?,'provider_admin',?,'active')",
      [betaAccessId, betaProviderId, betaAdminId, betaAdminId]
    );
    await pool.query(
      "INSERT INTO provider_user_access(id,provider_id,user_id,role,invited_by_user_id,status) VALUES(?,?,?,'provider_operator',?,'active')",
      [revokedAccessId, alphaProviderId, revokedUserId, alphaAdminId]
    );

    await pool.query(
      "INSERT INTO provider_user_invitations(id,provider_id,email,role,token_hash,invited_by_user_id,expires_at) VALUES(?,?,?,'provider_operator',?,?,DATE_ADD(NOW(3),INTERVAL 1 DAY))",
      [alphaInvitationId, alphaProviderId, 'alpha-invite-' + alphaInvitationId.slice(0, 8) + '@example.invalid',
        crypto.createHash('sha256').update(alphaToken).digest('hex'), alphaAdminId]
    );
    await pool.query(
      "INSERT INTO provider_user_invitations(id,provider_id,email,role,token_hash,invited_by_user_id,expires_at) VALUES(?,?,?,'provider_operator',?,?,DATE_ADD(NOW(3),INTERVAL 1 DAY))",
      [betaInvitationId, betaProviderId, 'beta-invite-' + betaInvitationId.slice(0, 8) + '@example.invalid',
        crypto.createHash('sha256').update(betaToken).digest('hex'), betaAdminId]
    );

    const alphaInquiry = await pool.query(
      "INSERT INTO inquiries(city,service_type,contact_email,privacy_consent,status) VALUES('Brescia','burial','alpha-family@example.invalid',TRUE,'assigned')"
    );
    alphaInquiryId = Number(alphaInquiry.insertId);
    const betaInquiry = await pool.query(
      "INSERT INTO inquiries(city,service_type,contact_email,privacy_consent,status) VALUES('Bergamo','burial','beta-family@example.invalid',TRUE,'assigned')"
    );
    betaInquiryId = Number(betaInquiry.insertId);
    await pool.query(
      "INSERT INTO inquiry_provider_assignments(id,inquiry_id,provider_id,assigned_by_user_id,status) VALUES(?,?,?,?,'active')",
      [alphaAssignmentId, alphaInquiryId, alphaProviderId, alphaAdminId]
    );
    await pool.query(
      "INSERT INTO inquiry_provider_assignments(id,inquiry_id,provider_id,assigned_by_user_id,status) VALUES(?,?,?,?,'active')",
      [betaAssignmentId, betaInquiryId, betaProviderId, betaAdminId]
    );

    const app = express();
    app.use(express.json());
    app.use('/portal', createProviderPortalRouter({
      pool: adapter,
      authenticate(req, _res, next) {
        const identities = {
          alpha: alphaAdminId,
          beta: betaAdminId,
          revoked: revokedUserId
        };
        req.user = { id: identities[req.headers['x-test-company']] || alphaAdminId, role: 'operator' };
        next();
      },
      sendInvitationEmail: async () => {},
      publicAppUrl: 'https://funeralsmart.app'
    }));
    app.use((error, _req, res, _next) => {
      t.diagnostic('Unexpected MariaDB provider isolation error: ' + error.message);
      res.status(500).json({ error: 'Integration test request failed.' });
    });
    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = 'http://127.0.0.1:' + server.address().port;
    const request = (path, company = 'alpha', options = {}) => fetch(baseUrl + path, {
      ...options,
      headers: { ...(options.headers || {}), 'x-test-company': company }
    });

    t.diagnostic('checkpoint: each authenticated administrator resolves only its own provider');
    const [alphaMeResponse, betaMeResponse] = await Promise.all([
      request('/portal/me?providerId=' + betaProviderId, 'alpha'),
      request('/portal/me?providerId=' + alphaProviderId, 'beta')
    ]);
    assert.equal(alphaMeResponse.status, 200);
    assert.equal((await alphaMeResponse.json()).data.providerId, alphaProviderId);
    assert.equal(betaMeResponse.status, 200);
    assert.equal((await betaMeResponse.json()).data.providerId, betaProviderId);

    t.diagnostic('checkpoint: inquiry list and detail are company-scoped');
    const alphaInquiries = await request('/portal/inquiries', 'alpha');
    const betaInquiries = await request('/portal/inquiries', 'beta');
    assert.equal(alphaInquiries.status, 200);
    assert.deepEqual((await alphaInquiries.json()).data.map(row => row.assignmentId), [alphaAssignmentId]);
    assert.equal(betaInquiries.status, 200);
    assert.deepEqual((await betaInquiries.json()).data.map(row => row.assignmentId), [betaAssignmentId]);
    const crossInquiryRead = await request('/portal/inquiries/' + betaAssignmentId, 'alpha');
    assert.equal(crossInquiryRead.status, 404);

    t.diagnostic('checkpoint: membership and invitation lists and mutations cannot cross company boundary');
    const alphaMembers = await request('/portal/members', 'alpha');
    const betaMembers = await request('/portal/members', 'beta');
    assert.equal(alphaMembers.status, 200);
    assert.deepEqual((await alphaMembers.json()).data.map(row => row.id).sort(), [alphaAccessId, revokedAccessId].sort());
    assert.equal(betaMembers.status, 200);
    assert.deepEqual((await betaMembers.json()).data.map(row => row.id), [betaAccessId]);

    const alphaInvitations = await request('/portal/invitations', 'alpha');
    const betaInvitations = await request('/portal/invitations', 'beta');
    assert.equal(alphaInvitations.status, 200);
    assert.deepEqual((await alphaInvitations.json()).data.map(row => row.id), [alphaInvitationId]);
    assert.equal(betaInvitations.status, 200);
    assert.deepEqual((await betaInvitations.json()).data.map(row => row.id), [betaInvitationId]);

    const crossMemberRevoke = await request('/portal/members/' + betaAccessId, 'alpha', { method: 'DELETE' });
    assert.equal(crossMemberRevoke.status, 404);
    const crossInvitationRevoke = await request('/portal/invitations/' + betaInvitationId, 'alpha', { method: 'DELETE' });
    assert.equal(crossInvitationRevoke.status, 404);
    const crossInquiryResponse = await request('/portal/inquiries/' + betaAssignmentId + '/response', 'alpha', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'accepted', reason: 'Tentativo cross-company di collaudo' })
    });
    assert.equal(crossInquiryResponse.status, 404);
    const betaResponseCount = await pool.query(
      'SELECT COUNT(*) AS total FROM provider_inquiry_responses WHERE assignment_id=?',
      [betaAssignmentId]
    );
    assert.equal(Number(betaResponseCount[0].total), 0);

    t.diagnostic('checkpoint: revoking a collaborator blocks the next authenticated portal request');
    const revokeOwnCollaborator = await request('/portal/members/' + revokedAccessId, 'alpha', { method: 'DELETE' });
    assert.equal(revokeOwnCollaborator.status, 200);
    assert.equal((await revokeOwnCollaborator.json()).data.status, 'revoked');
    const revokedNextRequest = await request('/portal/me', 'revoked');
    assert.equal(revokedNextRequest.status, 403);

    t.diagnostic('checkpoint: both companies remain independently accessible after cross-company denials');
    const alphaStillWorks = await request('/portal/me', 'alpha');
    const betaStillWorks = await request('/portal/me', 'beta');
    assert.equal(alphaStillWorks.status, 200);
    assert.equal(betaStillWorks.status, 200);
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
    }
    await pool.query('DELETE FROM provider_portal_audit_log WHERE provider_id IN (?,?)', [alphaProviderId, betaProviderId]).catch(() => {});
    await pool.query('DELETE FROM provider_inquiry_responses WHERE assignment_id IN (?,?)', [alphaAssignmentId, betaAssignmentId]).catch(() => {});
    await pool.query('DELETE FROM inquiry_provider_assignments WHERE id IN (?,?)', [alphaAssignmentId, betaAssignmentId]).catch(() => {});
    if (alphaInquiryId) await pool.query('DELETE FROM inquiries WHERE id=?', [alphaInquiryId]).catch(() => {});
    if (betaInquiryId) await pool.query('DELETE FROM inquiries WHERE id=?', [betaInquiryId]).catch(() => {});
    await pool.query('DELETE FROM provider_user_invitations WHERE id IN (?,?)', [alphaInvitationId, betaInvitationId]).catch(() => {});
    await pool.query('DELETE FROM provider_user_access WHERE id IN (?,?,?)', [alphaAccessId, betaAccessId, revokedAccessId]).catch(() => {});
    await pool.query('DELETE FROM providers WHERE id IN (?,?)', [alphaProviderId, betaProviderId]).catch(() => {});
    await pool.query('DELETE FROM app_users WHERE id IN (?,?,?)', [alphaAdminId, betaAdminId, revokedUserId]).catch(() => {});
    await pool.end();
  }
});
