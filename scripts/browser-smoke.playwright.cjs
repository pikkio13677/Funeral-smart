'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const pathModule = require('node:path');
const { chromium } = require('playwright');

const root = pathModule.resolve(__dirname, '..');
const pages = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/provider-portal.html', ['provider-portal.html', 'text/html; charset=utf-8']]
]);

async function main() {
  const server = http.createServer((req, res) => {
    const entry = pages.get(new URL(req.url, 'http://127.0.0.1').pathname);
    if (!entry) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'content-type': entry[1], 'cache-control': 'no-store' });
    fs.createReadStream(pathModule.join(root, entry[0])).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ headless: true });
  const results = [];
  try {
    {
      const page = await browser.newPage();
      const dialogs = [];
      page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.accept(); });
      let inquiryPayload;
      await page.route('**/api/v1/inquiries', async route => {
        inquiryPayload = route.request().postDataJSON();
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({
          data: { id: 'REQ-BROWSER-TEST' }, message: 'Richiesta di prova registrata.'
        }) });
      });
      await page.addInitScript(apiBase => { window.FUNERAL_SMART_API_URL = apiBase; }, base);
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      await page.locator('#qcity').fill('Torino');
      await page.locator('#qservice').selectOption({ label: 'Rimpatrio internazionale' });
      await page.locator('#qcountry').fill('Romania');
      await page.getByRole('button', { name: 'Prepara testo della richiesta' }).click();
      const prepared = await page.locator('#requestResult').innerText();
      assert.match(prepared, /Torino/);
      assert.match(prepared, /Romania/);
      assert.match(prepared, /Rimpatrio internazionale/);

      await page.getByRole('button', { name: 'Invia richiesta online' }).click();
      assert.match(dialogs.at(-1), /email o telefono/i);
      await page.locator('#qemail').fill('famiglia@example.invalid');
      await page.getByRole('button', { name: 'Invia richiesta online' }).click();
      assert.match(dialogs.at(-1), /privacy/i);
      await page.locator('#qconsent').check();
      await page.getByRole('button', { name: 'Invia richiesta online' }).click();
      await page.getByText('Richiesta registrata con codice REQ-BROWSER-TEST').waitFor();
      assert.equal(inquiryPayload.city, 'Torino');
      assert.equal(inquiryPayload.destinationCountry, 'Romania');
      assert.equal(inquiryPayload.contactEmail, 'famiglia@example.invalid');
      assert.equal(inquiryPayload.privacyConsent, true);
      results.push('public request preparation, contact/privacy validation and mocked submission');
      await page.close();
    }

    {
      const page = await browser.newPage();
      let responseStatus = 'new';
      let responsePayload;
      await page.route('**/api/v1/provider-portal/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const pathname = url.pathname;
        const json = body => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        if (pathname.endsWith('/me')) return json({ data: {
          businessName: 'Impresa Demo Verificata',
          permissions: { manageInvitations: true, manageMembers: true, manageMemberRoles: true, viewActivityLog: true, viewBusinessAnalytics: true }
        } });
        if (pathname.endsWith('/dashboard/analytics')) return json({ data: {
          summary: { monthRequests: 2, monthAccepted: 1, monthRejected: 0, averageResponseHours: 2.5, activeMembers: 1 },
          trend: [{ month: '2026-12', requestCount: 2, responseCount: 1, acceptedCount: 1, rejectedCount: 0 }]
        } });
        if (pathname.endsWith('/dashboard')) return json({ data: { counts: {
          activeCount: responseStatus === 'new' ? 1 : 0, newCount: responseStatus === 'new' ? 1 : 0,
          acceptedCount: responseStatus === 'accepted' ? 1 : 0, rejectedCount: 0
        } } });
        if (pathname.endsWith('/inquiries') && request.method() === 'GET') return json({ data: [{
          assignmentId: 'assignment-browser-1', city: 'Torino', serviceType: 'burial',
          responseStatus, receivedAt: '2026-12-03T10:00:00Z', destinationCountry: null
        }] });
        if (pathname.endsWith('/inquiries/assignment-browser-1') && request.method() === 'GET') return json({ data: {
          city: 'Torino', serviceType: 'Sepoltura', responseStatus,
          contactEmail: responseStatus === 'accepted' ? 'famiglia@example.invalid' : null,
          contactPhone: null
        } });
        if (pathname.endsWith('/inquiries/assignment-browser-1/response') && request.method() === 'POST') {
          responsePayload = request.postDataJSON();
          responseStatus = responsePayload.status;
          return json({ message: 'Risposta registrata.' });
        }
        if (pathname.endsWith('/invitations')) return json({ data: [] });
        if (pathname.endsWith('/members')) return json({ data: [] });
        if (pathname.endsWith('/activity')) return json({ data: [] });
        return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'Mock route not found: ' + pathname }) });
      });
      await page.goto(base + '/provider-portal.html', { waitUntil: 'domcontentloaded' });
      await page.getByText('Impresa Demo Verificata').waitFor();
      await page.getByText('Torino · burial').waitFor();
      assert.equal(await page.locator('#total').innerText(), '1');
      assert.equal(await page.locator('#team').isVisible(), true);
      assert.equal(await page.locator('#activity').isVisible(), true);
      assert.equal(await page.locator('#business-analytics').isVisible(), true);

      await page.getByRole('button', { name: 'Dettaglio' }).click();
      await page.locator('#detail').waitFor({ state: 'visible' });
      assert.match(await page.locator('#detail-body').innerText(), /Visibile solo dopo accettazione/);
      await page.getByRole('button', { name: 'Chiudi' }).click();

      await page.getByRole('button', { name: 'Accetta', exact: true }).click();
      await page.locator('#response').waitFor({ state: 'visible' });
      await page.locator('#reason').fill('La richiesta è stata presa in carico dal nostro ufficio.');
      await page.locator('#confirm').click();
      await page.getByText('Risposta registrata.').waitFor();
      assert.equal(responsePayload.status, 'accepted');
      assert.equal(responsePayload.reason, 'La richiesta è stata presa in carico dal nostro ufficio.');
      results.push('provider portal permissions, dashboard, privacy masking, detail and accepted-response interaction');
      await page.close();
    }

    {
      const page = await browser.newPage();
      await page.route('**/api/v1/provider-portal/**', async route => {
        const pathname = new URL(route.request().url()).pathname;
        const body = pathname.endsWith('/me')
          ? { data: { businessName: 'Collaboratore Demo', permissions: { manageInvitations: false, manageMembers: false, viewActivityLog: false, viewBusinessAnalytics: false } } }
          : pathname.endsWith('/dashboard') ? { data: { counts: { activeCount: 0, newCount: 0, acceptedCount: 0, rejectedCount: 0 } } }
          : pathname.endsWith('/inquiries') ? { data: [] }
          : { data: [] };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      });
      await page.goto(base + '/provider-portal.html', { waitUntil: 'domcontentloaded' });
      await page.getByText('Collaboratore Demo').waitFor();
      assert.equal(await page.locator('#team').isVisible(), false);
      assert.equal(await page.locator('#activity').isVisible(), false);
      assert.equal(await page.locator('#business-analytics').isVisible(), false);
      results.push('provider operator cannot see admin-only team, activity or analytics sections');
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
  for (const result of results) process.stdout.write('PASS ' + result + '\n');
  process.stdout.write('Browser smoke tests passed: ' + results.length + '\n');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
