# MariaDB provider portal read-router conversion — phase 1

Commit: dbbef3556e0585b0bdf16495e9bac7e6fe1c0c64

Implemented an isolated MariaDB-specific read router (`provider-portal-routes-mariadb-read.js`) using the existing adapter result shape (`rows`, `rowCount`) and provider-context middleware.

Converted read endpoints:
- `/me` — permissions clearly indicate mutation and analytics remain unavailable.
- `/dashboard` — summary counts and latest assigned requests using MariaDB placeholders and conditional aggregation.
- `/inquiries` — provider-scoped list/pagination.
- `/inquiries/:assignmentId` — provider-scoped detail; contact fields remain gated on accepted response.
- `/activity` — admin-only provider-scoped audit timeline, paginated.

Explicit 501 responses:
- Analytics not yet converted.
- Response/accept/reject mutation not yet converted.

Important safety boundary: this is a standalone router file and is NOT mounted into the app. Existing MariaDB mount fail-closed gate is unchanged. Invitation router conversion remains pending. CI status was not confirmed for this commit.