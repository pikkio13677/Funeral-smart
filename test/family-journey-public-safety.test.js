'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const apiConfig = fs.readFileSync(path.join(publicDir, 'api-config.js'), 'utf8');
const page = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');

test('family preview does not point at a live API by default', () => {
  assert.match(apiConfig, /window\.FUNERAL_SMART_API_URL\s*=\s*''\s*;/);
});

test('family demo prices are visibly identified as non-commercial examples', () => {
  assert.match(page, /ESEMPI NON COMMERCIALI/);
  assert.match(page, /prezzi e schede in questa versione sono simulati/);
  assert.match(page, /Non costituisce offerta commerciale/);
});

test('family inquiry preparation does not transmit a request when API is unset', () => {
  const guard = page.indexOf("if(!API_BASE){alert('Invio online non ancora attivo");
  const fetchCall = page.indexOf("fetch(API_BASE+'/api/v1/inquiries'");
  assert.notEqual(guard, -1, 'missing fail-closed guard for an unset API endpoint');
  assert.notEqual(fetchCall, -1, 'missing explicit inquiry request call');
  assert.ok(guard < fetchCall, 'the fail-closed guard must run before the network request');
});

test('prepared family inquiry text is explicitly described as user-sent, not platform-sent', () => {
  assert.match(page, /TESTO DA INVIARE AUTONOMAMENTE/);
  assert.match(page, /Funeral Smart non ha inoltrato questa richiesta/);
});
