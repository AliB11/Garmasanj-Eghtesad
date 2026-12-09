// تست رگرسیون «جیب من» — ارزش‌گذاری زنده، سود واقعی، ماندگاری و حذف.
// اجرا: NODE_PATH=/tmp/smoke/node_modules node tests/pocket.js   (یا npm test)
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');

const REPO = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
let n = 0, failed = 0;
function t(name, fn) {
  n++;
  try { fn(); console.log('PASS  ' + name); }
  catch (e) { failed++; console.error('FAIL  ' + name + ' :: ' + e.message); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const html = read('index.html');
const live = JSON.parse(read('assets/data/live.json'));
live.generated_at = new Date().toISOString();

function boot(opts) {
  opts = opts || {};
  const dom = new JSDOM(html, { url: 'http://localhost/index.html', pretendToBeVisual: true, runScripts: 'dangerously' });
  const { window } = dom;
  const errs = [];
  window.addEventListener('error', (e) => errs.push(e.message));
  window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  window.fetch = (u) => {
    u = String(u);
    if (u.includes('live.json')) return Promise.resolve({ ok: true, json: () => Promise.resolve(live) });
    if (u.includes('snapshot.json')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ generated_at: '', quotes: {} }) });
    return Promise.reject(new Error('off'));
  };
  if (opts.ls) Object.keys(opts.ls).forEach((k) => window.localStorage.setItem(k, opts.ls[k]));
  for (const s of ['config.js', 'utils.js', 'data.js', 'charts.js', 'ui.js', 'features.js', 'pocket.js', 'app.js']) {
    const el = window.document.createElement('script');
    el.textContent = read('assets/js/' + s);
    window.document.body.appendChild(el);
  }
  return { window, d: window.document, GS: window.GS, errs };
}

