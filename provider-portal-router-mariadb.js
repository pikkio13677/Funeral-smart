'use strict';

const express = require('express');
const createReadRouter = require('./provider-portal-routes-mariadb-read');
const createMembershipRouter = require('./provider-portal-membership-routes-mariadb');
const createInvitationRouter = require('./provider-portal-invitation-routes-mariadb');

function createMariaDbProviderPortalRouter({ pool, authenticate, sendInvitationEmail, publicAppUrl } = {}) {
  if (!pool || pool.dialect !== 'mariadb') throw new TypeError('MariaDB provider portal requires the MariaDB adapter.');
  if (typeof authenticate !== 'function') throw new TypeError('Authentication middleware is required.');
  const router = express.Router();
  // Invitation acceptance must precede provider-context middleware because invitees
  // do not have a provider membership until the invitation is accepted.
  router.use(createInvitationRouter({ pool, authenticate, sendInvitationEmail, publicAppUrl }));
  router.use(createReadRouter(pool, { authenticate, capabilities: { manageInvitations: true, manageMembers: true } }));
  router.use(createMembershipRouter({ pool, authenticate }));
  return router;
}

module.exports = createMariaDbProviderPortalRouter;
