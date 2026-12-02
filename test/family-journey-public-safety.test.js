'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'public');
const config = fs.readFileSync(path.join(dir, 'api-config.js'), 'utf8');
const page = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');

test('family preview has no live API target', () => assert.match(config, /window\\.FUNERAL_SMART_API_URL\\s*=\\s*''\\s*;/));
test('demo prices are disclosed as non-commercial', () => {
  assert.match(page, /ESEMPI NON COMMERCIALI/);
  assert.match(page, /Non costituisce offerta commerciale/);
});
test('family inquiry send control is disabled in preview', () => {
  assert.match(page, /Invio online non attivo/);
  assert.doesNotMatch(page, /onclick="sendInquiry\\(\\)"/);
});
test('prepared text is explicitly user-sent', () => {
  assert.match(page, /TESTO DA INVIARE AUTONOMAMENTE/);
  assert.match(page, /Funeral Smart non ha inoltrato questa richiesta/);
});
test('family preview does not request personal contact data', () => {
  assert.doesNotMatch(page, /id="qemail"|id="qphone"|id="qconsent"/);
  assert.match(page, /non raccoglie né invia recapiti personali/);
});
test('copied request retains the no-platform-submission disclaimer', () => {
  assert.match(page, /writeText\\(textToCopy\\)/);
});
