# MariaDB provider membership management — phase 2

This phase adds an isolated membership-management router. It is not mounted by the application and does not change PostgreSQL production behavior.

## Routes

- `GET /members`: lists at most 100 memberships for the provider resolved from the authenticated user; administrator only; `Cache-Control: no-store`.
- `PATCH /members/:accessId/role`: changes a membership between `provider_admin` and `provider_operator`.
- `DELETE /members/:accessId`: revokes an active membership by changing its status; history is retained.

## Safety invariants

- Provider scope is resolved by `provider-portal-context.js`, not accepted from request data.
- All changes use the MariaDB adapter's `pool.transaction()` and parameterized `?` placeholders.
- Each mutation locks the verified provider row before the membership row. This serializes administrator-changing operations for one provider.
- The last active `provider_admin` cannot be demoted or revoked.
- Membership mutations are recorded in `provider_portal_audit_log` in the same transaction.
- Provider operators cannot list or mutate memberships.
- The router remains unmounted; the MariaDB provider-portal fail-closed guard is unchanged.

## Verification

The unit tests cover adapter rejection, operator denial, provider scoping, no-store responses, last-administrator protection, role changes, revocation, and audit writes. The first CI attempts surfaced three test-fixture assumptions (provider context lookup ordering and role resolution). Those fixtures were corrected in subsequent commits; the latest run must pass both the unit suite and disposable MariaDB integration job before this phase is treated as verified. No production database, Render service, Hestia configuration, merge, or deployment is involved.

## Still incomplete

- Integrate this router with the invitation/read routers only after the remaining provider-portal routes and combined middleware ordering are audited.
- Exercise invitation issue/accept/revoke and membership mutations against the disposable MariaDB CI service.
- Convert analytics and run end-to-end authorization and concurrency tests.
- Keep provider portal disabled on MariaDB until all acceptance criteria are met.
