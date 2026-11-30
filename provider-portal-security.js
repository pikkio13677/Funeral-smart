'use strict';

function createProviderPortalSecurity(pool, env = process.env) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('A database pool is required.');
  const maria = pool.dialect === 'mariadb';

  function requireSameOrigin(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    let expectedOrigin;
    try {
      const configured = new URL(env.PUBLIC_APP_URL || '');
      if (configured.protocol !== 'https:') throw new Error('HTTPS required');
      expectedOrigin = configured.origin;
    } catch (_error) {
      return res.status(503).json({ error: 'Origine HTTPS del portale non configurata.' });
    }
    if (req.get('origin') !== expectedOrigin) {
      return res.status(403).json({ error: 'Origine della richiesta non autorizzata.' });
    }
    return next();
  }

  async function requireProviderAdminMfa(req, res, next) {
    if (!req.user?.id) return res.status(401).json({ error: 'Autenticazione richiesta.' });
    try {
      const result = await pool.query(
        maria
          ? `SELECT access.role, (u.totp_enabled_at IS NOT NULL) AS mfaEnabled
             FROM provider_user_access access
             JOIN providers provider ON provider.id = access.provider_id
             JOIN app_users u ON u.id = access.user_id
             WHERE access.user_id = ? AND access.status = 'active'
               AND provider.status = 'verified' AND access.role = 'provider_admin'
             LIMIT 2`
          : `SELECT access.role, (u.totp_enabled_at IS NOT NULL) AS "mfaEnabled"
             FROM provider_user_access access
             JOIN providers provider ON provider.id = access.provider_id
             JOIN app_users u ON u.id = access.user_id
             WHERE access.user_id = $1 AND access.status = 'active'
               AND provider.status = 'verified' AND access.role = 'provider_admin'
             LIMIT 2`,
        [req.user.id]
      );
      if (result.rowCount && result.rows.some(row => row.mfaEnabled !== true && row.mfaEnabled !== 1)) {
        return res.status(403).json({
          error: 'Per accedere come amministratore dell’impresa, attiva prima la verifica in due passaggi (MFA).',
          code: 'PROVIDER_ADMIN_MFA_REQUIRED'
        });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  }

  return { requireSameOrigin, requireProviderAdminMfa };
}

module.exports = createProviderPortalSecurity;
