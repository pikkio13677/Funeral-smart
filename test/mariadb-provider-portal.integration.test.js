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

test('MariaDB provider portal schema supports invitations, membership and scoped responses', { skip: !urlValue, timeout: 30000 }, async (t) => {
  const url = new URL(urlValue);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!['127.0.0.1','localhost','::1'].includes(url.hostname) || !database.endsWith('_test')) {
    throw new Error('Safety stop: provider portal integration requires loopback and _test database.');
  }
  const pool = mariadb.createPool({
    host:url.hostname, port:Number(url.port||3306), user:decodeURIComponent(url.username),
    password:decodeURIComponent(url.password), database, connectionLimit:8
  });
  const userId=crypto.randomUUID(), inviteeId=crypto.randomUUID(), providerId=crypto.randomUUID(), accessId=crypto.randomUUID();
  const inviteeEmail='invitee-'+inviteeId.slice(0,8)+'@example.invalid';
  const acceptanceToken='parallel-acceptance-'+crypto.randomBytes(24).toString('hex');
  const acceptanceInvitationId=crypto.randomUUID();
  const invitationId=crypto.randomUUID(), assignmentId=crypto.randomUUID(), responseId=crypto.randomUUID();
  let inquiryId;
  let concurrentInquiryId;
  const concurrentAssignmentId=crypto.randomUUID();
  let server;
  try {
    await pool.query("INSERT INTO app_users(id,username,display_name,password_hash,role,email,email_verified_at) VALUES(?,?,?,'test-hash','operator',?,NOW(3))",
      [userId,'provider-portal-'+userId.slice(0,8),'Provider Portal Test','provider-'+userId.slice(0,8)+'@example.invalid']);
    await pool.query("INSERT INTO app_users(id,username,display_name,password_hash,role,email,email_verified_at) VALUES(?,?,?,'test-hash','operator',?,NOW(3))",
      [inviteeId,'provider-invitee-'+inviteeId.slice(0,8),'Provider Invitee Test',inviteeEmail]);
    await pool.query("INSERT INTO providers(id,business_name,vat_number,city,status,verification_date) VALUES(?,?,?,'Brescia','verified',NOW(3))",
      [providerId,'Impresa Portale Test','PV'+providerId.slice(0,8)]);
    await pool.query("INSERT INTO provider_user_access(id,provider_id,user_id,role,invited_by_user_id,status) VALUES(?,?,?,'provider_admin',?,'active')",
      [accessId,providerId,userId,userId]);
    await pool.query("INSERT INTO provider_user_invitations(id,provider_id,email,role,token_hash,invited_by_user_id,expires_at) VALUES(?,?,?,'provider_operator',?,?,DATE_ADD(NOW(3),INTERVAL 1 DAY))",
      [acceptanceInvitationId,providerId,inviteeEmail,crypto.createHash('sha256').update(acceptanceToken).digest('hex'),userId]);
    await pool.query("INSERT INTO provider_user_invitations(id,provider_id,email,role,token_hash,invited_by_user_id,expires_at) VALUES(?,?,?,'provider_operator',?,?,DATE_ADD(NOW(3),INTERVAL 1 DAY))",
      [invitationId,providerId,'collega-'+userId.slice(0,8)+'@example.invalid',crypto.createHash('sha256').update(invitationId).digest('hex'),userId]);
    const ins=await pool.query("INSERT INTO inquiries(city,service_type,contact_email,privacy_consent,status) VALUES('Brescia','burial','family@example.invalid',TRUE,'assigned')");
    inquiryId=Number(ins.insertId);
    await pool.query("INSERT INTO inquiry_provider_assignments(id,inquiry_id,provider_id,assigned_by_user_id,status) VALUES(?,?,?,?,'active')",
      [assignmentId,inquiryId,providerId,userId]);
    await pool.query("INSERT INTO provider_inquiry_responses(id,assignment_id,provider_id,status,reason,responded_by_user_id) VALUES(?,?,?,'accepted','Verifica test integrazione portale',?)",
      [responseId,assignmentId,providerId,userId]);
    await pool.query("INSERT INTO provider_portal_audit_log(provider_id,user_id,assignment_id,action,reason) VALUES(?,?,?,'inquiry.accepted','Test portale imprese')",[providerId,userId,assignmentId]);
    // Exercise the real composed Express router against the disposable MariaDB schema.
    const adapter = createMariaDbAdapter(pool);
    const app = express();
    app.use(express.json());
    app.use('/portal', createProviderPortalRouter({
      pool: adapter,
      authenticate(req, _res, next) { req.user = { id: req.headers['x-test-invitee'] === 'yes' ? inviteeId : userId, role: 'operator' }; next(); },
      sendInvitationEmail: async () => {},
      publicAppUrl: 'https://funeralsmart.app'
    }));
    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = 'http://127.0.0.1:' + server.address().port;

    t.diagnostic('checkpoint: provider /me');
    const me = await fetch(baseUrl + '/portal/me');
    assert.equal(me.status, 200);
    const meBody = await me.json();
    assert.equal(meBody.data.providerId, providerId);
    assert.equal(meBody.data.permissions.manageMembers, true);

    const members = await fetch(baseUrl + '/portal/members');
    assert.equal(members.status, 200);
    assert.equal((await members.json()).data.length, 1);

    const invitationsResponse = await fetch(baseUrl + '/portal/invitations');
    assert.equal(invitationsResponse.status, 200);
    assert.equal((await invitationsResponse.json()).data.length, 2);

    const inquiries = await fetch(baseUrl + '/portal/inquiries');
    assert.equal(inquiries.status, 200);
    assert.equal((await inquiries.json()).data.length, 1);

    const activity = await fetch(baseUrl + '/portal/activity');
    assert.equal(activity.status, 200);

    const analytics = await fetch(baseUrl + '/portal/dashboard/analytics');
    assert.equal(analytics.status, 200);
    assert.equal((await analytics.json()).data.trend.length, 6);

    t.diagnostic('checkpoint: duplicate response rejection');
    const duplicateResponse = await fetch(baseUrl + '/portal/inquiries/' + assignmentId + '/response', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'rejected', reason: 'Risposta duplicata di collaudo' })
    });
    assert.equal(duplicateResponse.status, 409);
    await duplicateResponse.arrayBuffer();

    // Two simultaneous responses for the same assignment must serialize:
    // exactly one succeeds and the other observes the committed response.
    const concurrentInquiry = await pool.query(
      "INSERT INTO inquiries(city,service_type,contact_email,privacy_consent,status) VALUES('Brescia','burial','parallel-family@example.invalid',TRUE,'assigned')"
    );
    concurrentInquiryId = Number(concurrentInquiry.insertId);
    await pool.query(
      "INSERT INTO inquiry_provider_assignments(id,inquiry_id,provider_id,assigned_by_user_id,status) VALUES(?,?,?,?,'active')",
      [concurrentAssignmentId,concurrentInquiryId,providerId,userId]
    );
    const parallelPayload = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'accepted', reason: 'Risposta concorrente di collaudo' })
    };
    t.diagnostic('checkpoint: concurrent inquiry responses start');
    const parallelResults = await Promise.all([
      fetch(baseUrl + '/portal/inquiries/' + concurrentAssignmentId + '/response', { ...parallelPayload, signal: AbortSignal.timeout(15000) }),
      fetch(baseUrl + '/portal/inquiries/' + concurrentAssignmentId + '/response', { ...parallelPayload, signal: AbortSignal.timeout(15000) })
    ]);
    assert.deepEqual(parallelResults.map(response => response.status).sort(), [200, 409]);
    await Promise.all(parallelResults.map(response => response.arrayBuffer()));
    const parallelRows = await pool.query(
      'SELECT id FROM provider_inquiry_responses WHERE assignment_id=?',
      [concurrentAssignmentId]
    );
    assert.equal(parallelRows.length, 1);

    t.diagnostic('checkpoint: invalid invitation acceptance');
    const invalidAcceptance = await fetch(baseUrl + '/portal/invitations/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'invalid-token-value-that-is-long-enough-1234567890' })
    });
    assert.equal(invalidAcceptance.status, 400);
    await invalidAcceptance.arrayBuffer();

    // Two simultaneous HTTP acceptances of the same valid token must serialize
    // on the invitation row lock: one membership is created, the other is rejected.
    const acceptOptions = {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-invitee': 'yes' },
      body: JSON.stringify({ token: acceptanceToken })
    };
    t.diagnostic('checkpoint: concurrent invitation acceptance start');
    const simultaneousAcceptances = await Promise.all([
      fetch(baseUrl + '/portal/invitations/accept', { ...acceptOptions, signal: AbortSignal.timeout(15000) }),
      fetch(baseUrl + '/portal/invitations/accept', { ...acceptOptions, signal: AbortSignal.timeout(15000) })
    ]);
    assert.deepEqual(simultaneousAcceptances.map(response => response.status).sort(), [201, 400]);
    await Promise.all(simultaneousAcceptances.map(response => response.arrayBuffer()));
    t.diagnostic('checkpoint: concurrent invitation acceptance responses received');
    const acceptedInvite = await pool.query(
      'SELECT status, accepted_by_user_id AS acceptedByUserId FROM provider_user_invitations WHERE id=?',
      [acceptanceInvitationId]
    );
    assert.equal(acceptedInvite.length, 1);
    assert.equal(acceptedInvite[0].status, 'accepted');
    assert.equal(acceptedInvite[0].acceptedByUserId, inviteeId);
    const acceptedMembership = await pool.query(
      'SELECT id, role, status FROM provider_user_access WHERE provider_id=? AND user_id=?',
      [providerId, inviteeId]
    );
    assert.equal(acceptedMembership.length, 1);
    assert.equal(acceptedMembership[0].role, 'provider_operator');
    assert.equal(acceptedMembership[0].status, 'active');

    const invitations=await pool.query('SELECT id,status FROM provider_user_invitations WHERE id=?',[invitationId]);
    const responses=await pool.query('SELECT status FROM provider_inquiry_responses WHERE id=?',[responseId]);
    assert.equal(invitations.length,1);
    assert.equal(invitations[0].status,'pending');
    assert.equal(responses[0].status,'accepted');
  } finally {
    t.diagnostic('checkpoint: integration cleanup begins');
    if (server) {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
    }
    if(concurrentInquiryId) {
      await pool.query('DELETE FROM provider_portal_audit_log WHERE assignment_id=?',[concurrentAssignmentId]);
      await pool.query('DELETE FROM provider_inquiry_responses WHERE assignment_id=?',[concurrentAssignmentId]);
      await pool.query('DELETE FROM inquiry_provider_assignments WHERE id=?',[concurrentAssignmentId]);
      await pool.query('DELETE FROM inquiries WHERE id=?',[concurrentInquiryId]);
    }
    if(inquiryId) {
      await pool.query('DELETE FROM provider_portal_audit_log WHERE provider_id=?',[providerId]);
      await pool.query('DELETE FROM provider_inquiry_responses WHERE assignment_id=?',[assignmentId]);
      await pool.query('DELETE FROM inquiry_provider_assignments WHERE inquiry_id=?',[inquiryId]);
      await pool.query('DELETE FROM inquiries WHERE id=?',[inquiryId]);
    }
    await pool.query('DELETE FROM provider_user_invitations WHERE id IN (?,?)',[invitationId,acceptanceInvitationId]);
    // Remove every membership created by this fixture, including the invitee
    // membership created by the successful invitation-acceptance flow.
    await pool.query('DELETE FROM provider_user_access WHERE provider_id=? AND user_id IN (?,?)',[providerId,userId,inviteeId]);
    await pool.query('DELETE FROM providers WHERE id=?',[providerId]);
    await pool.query('DELETE FROM app_users WHERE id IN (?,?)',[userId,inviteeId]);
    await pool.end();
  }
});
