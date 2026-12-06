'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const connectionUrl = process.env.MARIADB_TEST_URL;

async function reservePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const port = listener.address().port;
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

test('MariaDB server opens its listener only after the real multi-tenant preflight succeeds', {
  skip: !connectionUrl,
  timeout: 30000
}, async () => {
  const url = new URL(connectionUrl);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname) || !database.endsWith('_test')) {
    throw new Error('Safety stop: MariaDB startup integration requires loopback and an _test database.');
  }

  const port = await reservePort();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_DRIVER: 'mariadb',
      MARIADB_HOST: url.hostname,
      MARIADB_PORT: url.port || '3306',
      MARIADB_DATABASE: database,
      MARIADB_USER: decodeURIComponent(url.username),
      MARIADB_PASSWORD: decodeURIComponent(url.password),
      ENABLE_MULTI_TENANT: 'true',
      MULTI_TENANT_CUTOVER_APPROVED: 'true',
      ENABLE_PROVIDER_PORTAL: 'false',
      ENABLE_MARIADB_PROVIDER_PORTAL_STAGING: 'false',
      PUBLIC_APP_URL: 'http://127.0.0.1:' + port,
      PORT: String(port)
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let output = '';
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  child.stderr.on('data', chunk => { output += chunk.toString(); });

  try {
    const healthUrl = 'http://127.0.0.1:' + port + '/api/health';
    let health = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error('MariaDB server exited before readiness: ' + output);
      try {
        const response = await fetch(healthUrl, { signal: AbortSignal.timeout(1000) });
        if (response.ok) {
          health = await response.json();
          break;
        }
      } catch (_) {
        // The listener is not open yet; retry within the bounded startup window.
      }
      await delay(250);
    }

    assert.ok(health, 'server did not open its listener after the tenant preflight: ' + output);
    assert.equal(health.status, 'ok');
    assert.equal(health.database, 'connected');
    assert.equal(health.driver, 'mariadb');
    assert.match(output, /Tenant cutover preflight superato/);
    assert.match(output, /FUNERAL SMART API in ascolto/);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.kill('SIGTERM');
      await Promise.race([exited, delay(5000)]);
    }
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
});
