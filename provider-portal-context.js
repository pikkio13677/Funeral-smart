'use strict';

function createProviderContext(pool) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL or MariaDB-compatible pool is required.');
  }
  const maria = pool.dialect === 'mariadb';
  if (!maria && pool.dialect && pool.dialect !== 'postgres') {
    throw new TypeError('Unsupported database dialect for provider context.');
  }

  return async function providerContext(req, res, next) {
    if (!req.user?.id) {
      return res.status(401).json({ error: 'Autenticazione richiesta.' });
    }

    try {
      // Resolve provider scope only from the authenticated user; never from
      // request-supplied provider IDs. MariaDB is supported here, but route
      // dispatch remains separately gated until all portal handlers convert.
      const result = await pool.query(
        maria
          ? `SELECT access.provider_id AS providerId,
                    access.role,
                    provider.business_name AS businessName
             FROM provider_user_access access
             JOIN providers provider ON provider.id = access.provider_id
             WHERE access.user_id = ?
               AND access.status = 'active'
               AND provider.status = 'verified'
             ORDER BY access.created_at, access.id
             LIMIT 2`
          : `SELECT access.provider_id AS "providerId",
                    access.role,
                    provider.business_name AS "businessName"
             FROM provider_user_access access
             JOIN providers provider ON provider.id = access.provider_id
             WHERE access.user_id = $1
               AND access.status = 'active'
               AND provider.status = 'verified'
             ORDER BY access.created_at, access.id
             LIMIT 2`,
        [req.user.id]
      );

      if (!result.rowCount) {
        return res.status(403).json({ error: 'Non hai un accesso attivo a un’impresa verificata.' });
      }
      if (result.rowCount > 1) {
        return res.status(409).json({ error: 'Questo account è collegato a più imprese. Selezione impresa non ancora disponibile.' });
      }

      const access = result.rows[0];
      if (!['provider_admin', 'provider_operator'].includes(access.role)) {
        return res.status(403).json({ error: 'Ruolo portale non valido.' });
      }

      req.provider = Object.freeze({
        providerId: access.providerId,
        role: access.role,
        businessName: access.businessName
      });
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = createProviderContext;
