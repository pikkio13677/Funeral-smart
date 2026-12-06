'use strict';

const express = require('express');
const { randomUUID } = require('node:crypto');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { z } = require('zod');
const scrypt = promisify(crypto.scrypt);

const ROLES = ['admin', 'manager', 'operator', 'warehouse', 'accounting'];
const ROLE_LABELS = {
  admin: 'Amministratore',
  manager: 'Responsabile',
  operator: 'Operatore',
  warehouse: 'Magazziniere',
  accounting: 'Amministrazione',
  platform_owner: 'Proprietario piattaforma'
};
const SESSION_COOKIE = 'fs_session';
const SESSION_DAYS = 8;

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aa = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(password, salt, 64);
  return 'scrypt$' + salt.toString('hex') + '$' + derived.toString('hex');
}
async function verifyPassword(password, stored) {
  try {
    const [scheme, saltHex, hashHex] = stored.split('$');
    if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch (_e) { return false; }
}

function base32Encode(buffer) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0, output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { output += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}
function base32Decode(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0; const output = [];
  for (const char of input.toUpperCase().replace(/=+$/,'')) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error('Segreto MFA non valido.');
    value = (value << 5) | index; bits += 5;
    if (bits >= 8) { output.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(output);
}
function encryptionKey() {
  const value = process.env.TOTP_ENCRYPTION_KEY || '';
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new Error('Configurazione MFA incompleta: TOTP_ENCRYPTION_KEY deve contenere 64 caratteri esadecimali.');
  return Buffer.from(value, 'hex');
}
function encryptTotpSecret(secret) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join(':');
}
function decryptTotpSecret(value) {
  const [version, ivHex, tagHex, dataHex] = String(value || '').split(':');
  if (version !== 'v1' || !ivHex || !tagHex || !dataHex) throw new Error('Segreto MFA non valido.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
}
function totpCode(secret, counter) {
  const key = base32Decode(secret);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac('sha1', key).update(message).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24) | ((digest[offset + 1] & 255) << 16) | ((digest[offset + 2] & 255) << 8) | (digest[offset + 3] & 255);
  return String(binary % 1000000).padStart(6, '0');
}
function verifyTotp(secret, code) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return false;
  const counter = Math.floor(Date.now() / 30000);
  for (let delta = -1; delta <= 1; delta++) {
    const expected = Buffer.from(totpCode(secret, counter + delta));
    const supplied = Buffer.from(code);
    if (expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied)) return true;
  }
  return false;
}
function crossOriginCookieOptions(maxAge) {
  // Render serves the staging web and API on different HTTPS origins. Browsers
  // treat their fetches as cross-site, so session/MFA cookies must be sent with
  // SameSite=None; Secure even when NODE_ENV is not set to production.
  const isHttpsDeployment = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true';
  return {
    httpOnly: true,
    secure: isHttpsDeployment,
    sameSite: isHttpsDeployment ? 'none' : 'lax',
    path: '/',
    maxAge
  };
}

function challengeCookieOptions() {
  return crossOriginCookieOptions(5 * 60 * 1000);
}

function cookieOptions() {
  return crossOriginCookieOptions(SESSION_DAYS * 24 * 60 * 60 * 1000);
}

