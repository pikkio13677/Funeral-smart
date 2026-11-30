# MariaDB provider portal route composition — phase 4

A standalone MariaDB-only router now composes the converted provider portal handlers:

- Provider profile, dashboard, inquiry list/detail and activity.
- Transactional inquiry accept/reject responses.
- Provider-admin analytics.
- Provider membership listing, role changes and revocation.
- Invitation creation, listing, revocation and acceptance.

The composition applies the authenticated middleware at each handler boundary and passes only the MariaDB adapter. The `/me` capability response now advertises the converted actions when this composed staging router is used; the read-router standalone default remains conservative.

**Safety:** this router is not mounted by `api-route-mounts.js`. The existing MariaDB fail-closed guard is unchanged. No deployment, production database, Render, Hestia, secrets, or live email configuration was changed. Do not enable until disposable MariaDB end-to-end coverage and security review pass.


## CI handoff

The pull-request workflow should run the repository syntax, Node unit, and isolated MariaDB integration jobs for this branch update. A successful CI run is required before this router composition is considered verified.
