# MariaDB provider portal analytics — phase 3

This phase ports the provider-admin analytics endpoint to MariaDB in a standalone router. The read router mounts it only within its already authenticated provider context; the top-level application still keeps the MariaDB provider portal disabled and unmounted.

## Endpoint

- `GET /dashboard/analytics`: provider administrators only.
- Monthly summary: current-month assignment requests, accepted/rejected responses, average response delay in hours, and active membership count.
- Six-month trend: request and response counts grouped by calendar month, with missing months filled with zeroes.

## Safety and compatibility

- Every query is parameterized and scoped to the provider resolved from the authenticated membership.
- Operators receive HTTP 403 before analytics queries run.
- Uses MariaDB date functions and conditional aggregation; no PostgreSQL date_trunc, generate_series, FILTER, or dollar placeholders.
- Response is marked `Cache-Control: no-store`.
- Empty aggregate values normalize to zero, while an unavailable average remains null.
- Router remains unmounted at the application level; production PostgreSQL is unchanged.

## Verification

Unit tests cover adapter rejection, role authorization, provider scoping, MariaDB SQL compatibility, summary normalization, six-month zero-fill, and no-store behavior. The disposable MariaDB integration workflow must also pass before considering end-to-end readiness.