module.exports = function createAuth(pool) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('A PostgreSQL or MariaDB database adapter is required.');
  const maria = pool.dialect === 'mariadb';
  if (!maria && pool.dialect && pool.dialect !== 'postgres') throw new TypeError('Unsupported database dialect for authentication.');
  if (maria && typeof pool.transaction !== 'function') throw new TypeError('MariaDB authentication requires transactional adapter support.');
  const router = express.Router();

  async function audit(user, req, action, resource = null, resourceId = null) {
    await pool.query(
      maria
        ? 'INSERT INTO audit_log(user_id, username, action, resource, resource_id, ip_address) VALUES(?,?,?,?,?,?)'
        : 'INSERT INTO audit_log(user_id, username, action, resource, resource_id, ip_address) VALUES($1,$2,$3,$4,$5,$6)',
      [user?.id || null, user?.username || null, action, resource, resourceId, req.ip || null]
    );
  }

  async function authenticate(req, res, next) {
    try {
      const token = req.cookies?.[SESSION_COOKIE] || null;
      if (token) {
        const found = await pool.query(
          maria
            ? `SELECT u.id,u.username,u.display_name AS displayName,u.role,u.active,(u.totp_enabled_at IS NOT NULL) AS mfaEnabled
               FROM app_sessions s JOIN app_users u ON u.id=s.user_id
               WHERE s.token_hash=? AND s.expires_at>NOW(3) AND u.active=TRUE`
            : `SELECT u.id,u.username,u.display_name AS "displayName",u.role,u.active,(u.totp_enabled_at IS NOT NULL) AS "mfaEnabled"
               FROM app_sessions s JOIN app_users u ON u.id=s.user_id
               WHERE s.token_hash=$1 AND s.expires_at>NOW() AND u.active=TRUE`,
          [tokenHash(token)]
        );
        if (found.rowCount) {
          req.user = found.rows[0];
          if (['admin', 'platform_owner'].includes(req.user.role) && !req.user.mfaEnabled && !['/mfa/setup','/mfa/enable','/me','/logout'].includes(req.path)) return res.status(403).json({ error: 'Per proteggere l’account amministratore, configura prima la verifica in due passaggi.' });
          await pool.query(maria ? 'UPDATE app_sessions SET last_seen_at=NOW(3) WHERE token_hash=?' : 'UPDATE app_sessions SET last_seen_at=NOW() WHERE token_hash=$1', [tokenHash(token)]);
          return next();
        }
      }

      // Compatibilità temporanea: la chiave condivisa resta valida solo finché
      // non viene creato il primo account nominativo. Poi viene disabilitata.
      const count = await pool.query(maria ? 'SELECT COUNT(*) AS total FROM app_users' : 'SELECT COUNT(*)::int AS total FROM app_users');
      if (count.rows[0].total === 0) {
        const supplied = req.get('x-admin-key');
        const expected = process.env.ADMIN_API_KEY;
        if (expected && safeEqual(supplied, expected)) {
          req.user = { id: null, username: 'legacy-admin', displayName: 'Accesso temporaneo', role: 'admin' };
          return next();
        }
      }
      return res.status(401).json({ error: 'Sessione non valida o scaduta. Accedi di nuovo.' });
    } catch (e) { next(e); }
  }

  function authorize(req, res, next) {
    const role = req.user?.role;
    if (role === 'admin') return next();
    const method = req.method.toUpperCase();
    const path = req.path;
    if (role === 'manager' && method === 'GET') return next();
    const allowed = {
      operator: [
        /^\/(cases|customers|tasks)(\/|$)/
      ],
      warehouse: [
        /^\/inventory(\/|$)/
      ],
      accounting: [
        /^\/invoices(\/|$)/
      ]
    };
    const permitted = (allowed[role] || []).some(pattern => pattern.test(path));
    if (permitted && ['GET', 'POST', 'PATCH'].includes(method)) return next();
    return res.status(403).json({ error: 'Non hai i permessi per questo reparto.' });
  }

  router.post('/bootstrap', async (req, res, next) => {
    const parsed = z.object({
      token: z.string().min(24).max(300),
      username: z.string().trim().min(3).max(60).regex(/^[a-zA-Z0-9._-]+$/),
      displayName: z.string().trim().min(2).max(160),
      password: z.string().min(12).max(200)
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Dati non validi. La password deve avere almeno 12 caratteri.' });
    if (!process.env.BOOTSTRAP_ADMIN_TOKEN || !safeEqual(parsed.data.token, process.env.BOOTSTRAP_ADMIN_TOKEN)) {
      return res.status(403).json({ error: 'Token iniziale non valido.' });
    }
    if (maria) {
      try {
        const outcome = await pool.transaction(async tx => {
          // Lock the singleton state row; unlike PostgreSQL table locks this is
          // portable to InnoDB and serializes concurrent bootstrap attempts.
          const state = await tx.query(
            'SELECT consumed_at FROM platform_bootstrap_state WHERE singleton = 1 FOR UPDATE'
          );
          if (!state.rowCount || state.rows[0].consumed_at) {
            return { status: 409, body: { error: 'Bootstrap proprietario già utilizzato. Accesso iniziale disabilitato.' } };
          }
          const existingOwner = await tx.query(
            "SELECT 1 FROM platform_access WHERE role = 'owner' AND status = 'active' LIMIT 1"
          );
          if (existingOwner.rowCount) {
            return { status: 409, body: { error: 'Esiste già un proprietario attivo della piattaforma.' } };
          }
          const id = randomUUID();
          const username = parsed.data.username.toLowerCase();
          const passwordHash = await hashPassword(parsed.data.password);
          await tx.query(
            "INSERT INTO app_users(id,username,display_name,password_hash,role) VALUES(?,?,?,?, 'platform_owner')",
            [id, username, parsed.data.displayName, passwordHash]
          );
          await tx.query(
            "INSERT INTO platform_access(user_id,role,status) VALUES(?,'owner','active')",
            [id]
          );
          await tx.query(
            'UPDATE platform_bootstrap_state SET consumed_at = NOW(3), consumed_by = ? WHERE singleton = 1',
            [id]
          );
          await tx.query(
            'INSERT INTO audit_log(user_id, username, action, resource, resource_id, ip_address) VALUES(?,?,?,?,?,?)',
            [id, username, 'platform.owner.bootstrap.created', 'platform_access', id, req.ip || null]
          );
          const created = await tx.query(
            'SELECT id, username, display_name AS displayName, role FROM app_users WHERE id = ?',
            [id]
          );
          return { status: 201, body: { data: created.rows[0], message: 'Proprietario della piattaforma creato. Accedi e attiva subito la verifica in due passaggi.' } };
        });
        return res.status(outcome.status).json(outcome.body);
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Username già utilizzato oppure proprietario già presente.' });
        return next(e);
      }
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // The singleton state row serializes attempts and makes the bootstrap one-time,
      // even when legacy company users already exist.
      await client.query('LOCK TABLE platform_bootstrap_state IN EXCLUSIVE MODE');
      const state = await client.query(
        'SELECT consumed_at FROM platform_bootstrap_state WHERE singleton = TRUE FOR UPDATE'
      );
      if (!state.rowCount || state.rows[0].consumed_at) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Bootstrap proprietario già utilizzato. Accesso iniziale disabilitato.' });
      }
      const existingOwner = await client.query(
        "SELECT 1 FROM platform_access WHERE role = 'owner' AND status = 'active' LIMIT 1"
      );
      if (existingOwner.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Esiste già un proprietario attivo della piattaforma.' });
      }
      const passwordHash = await hashPassword(parsed.data.password);
      const created = await client.query(
        `INSERT INTO app_users(username,display_name,password_hash,role) VALUES($1,$2,$3,'platform_owner') RETURNING id,username,display_name AS "displayName",role`,
        [parsed.data.username.toLowerCase(), parsed.data.displayName, passwordHash]
      );
      await client.query(
        "INSERT INTO platform_access(user_id,role,status) VALUES($1,'owner','active')",
        [created.rows[0].id]
      );
      await client.query(
        'UPDATE platform_bootstrap_state SET consumed_at = NOW(), consumed_by = $1 WHERE singleton = TRUE',
        [created.rows[0].id]
      );
      await client.query(
        'INSERT INTO audit_log(user_id, username, action, resource, resource_id, ip_address) VALUES($1,$2,$3,$4,$5,$6)',
        [created.rows[0].id, created.rows[0].username, 'platform.owner.bootstrap.created', 'platform_access', created.rows[0].id, req.ip || null]
      );
      await client.query('COMMIT');
      res.status(201).json({ data: created.rows[0], message: 'Proprietario della piattaforma creato. Accedi e attiva subito la verifica in due passaggi.' });
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (_rollbackError) {}
      if (e.code === '23505') return res.status(409).json({ error: 'Username già utilizzato oppure proprietario già presente.' });
      next(e);
    } finally { client.release(); }
  });


  router.post('/mfa/verify-login', async (req, res, next) => {
    const parsed = z.object({ code: z.string().trim().min(6).max(32) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Inserisci il codice Authenticator o un codice di recupero.' });
    const challenge = req.cookies?.fs_mfa_challenge;
    if (!challenge) return res.status(401).json({ error: 'Verifica scaduta. Ripeti il login.' });
    try {
      const found = await pool.query(
        maria
          ? 'SELECT c.user_id,c.attempts,u.username,u.display_name AS displayName,u.role,u.totp_secret_enc,u.recovery_codes_hashes FROM app_mfa_challenges c JOIN app_users u ON u.id=c.user_id WHERE c.token_hash=? AND c.expires_at>NOW(3) AND u.active=TRUE'
          : 'SELECT c.user_id,c.attempts,u.username,u.display_name AS "displayName",u.role,u.totp_secret_enc,u.recovery_codes_hashes FROM app_mfa_challenges c JOIN app_users u ON u.id=c.user_id WHERE c.token_hash=$1 AND c.expires_at>NOW() AND u.active=TRUE',
        [tokenHash(challenge)]
      );
      if (!found.rowCount) return res.status(401).json({ error: 'Verifica scaduta. Ripeti il login.' });
      const row = found.rows[0];
      if (row.attempts >= 5) {
        await pool.query(maria ? 'DELETE FROM app_mfa_challenges WHERE token_hash=?' : 'DELETE FROM app_mfa_challenges WHERE token_hash=$1', [tokenHash(challenge)]);
        return res.status(429).json({ error: 'Troppi tentativi. Ripeti il login.' });
      }
      let valid = false;
      let usedRecoveryHash = null;
      try { valid = verifyTotp(decryptTotpSecret(row.totp_secret_enc), parsed.data.code); } catch (_e) {}
      if (!valid) {
        const candidate = parsed.data.code.replace(/\s/g, '').toUpperCase();
        const candidateHash = tokenHash(candidate);
        const recoveryHashes = maria
          ? (Array.isArray(row.recovery_codes_hashes) ? row.recovery_codes_hashes : JSON.parse(row.recovery_codes_hashes || '[]'))
          : (row.recovery_codes_hashes || []);
        if (recoveryHashes.includes(candidateHash)) { valid = true; usedRecoveryHash = candidateHash; }
      }
      if (!valid) {
        await pool.query(maria ? 'UPDATE app_mfa_challenges SET attempts=attempts+1 WHERE token_hash=?' : 'UPDATE app_mfa_challenges SET attempts=attempts+1 WHERE token_hash=$1', [tokenHash(challenge)]);
        return res.status(401).json({ error: 'Codice non valido. Riprova.' });
      }
      if (usedRecoveryHash) {
        if (maria) {
          const hashes = (Array.isArray(row.recovery_codes_hashes) ? row.recovery_codes_hashes : JSON.parse(row.recovery_codes_hashes || '[]')).filter(value => value !== usedRecoveryHash);
          await pool.query('UPDATE app_users SET recovery_codes_hashes=? WHERE id=?', [JSON.stringify(hashes), row.user_id]);
        } else {
          await pool.query('UPDATE app_users SET recovery_codes_hashes=array_remove(recovery_codes_hashes,$1) WHERE id=$2', [usedRecoveryHash, row.user_id]);
        }
      }
      await pool.query(maria ? 'DELETE FROM app_mfa_challenges WHERE token_hash=?' : 'DELETE FROM app_mfa_challenges WHERE token_hash=$1', [tokenHash(challenge)]);
      const session = crypto.randomBytes(32).toString('base64url');
      await pool.query(
        maria
          ? 'INSERT INTO app_sessions(id,user_id,token_hash,expires_at) VALUES(?,?,?,DATE_ADD(NOW(3), INTERVAL 8 DAY))'
          : 'INSERT INTO app_sessions(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+($3 || \' days\')::interval)',
        maria ? [randomUUID(), row.user_id, tokenHash(session)] : [row.user_id, tokenHash(session), String(SESSION_DAYS)]
      );
      await pool.query(maria ? 'UPDATE app_users SET last_login_at=NOW(3) WHERE id=?' : 'UPDATE app_users SET last_login_at=NOW() WHERE id=$1', [row.user_id]);
      await audit({ id: row.user_id, username: row.username }, req, usedRecoveryHash ? 'auth.login.recovery' : 'auth.login.mfa');
      res.clearCookie('fs_mfa_challenge', challengeCookieOptions());
      res.cookie(SESSION_COOKIE, session, cookieOptions());
      res.json({ data: { id: row.user_id, username: row.username, displayName: row.displayName, role: row.role, roleLabel: ROLE_LABELS[row.role], mfaEnabled: true } });
    } catch (e) { next(e); }
  });

  router.post('/mfa/setup', authenticate, async (req, res, next) => {
    if (!req.user?.id) return res.status(403).json({ error: 'Account nominativo richiesto.' });
    if (req.user.mfaEnabled) return res.status(409).json({ error: 'La verifica in due passaggi è già attiva. Per modificarla serve una procedura di recupero amministrata.' });
    try {
      encryptionKey();
      const secret = base32Encode(crypto.randomBytes(20));
      await pool.query(maria ? 'UPDATE app_users SET totp_pending_secret_enc=? WHERE id=?' : 'UPDATE app_users SET totp_pending_secret_enc=$1 WHERE id=$2', [encryptTotpSecret(secret), req.user.id]);
      const label = encodeURIComponent('FUNERAL SMART:' + req.user.username);
      const issuer = encodeURIComponent('FUNERAL SMART');
      const otpauthUrl = 'otpauth://totp/' + label + '?secret=' + secret + '&issuer=' + issuer + '&algorithm=SHA1&digits=6&period=30';
      res.json({ secret, otpauthUrl, message: 'Aggiungi questo account alla tua app Authenticator usando la chiave segreta.' });
    } catch (e) { next(e); }
  });

  router.post('/mfa/enable', authenticate, async (req, res, next) => {
    if (!req.user?.id) return res.status(403).json({ error: 'Account nominativo richiesto.' });
    const parsed = z.object({ code: z.string().trim().regex(/^\d{6}$/) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Inserisci il codice a 6 cifre mostrato da Authenticator.' });
    try {
      const found = await pool.query(maria ? 'SELECT totp_pending_secret_enc FROM app_users WHERE id=?' : 'SELECT totp_pending_secret_enc FROM app_users WHERE id=$1', [req.user.id]);
      if (!found.rowCount || !found.rows[0].totp_pending_secret_enc) return res.status(409).json({ error: 'Avvia prima la configurazione MFA.' });
      const secret = decryptTotpSecret(found.rows[0].totp_pending_secret_enc);
      if (!verifyTotp(secret, parsed.data.code)) return res.status(400).json({ error: 'Codice non corretto. Controlla l’orario del telefono e riprova.' });
      const recoveryCodes = Array.from({ length: 10 }, () => crypto.randomBytes(5).toString('hex').toUpperCase());
      const hashes = recoveryCodes.map(code => tokenHash(code));
      await pool.query(maria ? 'UPDATE app_users SET totp_secret_enc=totp_pending_secret_enc,totp_pending_secret_enc=NULL,totp_enabled_at=NOW(3),recovery_codes_hashes=?,updated_at=NOW(3) WHERE id=?' : 'UPDATE app_users SET totp_secret_enc=totp_pending_secret_enc,totp_pending_secret_enc=NULL,totp_enabled_at=NOW(),recovery_codes_hashes=$1,updated_at=NOW() WHERE id=$2', [maria ? JSON.stringify(hashes) : hashes, req.user.id]);
      // Enabling MFA must invalidate every session, including the session used
      // for setup. Otherwise a pre-MFA session could enter platform routes merely
      // because the account now has totp_enabled_at set.
      await pool.query(maria ? 'DELETE FROM app_sessions WHERE user_id=?' : 'DELETE FROM app_sessions WHERE user_id=$1', [req.user.id]);
      await audit(req.user, req, 'auth.mfa.enabled');
      res.clearCookie(SESSION_COOKIE, cookieOptions());
      res.json({ message: 'Verifica in due passaggi attivata. Accedi di nuovo con il codice Authenticator. Conserva i codici di recupero: saranno mostrati una sola volta.', recoveryCodes });
    } catch (e) { next(e); }
  });

  router.post('/login', async (req, res, next) => {
    const parsed = z.object({ username: z.string().trim().min(1).max(60), password: z.string().min(1).max(200) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Inserisci username e password.' });
    try {
      const result = await pool.query(maria ? 'SELECT id,username,display_name AS displayName,password_hash,role,active,totp_enabled_at FROM app_users WHERE username=?' : 'SELECT id,username,display_name AS "displayName",password_hash,role,active,totp_enabled_at FROM app_users WHERE username=$1', [parsed.data.username.toLowerCase()]);
      const user = result.rows[0];
      if (!user || !user.active || !(await verifyPassword(parsed.data.password, user.password_hash))) {
        return res.status(401).json({ error: 'Credenziali non corrette.' });
      }
      if (user.totp_enabled_at) {
        await pool.query(maria ? 'DELETE FROM app_mfa_challenges WHERE expires_at<NOW(3)' : 'DELETE FROM app_mfa_challenges WHERE expires_at<NOW()');
        const challenge = crypto.randomBytes(32).toString('base64url');
        await pool.query(maria ? 'INSERT INTO app_mfa_challenges(id,user_id,token_hash,expires_at) VALUES(?,?,?,DATE_ADD(NOW(3), INTERVAL 5 MINUTE))' : "INSERT INTO app_mfa_challenges(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '5 minutes')", maria ? [randomUUID(), user.id, tokenHash(challenge)] : [user.id, tokenHash(challenge)]);
        res.cookie('fs_mfa_challenge', challenge, challengeCookieOptions());
        return res.json({ mfaRequired: true, message: 'Inserisci il codice a 6 cifre della tua app Authenticator.' });
      }
      const token = crypto.randomBytes(32).toString('base64url');
      await pool.query(maria ? 'INSERT INTO app_sessions(id,user_id,token_hash,expires_at) VALUES(?,?,?,DATE_ADD(NOW(3), INTERVAL 8 DAY))' : 'INSERT INTO app_sessions(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+($3 || \' days\')::interval)', maria ? [randomUUID(), user.id, tokenHash(token)] : [user.id, tokenHash(token), String(SESSION_DAYS)]);
      await pool.query(maria ? 'UPDATE app_users SET last_login_at=NOW(3) WHERE id=?' : 'UPDATE app_users SET last_login_at=NOW() WHERE id=$1', [user.id]);
      await audit(user, req, 'auth.login');
      res.cookie(SESSION_COOKIE, token, cookieOptions());
      res.json({ data: { id: user.id, username: user.username, displayName: user.displayName, role: user.role, roleLabel: ROLE_LABELS[user.role], mfaEnabled: false } });
    } catch (e) { next(e); }
  });

  router.post('/logout', authenticate, async (req, res, next) => {
    try {
      const token = req.cookies?.[SESSION_COOKIE];
      if (token) await pool.query(maria ? 'DELETE FROM app_sessions WHERE token_hash=?' : 'DELETE FROM app_sessions WHERE token_hash=$1', [tokenHash(token)]);
      await audit(req.user, req, 'auth.logout');
      res.clearCookie(SESSION_COOKIE, { ...cookieOptions(), maxAge: undefined });
      res.json({ message: 'Sessione terminata.' });
    } catch (e) { next(e); }
  });

  router.get('/me', authenticate, (req, res) => {
    res.json({ data: { id: req.user.id, username: req.user.username, displayName: req.user.displayName, role: req.user.role, roleLabel: ROLE_LABELS[req.user.role] || 'Accesso temporaneo', mfaEnabled: Boolean(req.user.mfaEnabled) } });
  });

  router.get('/users', authenticate, async (req, res, next) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Solo l’amministratore può gestire gli utenti.' });
    try {
      const result = await pool.query(maria ? 'SELECT id,username,display_name AS displayName,role,active,created_at AS createdAt,last_login_at AS lastLoginAt FROM app_users ORDER BY created_at DESC' : 'SELECT id,username,display_name AS "displayName",role,active,created_at AS "createdAt",last_login_at AS "lastLoginAt" FROM app_users ORDER BY created_at DESC');
      res.json({ data: result.rows, roles: ROLE_LABELS });
    } catch (e) { next(e); }
  });

  router.post('/users', authenticate, async (req, res, next) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Solo l’amministratore può creare utenti.' });
    const parsed = z.object({
      username: z.string().trim().min(3).max(60).regex(/^[a-zA-Z0-9._-]+$/),
      displayName: z.string().trim().min(2).max(160),
      password: z.string().min(12).max(200),
      role: z.enum(ROLES.filter(r => r !== 'admin'))
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Dati non validi. Username 3-60 caratteri e password almeno 12 caratteri.' });
    try {
      const passwordHash = await hashPassword(parsed.data.password);
      const id = randomUUID();
      const params = [parsed.data.username.toLowerCase(), parsed.data.displayName, passwordHash, parsed.data.role];
      const result = maria
        ? await pool.query(
            'INSERT INTO app_users(id,username,display_name,password_hash,role) VALUES(?,?,?,?,?)',
            [id, ...params]
          ).then(async () => pool.query('SELECT id,username,display_name AS displayName,role,active,created_at AS createdAt FROM app_users WHERE id=?', [id]))
        : await pool.query(
            'INSERT INTO app_users(username,display_name,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id,username,display_name AS "displayName",role,active,created_at AS "createdAt"',
            params
          );
      await audit(req.user, req, 'user.created', 'user', result.rows[0].id);
      res.status(201).json({ data: result.rows[0] });
    } catch (e) { if (e.code === '23505' || e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Username già utilizzato.' }); next(e); }
  });

  router.patch('/users/:id/active', authenticate, async (req, res, next) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Solo l’amministratore può modificare gli utenti.' });
    const parsed = z.object({ active: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Stato utente non valido.' });
    if (req.params.id === req.user.id && !parsed.data.active) return res.status(400).json({ error: 'Non puoi disattivare il tuo account mentre sei collegato.' });
    try {
      const result = maria
        ? await pool.query('UPDATE app_users SET active=?,updated_at=NOW(3) WHERE id=?', [parsed.data.active, req.params.id])
            .then(async update => update.rowCount ? pool.query('SELECT id,username,active FROM app_users WHERE id=?', [req.params.id]) : update)
        : await pool.query('UPDATE app_users SET active=$1,updated_at=NOW() WHERE id=$2 RETURNING id,username,active', [parsed.data.active, req.params.id]);
      if (!result.rowCount) return res.status(404).json({ error: 'Utente non trovato.' });
      if (!parsed.data.active) await pool.query(maria ? 'DELETE FROM app_sessions WHERE user_id=?' : 'DELETE FROM app_sessions WHERE user_id=$1', [req.params.id]);
      await audit(req.user, req, parsed.data.active ? 'user.activated' : 'user.deactivated', 'user', req.params.id);
      res.json({ data: result.rows[0] });
    } catch (e) { next(e); }
  });

  return { router, authenticate, authorize };
};

module.exports.hashPassword = hashPassword;