(async () => {
  const YEAR = 365.25 * 86400e3;
  const preset = [
    { sym: 'G18', qty: 2, buy: 20000000, at: Date.now() - YEAR },
    { sym: 'USD', qty: 1000, buy: 200000, at: Date.now() },
    { sym: 'OUNCE_TM', qty: 1, buy: 1000, at: Date.now() },   // مشتق — باید رد شود
    { sym: 'G18', qty: -1, buy: 1000, at: Date.now() },       // مقدارِ منفی — باید رد شود
    { sym: 'USD', qty: 1, buy: 0, at: Date.now() },           // قیمت صفر — باید رد شود
  ];
  const { window, d, GS, errs } = boot({ ls: { garmasanj_pocket_v1: JSON.stringify(preset) } });
  await GS.data.bootAll();
  await wait(350);

  t('boot: pocket renders summary + rows and drops invalid entries', () => {
    assert.strictEqual(GS.pocket.holdings().length, 2, JSON.stringify(GS.pocket.holdings()));
    assert.strictEqual(d.querySelectorAll('#pkList .pk-row').length, 2);
    assert.strictEqual(d.querySelectorAll('#pkSummary .pk-stat').length, 4);
    assert.strictEqual(d.querySelectorAll('#pkAsset option').length, 17, 'only toman, non-derived assets');
  });

  t('valuation: live value, nominal P&L and inflation-adjusted real P&L', () => {
    const v = GS.pocket.valuation();
    const g18 = GS.data.quote('G18').p, usd = GS.data.quote('USD').p;
    assert.ok(g18 > 0 && usd > 0);
    const value = 2 * g18 + 1000 * usd;
    const cost = 2 * 20000000 + 1000 * 200000;
    assert.ok(Math.abs(v.value - value) < 1, 'value=' + v.value + ' expected=' + value);
    assert.ok(Math.abs(v.pnl - (value - cost)) < 1, 'pnl=' + v.pnl);
    // بهای خرید فهم گرو (۲×۲۰م) با تورم ۴۲٪ به پولِ امروز بازبیان می‌شود
    const realCost = 2 * 20000000 * 1.42 + 1000 * 200000;
    assert.ok(Math.abs(v.realCost - realCost) < 200, 'realCost=' + v.realCost + ' expected≈' + realCost);
    assert.ok(Math.abs(v.realPnl - (value - realCost)) < 200, 'realPnl=' + v.realPnl);
    assert.strictEqual(v.missing, 0);
  });

  t('add: Persian decimal + empty buy uses the live quote', () => {
    const q = GS.data.quote('G18').p;
    d.querySelector('#pkAsset').value = 'G18';
    d.querySelector('#pkQty').value = '۲٫۵';
    d.querySelector('#pkBuy').value = '';
    d.querySelector('#pkAdd').click();
    const h = GS.pocket.holdings();
    assert.strictEqual(h.length, 3);
    assert.strictEqual(h[2].qty, 2.5);
    assert.strictEqual(h[2].buy, Math.round(q));
    assert.strictEqual(JSON.parse(window.localStorage.getItem(GS.pocket.LS_KEY)).length, 3);
    assert.strictEqual(d.querySelectorAll('#pkList .pk-row').length, 3);
  });

  t('remove: one row goes away and persists', () => {
    d.querySelector('#pkList .pk-x').click();
    assert.strictEqual(GS.pocket.holdings().length, 2);
    assert.strictEqual(JSON.parse(window.localStorage.getItem(GS.pocket.LS_KEY)).length, 2);
  });

  t('clear: first click only arms, second click clears', () => {
    d.querySelector('#pkClear').click();
    assert.strictEqual(GS.pocket.holdings().length, 2, 'first click must not clear');
    assert.ok(d.querySelector('#pkClear').textContent.includes('مطمئنی'));
    d.querySelector('#pkClear').click();
    assert.strictEqual(GS.pocket.holdings().length, 0);
    assert.strictEqual(d.querySelectorAll('#pkList .pk-row').length, 0);
    assert.ok(d.querySelector('#pkList').textContent.includes('هنوز چیزی در جیب نیست'));
  });

  t('summary text: has totals and the honesty line', () => {
    GS.pocket._setHoldings([{ sym: 'USD', qty: 10, buy: 100000, at: Date.now() }]);
    const txt = GS.pocket.summaryText();
    assert.ok(txt.includes('جیب من'), txt);
    assert.ok(txt.includes('توصیه'), txt);
    assert.ok(txt.includes('جمع ارزش') || txt.includes('بدون کوت'), txt);
  });

  t('no window errors in the pocket scenario', () => {
    assert.strictEqual(errs.join('; '), '');
  });

  /* ---- رگرسیون: سنجاقِ ذخیره‌شده از همان بوت اول در تیکر دیده شود ---- */
  {
    const b = boot({ ls: { garmasanj_pins_v1: JSON.stringify(['AED']) } });
    await wait(120); // initStatic با DOMContentLoaded اجرا می‌شود
    t('saved pin is first in the ticker at boot (not after first toggle)', () => {
      assert.strictEqual(b.d.querySelector('#tickerTrack .tk .tk-n').textContent, 'درهم');
      assert.strictEqual(b.d.querySelector('#assetGrid .qcard').dataset.sym, 'AED');
    });
    b.window.close();
  }

  /* ---- رگرسیون: مقایسه‌ی دو سریِ بدونِ هم‌پوشانی نباید بترکد ---- */
  t('compareChart: non-overlapping series → honest empty state (no crash)', () => {
    const now = Date.now();
    const oldSeries = [{ t: now - 80 * 86400e3, p: 100 }, { t: now - 70 * 86400e3, p: 110 }];
    const newSeries = [{ t: now - 2 * 86400e3, p: 200 }, { t: now, p: 220 }];
    const out = GS.charts.compareChart([
      { pts: oldSeries, color: '#f00', name: 'A' },
      { pts: newSeries, color: '#0f0', name: 'B' },
    ], {});
    assert.ok(typeof out === 'string' && out.includes('lc-empty'), out.slice(0, 80));
    // و سری‌های هم‌پوشان هنوز نمودار می‌گیرند
    const ok = GS.charts.compareChart([
      { pts: [{ t: now - 86400e3, p: 100 }, { t: now, p: 110 }], color: '#f00', name: 'A' },
      { pts: [{ t: now - 86400e3, p: 200 }, { t: now, p: 190 }], color: '#0f0', name: 'B' },
    ], {});
    assert.ok(ok.includes('lc-cmp'), ok.slice(0, 80));
  });

  window.close();
  console.log('pocket: ' + n + ' checks, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
