'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const script = page.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script, 'public page must contain its behavior script');
const behavior = script.slice(0, script.indexOf("const API_BASE="));
assert.ok(behavior.includes('function searchOffers()'));
assert.ok(behavior.includes('function makeRequest()'));

function element(value = '') {
  const classes = new Set();
  return {
    value,
    textContent: '',
    dataset: {},
    classList: {
      toggle(name, force) {
        if (force === undefined ? !classes.has(name) : force) classes.add(name);
        else classes.delete(name);
      },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); }
    },
    focusCalled: false,
    scrollCalled: false,
    focus() { this.focusCalled = true; },
    scrollIntoView() { this.scrollCalled = true; }
  };
}

function harness() {
  const ids = {
    city: element('Torino'),
    service: element('Tutti'),
    budget: element('0'),
    country: element(''),
    empty: element(),
    resultNote: element(),
    qservice: element(''),
    qnotes: element(''),
    qcity: element('Torino'),
    qcountry: element(''),
    qbudget: element(''),
    quotePanel: element(),
    requestResult: element(),
    copyRequest: element()
  };
  const cards = [
    Object.assign(element(), { dataset: { price: '1850', service: 'Sepoltura' } }),
    Object.assign(element(), { dataset: { price: '2950', service: 'Cremazione' } }),
    Object.assign(element(), { dataset: { price: '0', service: 'Rimpatrio internazionale' } }),
    Object.assign(element(), { dataset: { price: '3450', service: 'Cremazione + Sepoltura' } })
  ];
  const alerts = [];
  const sandbox = {
    window: {},
    document: {
      getElementById(id) {
        assert.ok(ids[id], 'unexpected element id: ' + id);
        return ids[id];
      },
      querySelectorAll(selector) {
        assert.equal(selector, '#cards .card');
        return cards;
      }
    },
    alert(message) { alerts.push(message); }
  };
  vm.runInNewContext(behavior, sandbox, { timeout: 1000 });
  return { ids, cards, alerts, sandbox };
}

test('service and budget filters hide non-matching demo cards', () => {
  const { ids, cards, sandbox } = harness();
  ids.service.value = 'Cremazione';
  ids.budget.value = '3000';
  ids.city.value = 'Brescia';
  sandbox.searchOffers();
  assert.deepEqual(cards.map(card => card.classList.contains('hidden')), [true, false, true, true]);
  assert.equal(ids.empty.classList.contains('hidden'), true);
  assert.match(ids.resultNote.textContent, /1 schede dimostrative per Brescia/);
  assert.match(ids.resultNote.textContent, /Non sono offerte reali/);
});

test('international repatriation remains visible with a destination and no fixed price', () => {
  const { ids, cards, sandbox } = harness();
  ids.service.value = 'Rimpatrio internazionale';
  ids.budget.value = '2000';
  ids.country.value = 'Romania';
  sandbox.searchOffers();
  assert.deepEqual(cards.map(card => card.classList.contains('hidden')), [true, true, false, true]);
  assert.match(ids.resultNote.textContent, /destinazione: Romania/);
});

test('reset restores the documented initial filters and reruns the search', () => {
  const { ids, cards, sandbox } = harness();
  ids.city.value = 'Milano';
  ids.service.value = 'Cremazione';
  ids.budget.value = '2000';
  ids.country.value = 'Albania';
  sandbox.resetFilters();
  assert.deepEqual([ids.city.value, ids.service.value, ids.budget.value, ids.country.value], ['Torino', 'Tutti', '0', '']);
  assert.ok(cards.every(card => !card.classList.contains('hidden')));
});

test('family inquiry preparation creates a detailed text without submitting it', () => {
  const { ids, alerts, sandbox } = harness();
  ids.qcity.value = 'Brescia';
  ids.qservice.value = 'Rimpatrio internazionale';
  ids.qcountry.value = 'Romania';
  ids.qbudget.value = '2.500 euro';
  ids.qnotes.value = 'Partenza da ospedale';
  sandbox.makeRequest();
  assert.equal(alerts.length, 0);
  assert.match(ids.requestResult.textContent, /TESTO DA INVIARE AUTONOMAMENTE/);
  assert.match(ids.requestResult.textContent, /Comune di partenza: Brescia/);
  assert.match(ids.requestResult.textContent, /Paese di destinazione: Romania/);
  assert.match(ids.requestResult.textContent, /Budget indicativo: 2.500 euro/);
  assert.match(ids.requestResult.textContent, /Partenza da ospedale/);
  assert.match(ids.requestResult.textContent, /Funeral Smart non ha inoltrato questa richiesta/);
  assert.equal(ids.requestResult.classList.contains('hidden'), false);
  assert.equal(ids.copyRequest.classList.contains('hidden'), false);
});

test('inquiry preparation refuses to proceed without a departure municipality', () => {
  const { ids, alerts, sandbox } = harness();
  ids.qcity.value = '  ';
  sandbox.makeRequest();
  assert.deepEqual(alerts, ['Inserisci il Comune di partenza.']);
  assert.equal(ids.requestResult.textContent, '');
  assert.equal(ids.qcity.focusCalled, true);
});

test('service-card action preselects service and carries context into inquiry notes', () => {
  const { ids, sandbox } = harness();
  sandbox.openQuote('Sepoltura', 'Scheda dimostrativa: prezzo simulato.');
  assert.equal(ids.qservice.value, 'Sepoltura');
  assert.match(ids.qnotes.value, /prezzo simulato/);
  assert.equal(ids.qcity.focusCalled, true);
  assert.equal(ids.quotePanel.scrollCalled, true);
});
