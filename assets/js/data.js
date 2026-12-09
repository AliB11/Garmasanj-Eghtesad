/* ============================================================
   گرماسنج — data.js (نسل ۳: موتور چندمنبعی راستی‌آزمایی‌شده)
   - همه‌ی پارسرها با پاسخ واقعی هر API (شهریور ۱۴۰۵) تطبیق داده شده‌اند
   - بدون پراکسی: فقط اندپوینت‌های مستقیم و CORSباز
   - TGJU با ۵ آینه‌ی موازی (اولین پاسخ معتبر می‌برد)
   - بوت‌استرپ: اسنپ‌شات واقعی + کش مرورگر → اولین نقاشی هرگز خالی نیست
   - اعتبارسنجی: جهش نامعتبر (>۲۵٪) رد می‌شود و قیمت قبلی می‌ماند؛
     اگر همان جهش چند چرخه‌ی پیاپی تکرار شد، بازار واقعاً جابه‌جا شده و پذیرفته می‌شود
   - حریم خصوصی: کلید ناواسان فقط مستقیم ارسال می‌شود (هرگز از پراکسی عبور نمی‌کند)
   ============================================================ */
(function () {
  'use strict';
  window.GS = window.GS || {};

  var U = GS.utils, CFG = GS.config;
  var CH = CFG.CHAIN;

  /* ---------------- وضعیت داخلی ---------------- */
  var QUOTES = {};   // sym -> {p,chg,chgPct,high,low,src,srcFa,ts,live,stale,agree}
  var HIST = {};     // sym -> [{t,p}] سری نشست برای شیب و اسپارک‌لاین
  var SRC = {};      // sourceId -> {ok,ms,at,note}
  var RAW = {};      // providerId -> {d, ts}
  var NETLOG = [];
  var DIAG = [];
  var listeners = {};
  var SNAP_TS = 0;

  var LS_Q = 'garmasanj_quotes_v7';
  var LS_HIST = 'garmasanj_hist_v6';
  var LS_MAN = 'garmasanj_manual_v6';
  var LS_NAV = 'garmasanj_navasan_v6';
  var LS_BRS = 'garmasanj_brsapi_v1';
  var LS_MIRROR = 'garmasanj_tgju_mirror_v1';
  var FAST_TTL = 90000, SLOW_TTL = 25 * 60000;
  var REJECT = {};   // sym -> {p, n} شمارنده‌ی جهش‌های ردشده‌ی پیاپی (خودترمیمی نگهبان)
  var BOOT_CACHE = null; // کوت‌های نشست قبلی برای «از آخرین بازدیدت»
  var MARKET = null;     // بورس: {p,high,low,ts,day,src,flow} — شاخص از انتشارِ سرور، جریان فقط اگر منبعش در دسترس باشد

  CFG.SOURCES.forEach(function (s) { SRC[s.id] = { ok: null, ms: null, at: 0, note: 'هنوز تلاش نشده' }; });
  CFG.ASSETS.forEach(function (a) { QUOTES[a.sym] = { p: null, chg: null, chgPct: null, high: null, low: null, src: null, srcFa: '', ts: 0, live: false, stale: true, agree: 0 }; });
  // جریانِ پولِ بورس از IP خارجی در دسترس نیست (اندازه‌گیری‌شده) — از همان اول شفاف بگوییم
  if (SRC.tsetmc) SRC.tsetmc.note = 'TSETMC از IP خارجی پاسخ نمی‌دهد — فقط از مرورگرِ داخل ایران یا منبعِ کلیددار';

  function on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); }
  function emit(ev, data) { (listeners[ev] || []).forEach(function (fn) { try { fn(data); } catch (e) {} }); }
  function netlog(ok, note, ms) {
    NETLOG.push({ ok: !!ok, note: String(note).slice(0, 140), ms: ms || null, at: Date.now() });
    if (NETLOG.length > 80) NETLOG.shift();
  }
  function diag(src, ok, detail) { DIAG.push({ src: src, ok: !!ok, detail: String(detail).slice(0, 120) }); if (DIAG.length > 60) DIAG.shift(); }
  function markSrc(id, ok, note, ms) {
    if (!SRC[id]) return;
    SRC[id] = { ok: !!ok, ms: (ms == null ? SRC[id].ms : ms), at: Date.now(), note: note || '' };
  }
  function markIdle(id, note) {
    if (!SRC[id]) return;
    SRC[id] = { ok: null, ms: null, at: Date.now(), note: note || '' };
  }

  function asset(sym) {
    for (var i = 0; i < CFG.ASSETS.length; i++) if (CFG.ASSETS[i].sym === sym) return CFG.ASSETS[i];
    return null;
  }
  function quote(sym) { return QUOTES[sym] || null; }

  /* ============================================================
     لایه‌ی شبکه (مستقیم، بدون پراکسی)
     ============================================================ */
  function nowMs() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }

  function fetchJSON(url, opt) {
    opt = opt || {};
    var timeout = opt.timeout || 9000;
    if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch'));
    var ctl = null;
    try { ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null; } catch (e) { ctl = null; }
    var timer = null;
    if (ctl) timer = setTimeout(function () { try { ctl.abort(); } catch (e) {} }, timeout);
    var t0 = nowMs();
    var fopts = { cache: 'no-store', mode: 'cors' };
    if (ctl) fopts.signal = ctl.signal;
    return fetch(url, fopts).then(function (r) {
      if (timer) clearTimeout(timer);
      var ms = Math.round(nowMs() - t0);
      if (!r.ok) { var e = new Error('HTTP ' + r.status); e.ms = ms; throw e; }
      return r.json().then(function (j) {
        if (opt.validate) {
          var okv = false;
          try { okv = !!opt.validate(j); } catch (e) { okv = false; }
          if (!okv) { var e2 = new Error('invalid body'); e2.ms = ms; throw e2; }
        }
        return { j: j, ms: ms };
      });
    }).catch(function (e) { if (timer) clearTimeout(timer); throw e; });
  }

  /** اولین موفقیت از میان تلاش‌ها ( short-circuit روی اولین غیرنال) */
  function firstOk(fns, capMs) {
    capMs = capMs || 12000;
    return new Promise(function (resolve) {
      var done = false, pending = fns.length;
      if (!pending) { resolve(null); return; }
      var timer = setTimeout(function () { if (!done) { done = true; resolve(null); } }, capMs);
      fns.forEach(function (fn) {
        Promise.resolve().then(fn).then(function (v) {
          if (done) return;
          if (v != null) { done = true; clearTimeout(timer); resolve(v); }
          else if (--pending === 0) { done = true; clearTimeout(timer); resolve(null); }
        }).catch(function () {
          if (done) return;
          if (--pending === 0) { done = true; clearTimeout(timer); resolve(null); }
        });
      });
    });
  }

  /* ============================================================
     ارائه‌دهنده‌ها (ایران: مستقیم + مسابقه‌ی پراکسی — CORSگریز)
     ============================================================ */

  /** پراکسی‌های CORS بازِ مستند — فقط وقتی مستقیم جواب نداد */
  var IR_PROXY_BUILDERS = [
    function (u) { return 'https://cors.isomorphic-git.org/' + u; },
    function (u) { return 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u); }
  ];
  var IR_DELAY = 2500; // اگر مستقیم در این مدت نبُرد، پراکسی‌ها وارد مسابقه می‌شوند

  /**
   * واکشی مقاوم برای هاست‌های ایرانی: اول مستقیم، با تأخیر کوتاه
   * پراکسی‌ها هم مسابقه می‌دهند؛ اولین پاسخ «معتبر» می‌برد.
   * خروجی مثل fetchJSON +‎ via‎، یا null.
   */
  function fetchIranian(url, opt) {
    opt = opt || {};
    var validate = opt.validate, timeout = opt.timeout || 9000;
    if (opt.noProxy) { // داده‌ی حساس (مثل کلید API) هرگز از واسطه عبور نمی‌کند
      return fetchJSON(url, { timeout: timeout, validate: validate })
        .then(function (r) { r.via = 'direct'; return r; }, function () { return null; });
    }
    return new Promise(function (resolve) {
      var settled = false, pending = 1 + IR_PROXY_BUILDERS.length;
      var proxyStarted = false, timer = null;
      function done(v) {
        if (!settled) {
          settled = true;
          if (timer) clearTimeout(timer);
          resolve(v);
        }
      }
      function oneFail() { if (--pending <= 0) done(null); }
      function startProxies() {
        if (proxyStarted || settled) return;
        proxyStarted = true;
        if (timer) { clearTimeout(timer); timer = null; }
        IR_PROXY_BUILDERS.forEach(function (b) {
          var pu = b(url);
          fetchJSON(pu, { timeout: 12000, validate: validate }).then(function (r) {
            r.via = 'proxy'; r.proxyUrl = pu; done(r);
          }, oneFail);
        });
      }

      fetchJSON(url, { timeout: timeout, validate: validate }).then(function (r) {
        r.via = 'direct'; done(r);
      }, function () {
        oneFail();
        startProxies();
      });

      timer = setTimeout(startProxies, IR_DELAY);
    });
  }

  /* ----- TGJU: مسابقه‌ی ۵ آینه ----- */
  function tgjuValid(j) {
    return j && j.current && typeof j.current === 'object' && j.current.price_dollar_rl && typeof j.current.price_dollar_rl === 'object';
  }
  /** آینه‌ی برنده‌ی قبلی اول می‌رود؛ بقیه با فاصله‌ی کوتاه پشت سرش (کاهش ۵× ترافیک بی‌فایده) */
  function orderedMirrors() {
    var last = U.store.get(LS_MIRROR, null);
    var list = CFG.TGJU_MIRRORS.slice();
    if (last && list.indexOf(last) > 0) { list.splice(list.indexOf(last), 1); list.unshift(last); }
    return list;
  }
  var MIRROR_STAGGER = 350;
  function fetchTGJU() {
    /* فقط پاسخِ اولِ موفق «برنده» است. پیش‌تر هر آینه‌ای که (حتی دیرتر از برنده)
       جواب می‌داد، همان لحظه خودش را به‌عنوانِ «اولین انتخابِ دورِ بعد» ذخیره
       می‌کرد؛ یعنی یک آینه‌ی کند می‌توانست جای برنده را بگیرد و دورِ بعد
       ترافیک به مسیرِ کندتر برود. حالا یک‌بار و فقط برای برنده ذخیره می‌شود. */
    var winner = null;
    var jobs = orderedMirrors().map(function (host, idx) {
      return function () {
        var url = host.replace(/\/$/, '') + '/ajax.json';
        var delay = idx === 0 ? 0 : MIRROR_STAGGER * idx;
        return new Promise(function (res) { setTimeout(res, delay); }).then(function () {
          return fetchIranian(url, { timeout: 9000, validate: tgjuValid });
        }).then(function (r) {
          if (!r) {
            netlog(false, host.replace('https://', '') + ' → مستقیم+پراکسی بی‌پاسخ');
            return null;
          }
          if (r.via === 'proxy') netlog(true, host.replace('https://', '') + ' ⟂پراکسی', r.ms);
          if (!winner) { winner = host; U.store.set(LS_MIRROR, host); }
          return { current: r.j.current, via: host.replace('https://', '') + (r.via === 'proxy' ? ' ⟂' : ''), ms: r.ms, host: host };
        }).catch(function () { return null; });
      };
    });
    return firstOk(jobs, 18000).then(function (d) {
      if (d) {
        var n = Object.keys(d.current).length;
        var dUsd = U.num(d.current.price_dollar_rl && d.current.price_dollar_rl.p) / 10;
        markSrc('tgju', true, (isFinite(dUsd) && dUsd > 0 ? 'دلار ' + U.fmt(dUsd) + ' · ' : '') + U.fa(n) + ' کلید از ' + d.via, d.ms);
        netlog(true, d.via + '/ajax.json → ' + n + ' کلید', d.ms);
      } else {
        markSrc('tgju', false, 'هر ۵ آینه بی‌پاسخ (فیلتر/CORS؟)');
      }
      return d;
    });
  }

  /** ساعت تهرانِ TGJU («2026-09-16 19:59:59») به timestamp */
  function tehranTs(s) {
    try {
      var m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
      if (!m) return null;
      var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - 12600000; // ‎+3:30
      if (!isFinite(t) || t < Date.UTC(2024, 0, 1) || t > Date.now() + 3600000) return null;
      return t;
    } catch (e) { return null; }
  }

  /** نگاشت یک سطر TGJU به کوت — قانون dt و تبدیل ریال→تومان */
  function tgjuQuote(a, entry) {
    if (!entry || typeof entry !== 'object') return null;
    var p = U.num(entry.p);
    if (!(p > 0)) return null;
    var div = (a.rial === false) ? 1 : 10;
    var chg = U.num(entry.d), pct = U.num(entry.dp);
    if (entry.dt === 'low') { // d و dp قدرمطلق‌اند؛ جهت از dt می‌آید
      if (chg != null && chg > 0) chg = -chg;
      if (pct != null && pct > 0) pct = -pct;
    }
    return {
      p: p / div, chg: (chg == null ? null : chg / div), chgPct: pct,
      high: divH(entry.h), low: divH(entry.l),
      ts: tehranTs(entry.ts) || Date.now(), src: 'tgju', srcFa: 'TGJU'
    };
    function divH(v) { var n = U.num(v); return (n == null ? null : n / div); }
  }

  /**
   * شاخص کل از پاسخ مستقیم TGJU در مرورگر.
   * پیش‌تر ajax.json هر ۴۵ ثانیه دریافت می‌شد اما کلید `bourse` کاملاً نادیده
   * گرفته می‌شد؛ در نتیجه بورس فقط منتظر انتشار سرور می‌ماند. این پارسر با
   * timestamp اجباری و نگهبان مقیاس، همان مسیر مستقیم را برای تازه‌سازی آنی
   * فعال می‌کند. dp=0 در TGJU به معنی «تغییر نامعلوم» است، نه صفر واقعی.
   */
  function tgjuMarket(current) {
    var e = current && current.bourse;
    if (!e || typeof e !== 'object') return null;
    var p = U.num(e.p), ts = tehranTs(e.ts);
    if (!(p >= 1e5 && p <= 5e8) || !ts) return null;
    if (MARKET && MARKET.p > 0) {
      var ratio = p / MARKET.p;
      if (ratio < 1 / 6 || ratio > 6) return null;
    }
    var pct = U.num(e.dp);
    if (pct == null || !isFinite(pct) || Math.abs(pct) > 20 || Math.abs(pct) < 0.0001) pct = null;
    else if (e.dt === 'low' && pct > 0) pct = -pct;
    var sr = saneRange(p, U.num(e.h), U.num(e.l));
    return {
      p: Math.round(p), high: sr.high == null ? null : Math.round(sr.high),
      low: sr.low == null ? null : Math.round(sr.low), chgPct: pct,
      ts: ts, day: tehranDayStr(ts), src: 'TGJU'
    };
  }

  /* ----- نوبیتکس: دو GET موازی ----- */
  function nbOne(src) {
    return fetchIranian('https://api.nobitex.ir/market/stats?srcCurrency=' + src + '&dstCurrency=rls', {
      timeout: 9000,
      validate: function (j) { return j && j.stats && (j.stats[src + '-rls'] || j.stats[src + '-rlt']); }
    }).then(function (r) {
      var st = r.j.stats[src + '-rls'] || r.j.stats[src + '-rlt'];
      return { st: st, ms: r.ms };
    });
  }
  function fetchNobitex() {
    return Promise.all([nbOne('usdt').catch(function () { return null; }), nbOne('btc').catch(function () { return null; })])
      .then(function (rs) {
        var out = {};
        if (rs[0]) {
          var p = U.num(rs[0].st.latest) / 10;
          if (p >= 30000 && p <= 3000000) out.usdt = { p: Math.round(p), chgPct: U.num(rs[0].st.dayChange) };
        }
        if (rs[1]) {
          var b = U.num(rs[1].st.latest) / 10;
          if (b >= 1e8 && b <= 2e13) out.btc = { p: Math.round(b), chgPct: U.num(rs[1].st.dayChange) };
        }
        if (!out.usdt && !out.btc) { markSrc('nobitex', false, 'بی‌پاسخ/نامعتبر'); return null; }
        markSrc('nobitex', true, out.usdt ? ('تتر ' + U.fmt(out.usdt.p)) : 'BTC', (rs[0] || rs[1]).ms);
        return out;
      }).catch(function () { markSrc('nobitex', false, 'خطا'); return null; });
  }

  /* ----- والکس ----- */
  function fetchWallex() {
    return fetchIranian('https://api.wallex.ir/v1/markets', {
      timeout: 11000,
      validate: function (j) { return j && j.result && j.result.symbols && j.result.symbols.USDTTMN; }
    }).then(function (r) {
      var syms = r.j.result.symbols;
      var out = {};
      function one(key, lo, hi) {
        var s = syms[key];
        if (!s) return null;
        var st = s.stats || s;
        var p = U.num(st.lastPrice);
        if (!(p >= lo && p <= hi)) return null;
        return { p: Math.round(p), chgPct: U.num(st['24h_ch']) };
      }
      var u = one('USDTTMN', 30000, 3000000);
      var b = one('BTCTMN', 1e8, 2e13);
      if (u) out.usdt = u;
      if (b) out.btc = b;
      if (!u && !b) { markSrc('wallex', false, 'بازار TMN پیدا نشد', r.ms); return null; }
      markSrc('wallex', true, u ? ('تتر ' + U.fmt(u.p)) : 'BTC', r.ms);
      return out;
    }).catch(function (e) { markSrc('wallex', false, String((e && e.message) || 'بی‌پاسخ').slice(0, 40)); return null; });
  }

  /**
   * تطبیق واحد بیت‌پین: مقیاس پاسخ نامطمئن است (ریال/تومان) —
   * نزدیک‌ترین نامزد به لنگر (آخرین کوت معتبر) انتخاب می‌شود.
   */
  function fitRate(v, anchor, lo, hi) {
    if (!(v > 0)) return null;
    var c = [v, v / 10, v * 10], i;
    if (anchor > 0) {
      for (i = 0; i < 3; i++) if (Math.abs(c[i] - anchor) / anchor <= 0.12) return c[i];
      return null;
    }
    for (i = 0; i < 3; i++) if (c[i] >= lo && c[i] <= hi) return c[i];
    return null;
  }

  /* ----- بیت‌پین (فقط وقتی نوبیتکس+والکس جواب ندادند — پاسخ سنگین) ----- */
  function fetchBitpin() {
    return fetchIranian('https://api.bitpin.ir/v1/mkt/markets/', {
      timeout: 13000,
      validate: function (j) { return j && Array.isArray(j.results) && j.results.length > 10; }
    }).then(function (r) {
      var out = {};
      r.j.results.forEach(function (o) {
        if (!o || typeof o !== 'object') return;
        var code = String(o.code || '');
        var raw = U.num(o.price);
        if (!(raw > 0)) return;
        var ch = U.num(o.price_info && o.price_info.change);
        if (code === 'USDT_IRT') {
          var fu = fitRate(raw, QUOTES.USDT.p, 8e4, 2e6);
          if (fu) out.usdt = { p: Math.round(fu), chgPct: ch };
        }
        if (code === 'BTC_IRT') {
          var fb = fitRate(raw, QUOTES.BTC_TM.p, 5e8, 5e11);
          if (fb) out.btc = { p: Math.round(fb), chgPct: ch };
        }
      });
      if (!out.usdt && !out.btc) { markSrc('bitpin', false, 'بازار IRT پیدا نشد', r.ms); return null; }
      markSrc('bitpin', true, out.usdt ? ('تتر ' + U.fmt(out.usdt.p)) : 'BTC', r.ms);
      return out;
    }).catch(function (e) { markSrc('bitpin', false, String((e && e.message) || 'بی‌پاسخ').slice(0, 40)); return null; });
  }

  /* ----- گروه جهانی BTC/PAXG ----- */
  function fetchCG() {
    return fetchJSON('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,pax-gold,tether&vs_currencies=usd&include_24hr_change=true', {
      timeout: 10000,
      validate: function (j) { return j && j.bitcoin && U.num(j.bitcoin.usd) > 1000; }
    }).then(function (r) {
      markSrc('coingecko', true, 'BTC $' + U.fmt(U.num(r.j.bitcoin.usd)), r.ms);
      return {
        btc: { p: U.num(r.j.bitcoin.usd), chgPct: U.num(r.j.bitcoin.usd_24h_change) },
        paxg: (r.j['pax-gold'] && U.num(r.j['pax-gold'].usd) > 100) ? { p: U.num(r.j['pax-gold'].usd), chgPct: U.num(r.j['pax-gold'].usd_24h_change) } : null
      };
    }).catch(function () { markSrc('coingecko', false, 'بی‌پاسخ (محدودیت نرخ؟)'); return null; });
  }
  function fetchKraken() {
    return fetchJSON('https://api.kraken.com/0/public/Ticker?pair=XBTUSD,PAXGUSD', {
      timeout: 10000,
      validate: function (j) { return j && j.result && (j.result.XXBTZUSD || j.result.XBTUSD); }
    }).then(function (r) {
      function one(key) {
        var t = r.j.result[key];
        if (!t) return null;
        var last = U.num(t.c && t.c[0]), open = U.num(t.o);
        if (!(last > 0)) return null;
        return { p: last, chgPct: (open > 0 ? (last / open - 1) * 100 : null) };
      }
      var btc = one('XXBTZUSD') || one('XBTUSD');
      var paxg = one('PAXGUSD');
      if (!btc && !paxg) { markSrc('kraken', false, 'ساختار نامعتبر', r.ms); return null; }
      markSrc('kraken', true, btc ? ('BTC $' + U.fmt(btc.p)) : 'PAXG', r.ms);
      return { btc: btc, paxg: paxg };
    }).catch(function () { markSrc('kraken', false, 'بی‌پاسخ'); return null; });
  }
  function fetchBinance() {
    return fetchJSON('https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT', {
      timeout: 10000,
      validate: function (j) { return j && U.num(j.lastPrice) > 1000; }
    }).then(function (r) {
      markSrc('binance', true, 'BTC $' + U.fmt(U.num(r.j.lastPrice)), r.ms);
      return { btc: { p: U.num(r.j.lastPrice), chgPct: U.num(r.j.priceChangePercent) } };
    }).catch(function () { markSrc('binance', false, 'بی‌پاسخ'); return null; });
  }
  function fetchCoinbase() {
    return fetchJSON('https://api.coinbase.com/v2/prices/BTC-USD/spot', {
      timeout: 10000,
      validate: function (j) { return j && j.data && U.num(j.data.amount) > 1000; }
    }).then(function (r) {
      markSrc('coinbase', true, 'BTC $' + U.fmt(U.num(r.j.data.amount)), r.ms);
      return { btc: { p: U.num(r.j.data.amount), chgPct: null } };
    }).catch(function () { markSrc('coinbase', false, 'بی‌پاسخ'); return null; });
  }

  /* ----- مرجع برابری‌های جهانی ----- */
  function fetchFrankfurter() {
    return fetchJSON('https://api.frankfurter.dev/v1/latest?from=USD', {
      timeout: 9000,
      validate: function (j) { return j && j.rates && U.num(j.rates.EUR) > 0.5 && U.num(j.rates.EUR) < 2; }
    }).then(function (r) {
      markSrc('frankfurter', true, 'EUR/USD ' + (1 / U.num(r.j.rates.EUR)).toFixed(4), r.ms);
      return { rates: r.j.rates, date: r.j.date };
    }).catch(function () { markSrc('frankfurter', false, 'بی‌پاسخ'); return null; });
  }
  function fetchErapi() {
    return fetchJSON('https://open.er-api.com/v6/latest/USD', {
      timeout: 9000,
      validate: function (j) { return j && j.rates && U.num(j.rates.EUR) > 0.5 && U.num(j.rates.EUR) < 2; }
    }).then(function (r) {
      markSrc('erapi', true, 'EUR/USD ' + (1 / U.num(r.j.rates.EUR)).toFixed(4), r.ms);
      return { rates: r.j.rates };
    }).catch(function () { markSrc('erapi', false, 'بی‌پاسخ'); return null; });
  }

  /* ----- ناواسان (کلید رایگان کاربر) ----- */
  function getNavasanKey() { try { return U.store.get(LS_NAV, null) || null; } catch (e) { return null; } }
  function setNavasanKey(k) { U.store.set(LS_NAV, k); }
  function clearNavasanKey() { U.store.del(LS_NAV); delete RAW.navasan; try { recompute(); } catch (e) {} }

  function fitUnit(v, anchor, lo, hi) {
    if (!(v > 0)) return null;
    var c = [v, v / 10, v * 10];
    var i;
    if (anchor > 0) {
      for (i = 0; i < 3; i++) if (Math.abs(c[i] - anchor) / anchor <= 0.15) return c[i];
      return null;
    }
    for (i = 0; i < 3; i++) if (c[i] >= lo && c[i] <= hi) return c[i];
    return null;
  }

  function fetchNavasan() {
    var key = getNavasanKey();
    if (!key) { markIdle('navasan', 'نیاز به کلید رایگان — از «تنظیمات» اضافه کن'); return Promise.resolve(null); }
    // حریم خصوصی: کلید کاربر فقط مستقیم به ناواسان می‌رود — هرگز از پراکسی عمومی عبور نمی‌کند
    return fetchIranian('https://api.navasan.tech/latest/?api_key=' + encodeURIComponent(key), {
      timeout: 11000, noProxy: true,
      validate: function (j) { return j && (j.usd_sell || j.usd || j.dollar); }
    }).then(function (r) {
      if (!r) { markSrc('navasan', false, 'بی‌پاسخ یا کلید نامعتبر'); return null; }
      var j = r.j;
      function pick(keys) {
        for (var i = 0; i < keys.length; i++) {
          var o = j[keys[i]];
          if (o && U.num(o.value != null ? o.value : o.price) != null) {
            var v = U.num(o.value != null ? o.value : o.price);
            var ch = U.num(o.change) || 0;
            return { p: v, chgPct: (v > 0 ? ch / v * 100 : 0) };
          }
        }
        return null;
      }
      var out = {
        usd: pick(['usd_sell', 'usd', 'dollar', 'usd_buy']),
        eur: pick(['eur', 'euro']),
        g18: pick(['geram18', 'geram_18', 'gold18']),
        emami: pick(['sekke', 'sekee', 'emami']),
        ounce: pick(['ounce', 'ons', 'xau'])
      };
      if (out.ounce && !(out.ounce.p > 200 && out.ounce.p < 20000)) out.ounce = null;
      if (!out.usd && !out.g18 && !out.emami) { markSrc('navasan', false, 'داده‌ی معتبر نداشت', r.ms); return null; }
      markSrc('navasan', true, 'مسیر کلیددار فعال', r.ms);
      return out;
    }).catch(function () { markSrc('navasan', false, 'بی‌پاسخ یا کلید نامعتبر'); return null; });
  }

  /* ----- تاریخچه‌ی ۲۴ساعته BTC برای اسپارک‌لاین ----- */
  function fetchBtcHist() {
    return fetchJSON('https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=usd&days=1',
      { timeout: 11000 }).then(function (r) {
        if (!r.j || !Array.isArray(r.j.prices) || r.j.prices.length < 4) return null;
        return r.j.prices.map(function (pt) { return { t: pt[0], p: U.num(pt[1]) }; }).filter(function (x) { return x.p; });
      }).catch(function () { return null; });
  }

  /* ============================================================
     ثبت کوت + تاریخچه + اجماع
     ============================================================ */
  function histPush(sym, price) {
    if (!(price > 0)) return;
    var h = HIST[sym] || (HIST[sym] = []);
    var last = h[h.length - 1];
    if (last && Math.abs(last.p - price) / price < 0.0002 && Date.now() - last.t < 60000) { last.t = Date.now(); return; }
    h.push({ t: Date.now(), p: price });
    if (h.length > 200) HIST[sym] = h.slice(-200);
  }
  function histSave() {
    var slim = {};
    Object.keys(HIST).forEach(function (k) { slim[k] = (HIST[k] || []).slice(-80); });
    U.store.set(LS_HIST, slim);
  }
  function histLoad() {
    var h = U.store.get(LS_HIST, null);
    if (h && typeof h === 'object') {
      Object.keys(h).forEach(function (k) {
        if (Array.isArray(h[k])) HIST[k] = h[k].filter(function (x) { return x && x.t && x.p; }).slice(-200);
      });
    }
  }

  /** اجماع خوشه‌ای: پرجمعیت‌ترین خوشه‌ی ±tol، نماینده = پر‌وزن‌ترین */
  function consensus(cands, tol) {
    tol = tol || 0.02;
    var v = (cands || []).filter(function (c) { return c && c.p != null && c.p > 0 && isFinite(c.p); });
    if (!v.length) return null;
    var best = null, bestScore = -1;
    v.forEach(function (c) {
      var cl = v.filter(function (o) { return Math.abs(o.p - c.p) / c.p <= tol; });
      var score = cl.length * 10 + cl.reduce(function (s, o) { return s + (o.w || 0); }, 0);
      if (score > bestScore) { bestScore = score; best = cl; }
    });
    var rep = best[0], maxW = -1;
    best.forEach(function (c) { if ((c.w || 0) > maxW) { maxW = c.w || 0; rep = c; } });
    return { p: rep.p, chgPct: rep.chgPct, src: rep.src, agree: best.length, srcs: best.map(function (o) { return o.src; }).join(' + ') };
  }

  /**
   * بهداشتِ دامنه‌ی روز: سقف و کف فقط وقتی پذیرفته می‌شوند که قیمت را در بر
   * بگیرند، وارونه نباشند و دامنه‌ای غیرممکن نسازند.
   * چرا؟ سقف/کفِ یک منبع (یا اسنپ‌شاتِ چند روز پیش) نباید روی قیمتِ امروزِ
   * منبعی دیگر بنشیند و عددی مثل «قیمت زیر کف امروز» تولید کند.
   */
  var RANGE_MAX_SPAN = 0.35; // دامنه‌ی روزِ بیش از ۳۵٪ قیمت، غیرواقعی است
  function saneRange(p, high, low) {
    var h = (high != null && isFinite(high) && high > 0) ? high : null;
    var l = (low != null && isFinite(low) && low > 0) ? low : null;
    if (h == null || l == null) return { high: null, low: null };
    if (h < l) return { high: null, low: null };
    if (p < l || p > h) return { high: null, low: null };
    if ((h - l) / p > RANGE_MAX_SPAN) return { high: null, low: null };
    return { high: h, low: l };
  }

  /**
   * ثبت کوت با اعتبارسنجی جهش: اگر قیمت زنده‌ی جدید بیش از ۲۵٪ با
   * آخرین قیمت زنده فاصله داشت، رد می‌شود و قبلی می‌ماند.
   */
  function setQ(sym, q) {
    var cur = QUOTES[sym];
    if (!cur || !q || !(q.p > 0) || !isFinite(q.p)) return false;
    var J = CFG.JUMP || { maxPct: 0.25, confirmCycles: 3, confirmBand: 0.05 };
    if (cur.live && cur.p > 0 && q.live !== false && !cur.est && q.src !== 'manual') {
      var jump = Math.abs(q.p - cur.p) / cur.p;
      if (jump > J.maxPct) {
        // خودترمیمی: اگر همین قیمت «دور» چند چرخه‌ی پیاپی تکرار شود، بازار واقعاً جابه‌جا شده است
        var r = REJECT[sym];
        if (r && Math.abs(q.p - r.p) / r.p <= J.confirmBand) r.n++;
        else r = REJECT[sym] = { p: q.p, n: 1 };
        if (r.n < J.confirmCycles) {
          diag(asset(sym) ? asset(sym).fa : sym, false, 'جهش ' + Math.round(jump * 100) + '٪ از ' + (q.srcFa || q.src) + ' رد شد (' + U.fa(r.n) + '/' + U.fa(J.confirmCycles) + ')');
          return false;
        }
        diag(asset(sym) ? asset(sym).fa : sym, true, 'جهش ' + Math.round(jump * 100) + '٪ پس از ' + U.fa(r.n) + ' تأیید پیاپی پذیرفته شد');
        emit('toast', { kind: 'warn', title: 'جهش تأییدشده', msg: (asset(sym) ? asset(sym).fa : sym) + ' ' + Math.round(jump * 100) + '٪ جابه‌جا شد و پس از چند چرخه تأیید، پذیرفته شد.' });
      }
    }
    delete REJECT[sym];
    var dir = (cur.p != null) ? Math.sign(q.p - cur.p) : 1;
    var changed = (cur.p !== q.p);
    // به‌روزرسانی از همان منبع می‌تواند فیلدهای ناقص را از کوت قبلی قرض بگیرد؛
    // کوتِ تازه از منبعی دیگر باید خودبسنده باشد (تغییرِ دیروز به قیمتِ امروز نسبت داده نشود)
    var sameSrc = !!(cur.src && q.src && cur.src === q.src);
    var rng = saneRange(q.p, q.high, q.low);
    QUOTES[sym] = {
      p: q.p,
      chg: (q.chg != null && isFinite(q.chg)) ? q.chg : (sameSrc ? cur.chg : null),
      chgPct: (q.chgPct != null && isFinite(q.chgPct) && Math.abs(q.chgPct) <= 25) ? q.chgPct : (sameSrc ? cur.chgPct : null),
      high: rng.high, low: rng.low,
      src: q.src || cur.src, srcFa: q.srcFa || cur.srcFa,
      ts: q.ts || Date.now(),
      live: q.live !== false, stale: !!q.stale,
      est: !!q.est,
      agree: q.agree || 1
    };
    if (q.chg == null && QUOTES[sym].chgPct != null) {
      QUOTES[sym].chg = Math.round(QUOTES[sym].p * QUOTES[sym].chgPct / 100);
    }
    histPush(sym, q.p);
    if (changed) emit('price', { sym: sym, dir: dir });
    return true;
  }

  /**
   * ثبت مشتق/فرمول با وراثت سرزندگی: اگر ورودی‌ها زنده نیستند،
   * مقدار واقعی موجود (اسنپ‌شات/کش/قدیمی) هرگز بازنویسی نمی‌شود و
   * فقط خانه‌ی خالی با برچسب «تخمین» پر می‌شود. (رفع فساد بوت)
   */
  function setDerived(sym, q, inputsLive, exact) {
    if (!q || !(q.p > 0)) return false;
    if (inputsLive) { q.live = true; q.est = !exact; }
    else {
      var cur = QUOTES[sym];
      if (cur && cur.p > 0) return false;
      q.live = false; q.est = true; q.stale = true;
    }
    return setQ(sym, q);
  }

  /** شیب نشست: درصد تغییر بر ساعت (رگرسیون لگاریتمی) */
  function slope(sym) {
    var h = HIST[sym] || [];
    if (h.length < 4) return 0;
    var pts = h.slice(-24).filter(function (pt) { return pt && pt.p > 0; }), n = pts.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
    if (n < 4) return 0;
    var t0 = pts[0].t;
    pts.forEach(function (pt) {
      var x = (pt.t - t0) / 3600000, y = Math.log(pt.p);
      sx += x; sy += y; sxx += x * x; sxy += x * y;
    });
    var den = n * sxx - sx * sx;
    if (!den) return 0;
    var res = (n * sxy - sx * sy) / den * 100;
    return isFinite(res) ? U.clamp(res, -10, 10) : 0;
  }

  /* ============================================================
     انبار نتایج + بازمحاسبه‌ی تدریجی
     ============================================================ */
  function raw(id, ttl) {
    var r = RAW[id];
    if (!r) return null;
    if (Date.now() - r.ts > (ttl || FAST_TTL)) return null;
    return r.d;
  }
  function ingest(id, d) {
    if (d == null) return false;
    RAW[id] = { d: d, ts: Date.now() };
    try { recompute(); } catch (e) { diag('بازمحاسبه', false, String((e && e.message) || e).slice(0, 80)); }
    return true;
  }

  function manualUsd() {
    var m = U.store.get(LS_MAN, null);
    if (m && m.v > 0 && (Date.now() - m.ts < 24 * 3600000)) return m.v;
    return null;
  }
  function setManualUsd(v) {
    v = Math.round(v);
    if (!(v > 0)) return false;
    U.store.set(LS_MAN, { v: v, ts: Date.now() });
    try { recompute(); } catch (e) {}
    cacheSave();
    return true;
  }
  function clearManualUsd() {
    U.store.del(LS_MAN);
    if (QUOTES.USD && QUOTES.USD.src === 'manual') { QUOTES.USD.live = false; QUOTES.USD.stale = true; }
    try { recompute(); } catch (e) {}
  }

  function clearCache() {
    U.store.del(LS_Q);
    U.store.del(LS_HIST);
  }

  function cacheSave() {
    var q = {};
    Object.keys(QUOTES).forEach(function (s) {
      var x = QUOTES[s];
      if (x && x.p > 0 && x.live) q[s] = { p: x.p, chg: x.chg, chgPct: x.chgPct, high: x.high, low: x.low, src: x.src, srcFa: x.srcFa, ts: x.ts };
    });
    if (!Object.keys(q).length) return;
    U.store.set(LS_Q, { ts: Date.now(), q: q });
  }

  function cacheLoad() {
    var c = U.store.get(LS_Q, null);
    if (!c || !c.q) return 0;
    BOOT_CACHE = { ts: c.ts || 0, q: {} };
    Object.keys(c.q).forEach(function (s) {
      if (!QUOTES[s]) return;
      var x = c.q[s];
      if (x && x.p > 0) {
        BOOT_CACHE.q[s] = x.p;
        QUOTES[s] = {
          p: x.p, chg: x.chg != null ? x.chg : null, chgPct: x.chgPct != null ? x.chgPct : null,
          high: x.high != null ? x.high : null, low: x.low != null ? x.low : null,
          src: x.src || 'cache', srcFa: (x.srcFa || 'کش') + ' (کش)',
          ts: x.ts || c.ts || 0, live: false, stale: true, agree: 1, fromCache: true
        };
      }
    });
    return c.ts || 0;
  }

  /**
   * «از آخرین بازدیدت»: تفاوت قیمت‌های کلیدی با نشست قبلی (فقط اگر کش
   * دست‌کم ۳۰ دقیقه قدیمی باشد تا نویز نشود). یک‌بار پس از اولین چرخه‌ی زنده.
   */
  var sinceDone = false;
  function sinceLastVisit() {
    if (sinceDone || !BOOT_CACHE || !BOOT_CACHE.ts) return null;
    if (Date.now() - BOOT_CACHE.ts < 30 * 60000) { sinceDone = true; return null; }
    var rows = [];
    ['USD', 'G18', 'EMAMI', 'USDT', 'BTC_USD'].forEach(function (s) {
      var prev = BOOT_CACHE.q[s], q = QUOTES[s];
      if (!(prev > 0) || !q || !q.live || !(q.p > 0)) return;
      rows.push({ sym: s, fa: (asset(s) || {}).short || s, prev: prev, now: q.p, pct: (q.p / prev - 1) * 100 });
    });
    if (rows.length < 2) return null;
    sinceDone = true;
    var out = { since: BOOT_CACHE.ts, rows: rows };
    emit('since', out);
    return out;
  }

  /** بوت‌استرپ از اسنپ‌شات واقعی همراه نسخه */
  function snapshotLoad() {
    return fetchJSON('assets/data/snapshot.json', { timeout: 6000 }).then(function (r) {
      var j = r.j;
      if (!j || !j.quotes) return 0;
      SNAP_TS = Date.parse(j.generated_at) || 0;
      var n = 0;
      Object.keys(j.quotes).forEach(function (s) {
        if (!QUOTES[s]) return;
        var x = j.quotes[s];
        var cur = QUOTES[s];
        var olderCache = !!(cur && cur.fromCache && SNAP_TS > (cur.ts || 0) + 60000);
        if (x && x.p > 0 && (cur.p == null || olderCache)) {
          var sr = saneRange(x.p, x.high, x.low);
          QUOTES[s] = {
            p: x.p, chg: x.chg != null ? x.chg : null, chgPct: x.chgPct != null ? x.chgPct : null,
            high: sr.high, low: sr.low,
            src: 'snapshot', srcFa: x.derived ? 'اسنپ‌شات (مشتق)' : 'اسنپ‌شات انتشار',
            ts: SNAP_TS, live: false, stale: true, agree: 1
          };
          n++;
        }
      });
      if (j.market) setMarket(j.market, 'snapshot');
      markSrc('snapshot', true, U.fa(n) + ' کوت اولیه (' + (j.generated_fa || '') + ')', r.ms);
      try { recompute(true); } catch (e) {}
      emit('quotes', { boot: true });
      return SNAP_TS;
    }).catch(function () {
      markSrc('snapshot', false, 'فایل اسنپ‌شات خوانده نشد');
      return 0;
    });
  }

  /* ============================================================
     بورس تهران — شاخص + جریانِ پول (نسل ۷)
     شاخص از انتشارِ سرور می‌آید (TGJU؛ تنها مسیرِ در دسترس از IP خارجی).
     جریانِ پول عمداً اینجا ساخته نمی‌شود: TSETMC از بیرون ایران پاسخ نمی‌دهد
     و تخمین زدنِ آن از روی شاخص، عددسازی است. وقتی منبعی پیدا شد
     (مرورگرِ کاربرِ داخل ایران یا منبعِ کلیددار)، همین شیء پر می‌شود.
     ============================================================ */
  /**
   * شکل‌دهی و نگهبانیِ «مکملِ بورس‌تریدر».
   * چرا نگهبان؟ این داده از یک صفحه‌ی HTML استخراج می‌شود؛ اگر ساختارِ صفحه عوض
   * شود یا عددی با مقیاسِ غلط بیاید، همان بخش دور ریخته می‌شود (سکوت، نه عددِ غلط).
   */
  function btShape(x) {
    if (!x || typeof x !== 'object') return null;
    function idx(v, lo, hi) {
      if (!v || !(+v.p > 0) || +v.p < lo || +v.p > hi) return null;
      return { p: +v.p, chgPct: (v.chgPct != null && isFinite(+v.chgPct) && Math.abs(+v.chgPct) <= 20) ? +v.chgPct : null };
    }
    function money(v) {
      if (!v || !isFinite(+v.netToman)) return null;
      if (Math.abs(+v.netToman) > 1e17) return null;
      var val = (v.valueToman != null && isFinite(+v.valueToman) && +v.valueToman > 0) ? +v.valueToman : null;
      // نگهبانِ نسبت: خالص نمی‌تواند از کلِ ارزش بیشتر باشد (مثلِ ناشر)
      if (val != null && Math.abs(+v.netToman) > val * 1.05) return null;
      return { netToman: +v.netToman, valueToman: val };
    }
    var sourceTs = +x.ts || 0;
    var out = {
      ts: sourceTs || Date.now(),
      sessionDay: sourceTs > 0 ? tehranDayStr(sourceTs) : null,
      src: x.src || 'BourseTrader', fresh: x.fresh !== false
    };
    out.index = idx(x.index, 1e5, 5e8);
    out.equal = idx(x.equal, 1e3, 5e8);
    out.fara = idx(x.fara, 1e2, 5e8);
    out.cap = (+x.cap > 1e13 && +x.cap < 1e20) ? +x.cap : null;
    out.funds = x.funds ? {
      equity: money(x.funds.equity), fixed: money(x.funds.fixed),
      commodity: money(x.funds.commodity), option: money(x.funds.option)
    } : null;
    var b = x.breadth;
    if (b && +b.pos >= 0 && +b.neg >= 0 && (+b.pos + +b.neg) > 0) {
      var p = +b.pos, nq = +b.neg;
      out.breadth = {
        pos: p, neg: nq,
        total: (+b.total >= p + nq) ? +b.total : p + nq,
        posPct: (b.posPct != null && isFinite(+b.posPct) && +b.posPct >= 0 && +b.posPct <= 100) ? +b.posPct : (p / (p + nq)) * 100,
        queueBuy: (b.queueBuy != null && isFinite(+b.queueBuy)) ? +b.queueBuy : null,
        queueSell: (b.queueSell != null && isFinite(+b.queueSell)) ? +b.queueSell : null
      };
    } else out.breadth = null;
    var tr = x.trade;
    out.trade = (tr && ((+tr.valueToman > 0) || (+tr.volume > 0))) ? {
      valueToman: (+tr.valueToman > 0 && +tr.valueToman < 1e17) ? +tr.valueToman : null,
      volume: (+tr.volume > 0 && +tr.volume < 1e14) ? +tr.volume : null
    } : null;
    /* منحنیِ درون‌جلسه‌ایِ جریانِ پول (واحد: میلیارد تومان — از نمودارِ خودِ منبع).
       نگهبان: فقط اعدادِ متناهی، بین ۵ تا ۲۰۰ نقطه، و هیچ نقطه‌ای بزرگ‌تر از
       ۵۰۰۰ همت؛ وگرنه کلِ منحنی کنار گذاشته می‌شود. */
    var fc = x.flowCurve;
    out.flowCurve = null;
    if (fc && Array.isArray(fc.v) && fc.v.length >= 5 && fc.v.length <= 200) {
      var cv = [], fcOk = true;
      for (var fi = 0; fi < fc.v.length; fi++) {
        var fv = +fc.v[fi];
        if (!isFinite(fv) || Math.abs(fv) > 5e6) { fcOk = false; break; }
        cv.push(Math.round(fv));
      }
      if (fcOk && cv.length >= 5) {
        var flo = Math.min.apply(null, cv), fhi = Math.max.apply(null, cv);
        out.flowCurve = {
          v: cv, n: cv.length, raw: (+fc.raw || cv.length),
          unit: fc.unit || 'milliard_toman',
          first: cv[0], last: cv[cv.length - 1], min: flo, max: fhi,
          src: fc.src || 'BourseTrader'
        };
      }
    }
    /* منحنیِ تعدادِ صف‌ها (خرید/فروش) در طولِ جلسه */
    var qc = x.queueCurve;
    out.queueCurve = null;
    if (qc && Array.isArray(qc.buy) && Array.isArray(qc.sell) && qc.buy.length >= 5 && qc.sell.length >= 5) {
      var cb = [], cs = [], qOk = true;
      var qn = Math.min(qc.buy.length, qc.sell.length, 200);
      for (var qi = 0; qi < qn; qi++) {
        var qbv = +qc.buy[qi], qsv = +qc.sell[qi];
        if (!isFinite(qbv) || !isFinite(qsv) || qbv < 0 || qsv < 0 || qbv > 3000 || qsv > 3000) { qOk = false; break; }
        cb.push(Math.round(qbv)); cs.push(Math.round(qsv));
      }
      if (qOk && cb.length >= 5) out.queueCurve = { buy: cb, sell: cs, n: cb.length };
    }

    var pc = x.perCapita;
    out.perCapita = (pc && ((+pc.buy > 0) || (+pc.sell > 0))) ? {
      buy: (+pc.buy > 0 && +pc.buy < 1e8) ? +pc.buy : null,
      sell: (+pc.sell > 0 && +pc.sell < 1e8) ? +pc.sell : null
    } : null;
    /* پولِ پشتِ صف‌ها: ارزشِ صفِ خرید/فروش (تومان)
       نگهبان: ارزش نمی‌تواند منفی باشد یا از کلِ ارزشِ بازار بزرگ‌تر؛
       «سهمِ صفِ خرید» باید بین صفر و یک باشد (وگرنه یعنی پارس درست نبوده). */
    var q = x.queue;
    if (q) {
      var qb = (+q.buyToman >= 0 && +q.buyToman < 1e16) ? +q.buyToman : null;
      var qs = (+q.sellToman >= 0 && +q.sellToman < 1e16) ? +q.sellToman : null;
      var share = (q.buyShare != null && isFinite(+q.buyShare) && +q.buyShare >= 0 && +q.buyShare <= 1) ? +q.buyShare : null;
      if (share == null && qb != null && qs != null && (qb + qs) > 0) share = qb / (qb + qs);
      if (qb != null || qs != null) {
        out.queue = {
          buyToman: qb, sellToman: qs,
          netToman: (qb != null && qs != null) ? Math.round(qb - qs) : null,
          buyShare: share
        };
      } else out.queue = null;
    } else out.queue = null;
    // اگر هیچ بخشِ معتبری نماند، کلِ مکمل را نگه نمی‌داریم
    var any = out.index || out.equal || out.fara || out.cap || out.trade || out.breadth || out.perCapita || out.queue ||
      out.flowCurve || out.queueCurve ||
      (out.funds && (out.funds.equity || out.funds.fixed || out.funds.commodity || out.funds.option));
    return any ? out : null;
  }

  /**
   * سریِ درون‌جلسه‌ایِ جریانِ پول — اعتبارسنجیِ سمتِ کلاینت.
   * نگهبان‌ها: فقط نقطه‌های عددی، فقط رو‌به‌جلو در زمان، فقط همان جلسه،
   * حداکثر ۲۴ نقطه. نتیجه: یا یک سریِ سالم یا هیچ.
   */
  function flowSeriesShape(arr, dayMs) {
    if (!Array.isArray(arr)) return null;
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var p = arr[i];
      if (!Array.isArray(p) || p.length < 2) continue;
      var t = +p[0], v = +p[1];
      if (!(t > 0) || !isFinite(v)) continue;
      if (Math.abs(v) > 1e17) continue;               // مقیاسِ غیرمعقول
      if (dayMs && tehranDayStr(t) !== tehranDayStr(dayMs)) continue;  // جلسه‌ی دیگر
      if (out.length && t <= out[out.length - 1][0]) continue;         // فقط رو‌به‌جلو
      out.push([t, Math.round(v)]);
    }
    while (out.length > 24) out.shift();
    return out.length >= 2 ? out : null;
  }

  /** کلیدِ روزِ تهران (برای اینکه بفهمیم یک نقطه به کدام جلسه تعلق دارد) */
  function tehranDayStr(ms) {
    return new Date(+ms + 3.5 * 3600e3).toISOString().slice(0, 10);
  }

  /**
   * «روندِ پولِ امروز» از روی سریِ درون‌جلسه‌ای.
   * سه چیز ازش می‌خوانیم: جهتِ خالص (ورود/خروج)، شتاب (شیب بر حسب همت/ساعت)
   * و اینکه آیا جریان در حالِ بازگشت بوده (برگشت = خالص و شیب خلافِ هم).
   */
  function flowTrend(series) {
    if (!series || series.length < 2) return null;
    var a = series[0], b = series[series.length - 1];
    var spanMin = (b[0] - a[0]) / 60000;
    if (!(spanMin > 0)) return null;
    var d = b[1] - a[1];
    return {
      points: series.length,
      spanMin: Math.round(spanMin),
      from: a[1], to: b[1], delta: d,
      perHour: Math.round(d / (spanMin / 60)),
      // شتاب‌دار یعنی جهتِ حرکت، جهتِ خالص را تقویت می‌کند
      accelerating: (b[1] < 0 && d < 0) || (b[1] > 0 && d > 0),
      // برگشت یعنی بازار در طولِ جلسه خلافِ جهتِ اولیه رفته
      reversing: (a[1] > 0 && b[1] < 0) || (a[1] < 0 && b[1] > 0)
    };
  }

  /**
   * فقط شاخص را با برداشت مستقیم تازه می‌کند و مکمل‌های ارزشمند سرور
   * (پهنا، صندوق‌ها، جریان پول و منحنی‌ها) را دست‌نخورده نگه می‌دارد.
   * برداشت قدیمی‌تر هرگز روی جلسه‌ی تازه‌تر نمی‌نشیند.
   */
  function setMarketIndex(ix, origin) {
    if (!ix || !(+ix.p > 0) || !(+ix.ts > 0)) return false;
    if (!MARKET) return setMarket({ index: ix, asOf: ix.ts, src: ix.src }, origin || 'direct');
    var inDay = ix.day || tehranDayStr(ix.ts);
    var curDay = MARKET.day || tehranDayStr(MARKET.ts || 0);
    if (curDay && inDay < curDay) return false;
    // فقط یک دقیقه تلورانسِ اختلاف ساعت؛ برداشت مستقیمِ قدیمی‌تر نباید صرفاً
    // چون «همان روز» است، عدد تازه‌تر بورس‌تریدر را عقب ببرد.
    if (curDay === inDay && MARKET.ts && +ix.ts < MARKET.ts - 60000) return false;
    MARKET.p = +ix.p;
    var hl = saneRange(MARKET.p, +ix.high, +ix.low);
    MARKET.high = hl.high;
    MARKET.low = hl.low;
    MARKET.ts = +ix.ts;
    MARKET.day = inDay;
    MARKET.src = ix.src || 'TGJU';
    MARKET.origin = origin || 'direct';
    markSrc('tse', true, 'شاخص کل ' + U.fmt(Math.round(MARKET.p)) + ' مستقیم از ' + MARKET.src + ' (جلسه ' + U.dateFa(MARKET.ts) + ')');
    return true;
  }

  function setMarket(m, origin) {
    if (!m || !m.index || !(m.index.p > 0)) return false;
    var ix = m.index;
    var hl = saneRange(+ix.p, +ix.high, +ix.low);
    var prev = MARKET;
    MARKET = {
      p: +ix.p,
      high: hl.high,
      low: hl.low,
      ts: ix.ts || (m.asOf) || Date.now(),
      day: ix.day || null,
      src: ix.src || m.src || 'TGJU',
      origin: origin || 'live',
      flow: null
    };
    var f = m.flow;
    if (f && isFinite(+f.netToman)) {
      // نگهبانِ نسبت: نسبتِ ناممکن (بیش از ۱ = بیشتر از کلِ ارزشِ معاملات)
      // یعنی پارس یا واحدِ منبع خراب است؛ در آن حالت کلِ جریان رد می‌شود
      // (سکوت بهتر از عددِ غلط است) — به‌جای نگه‌داشتنِ جریانی با نسبتِ ناقص.
      var badRatio = (f.ratio != null) && (!isFinite(+f.ratio) || Math.abs(+f.ratio) > 1);
      if (!badRatio) {
        MARKET.flow = {
          netToman: +f.netToman,
          ratio: (f.ratio != null) ? +f.ratio : null,
          n: f.n || null,
          src: f.src || 'TSETMC',
          ts: f.ts || m.asOf || Date.now(),
          // `m.asOf` timestamps the index, not necessarily the flow. If the flow
          // has neither its own session day nor timestamp, keep its session unknown.
          day: f.day || (+f.ts > 0 ? tehranDayStr(+f.ts) : null),
          fresh: f.fresh !== false
        };
      }
    }
    // مکملِ بورس‌تریدر (هم‌وزن/فرابورس/صندوق‌ها/پهنا) — با نگهبانِ شکل و واحد
    MARKET.bt = btShape(m.bt);
    if (prev && prev.bt && !MARKET.bt) MARKET.bt = prev.bt;
    // سریِ درون‌جلسه‌ایِ جریانِ پول (برای نمودارِ «روند پولِ امروز»).
    // اگر خودِ سند کلید را فرستاده، همان ملاک است (حتی اگر یک نقطه داشته باشد —
    // یک نقطه یعنی «هنوز روندی نیست»، نه اینکه سریِ جلسه‌ی قبل را نگه داریم).
    // فقط وقتی کلید در سند نبود (مثلِ انتشارهای قدیمی‌تر)، سریِ همان جلسه از قبل می‌ماند.
    if (m.flowSeries !== undefined) {
      MARKET.flowSeries = flowSeriesShape(m.flowSeries, (MARKET.flow && MARKET.flow.ts) || MARKET.ts);
    } else {
      MARKET.flowSeries = (prev && prev.flowSeries && tehranDayStr(MARKET.ts) === tehranDayStr((prev.flowSeries[0] || [])[0] || 0))
        ? prev.flowSeries : null;
    }
    // جریانِ پول ممکن است از کلیدِ شخصیِ کاربر (مرورگر) آمده باشد؛
    // انتشارِ سرور نباید آن را پاک کند، و اگر هر دو دارند، تازه‌تر برنده است
    if (prev && prev.flow) {
      if (!MARKET.flow) MARKET.flow = prev.flow;
      else if ((prev.flow.ts || 0) > (MARKET.flow.ts || 0)) MARKET.flow = prev.flow;
    }
    // اگر انتشارِ جدیدتر از همان جلسه آمد، جایگزین؛ اگر قدیمی‌تر بود، رد شود
    if (prev && prev.ts && MARKET.ts && MARKET.ts < prev.ts - 3600000) { MARKET = prev; return false; }
    var eff = effIndex(MARKET);
    var dayFa = (eff.ts && U.dateFa) ? U.dateFa(eff.ts) : (eff.day ? U.fa(eff.day) : '—');
    var flowNote = MARKET.flow
      ? ' · جریانِ پول: ' + U.fa((Math.abs(MARKET.flow.netToman) / 1e12).toFixed(1)) + ' همت ' + (MARKET.flow.netToman < 0 ? 'خروج' : 'ورود')
      : ' · جریانِ پول در دسترس نیست';
    markSrc('tse', true, 'شاخص کل ' + U.fmt(Math.round(eff.p)) +
      (eff.src !== MARKET.src ? ' از ' + eff.src : '') +
      ' (جلسه ' + dayFa + ')' + flowNote);
    if (MARKET.flow) markSrc('tsetmc', true, 'جریانِ پولِ حقیقی از ' + MARKET.flow.src);
    else markIdle('tsetmc', 'TSETMC از IP خارجی پاسخ نمی‌دهد — فقط از مرورگرِ داخل ایران یا منبعِ کلیددار');
    if (MARKET.bt) {
      var ageH = (Date.now() - MARKET.bt.ts) / 3600000;
      var bits = [];
      if (MARKET.bt.equal) bits.push('هم‌وزن ' + U.fmt(Math.round(MARKET.bt.equal.p)));
      if (MARKET.bt.funds && MARKET.bt.funds.fixed) bits.push('درآمد ثابت ' + (MARKET.bt.funds.fixed.netToman < 0 ? 'خروج' : 'ورود'));
      if (MARKET.bt.breadth) bits.push('پهنا ' + U.fa(Math.round(MARKET.bt.breadth.posPct)) + '٪ مثبت');
      markSrc('btrader', true, (bits.join(' · ') || 'مکملِ بورس') + (ageH >= 6 ? ' (آخرین جلسه)' : ''));
    } else markIdle('btrader', 'بیرون از ساعتِ بازار است یا صفحه در دسترس نبود — از انتشارِ بعدی');
    return true;
  }

  /** سریِ روزانه‌ی شاخص از history.json (TSE یک شبه‌نماد است، نه دارایی) */
  function tseDaily() { return (HISTORY && HISTORY.daily && HISTORY.daily.TSE) || []; }

  /** بستنِ «آخرین جلسه‌ی متفاوت» — مرجعِ محاسبه‌ی تغییرِ شاخص */
  function tsePrevClose(p) {
    // p اختیاری: وقتی شاخصِ مؤثر از مکملِ بورس‌تریدر می‌آید، محاسبه روی همان
    // عددِ مؤثر انجام می‌شود؛ بدون ورودی، از MARKET پیشفرض می‌گیرد.
    var cur = (p != null && +p > 0) ? +p : (MARKET ? MARKET.p : 0);
    if (!(cur > 0)) return null;
    var d = tseDaily();
    for (var i = d.length - 1; i >= 0; i--) {
      if (d[i] && d[i][1] > 0 && Math.abs(d[i][1] - cur) / cur > 0.0002) {
        return { day: d[i][0], p: d[i][1], t: dayMs(d[i][0]) };
      }
    }
    return null;
  }

  /** قدیمی‌ترین نقطه‌ی سری (برای «این هفته») — فقط اگر حداقل minDays روز قدمت دارد */
  function tseOldest(minDays) {
    var d = tseDaily();
    if (!d.length || !(d[0][1] > 0)) return null;
    var age = (Date.now() - dayMs(d[0][0])) / 86400000;
    if (age < (minDays || 2)) return null;
    return { day: d[0][0], p: d[0][1], t: dayMs(d[0][0]), days: Math.round(age) };
  }

  /**
   * شاخصِ «مؤثر» برای نمایش — اگر منبعِ اصلی (TGJU، کلید bourse) کهنه مانده
   * باشد و مکملِ بورس‌تریدر جلسه‌ی تازه‌تری داشته باشد، شاخصِ تازه‌تر نشان
   * داده می‌شود — با برچسبِ منبعِ خودش. شرطِ سخت‌گیرانه (حداقل ۶ ساعت اختلاف
   * + روزِ جلسه‌ی جدیدتر) تا در حالتِ عادی، وقتی هر دو از یک جلسه‌اند، هرگز
   * جایگزینی رخ ندهد. (ایرادِ واقعی: کلید bourse در TGJU روزها متوقف شده بود
   * و شاخصِ صفحه ثابت می‌ماند با آنکه مکمل، جلسه‌ی امروز را داشت.)
   */
  function effIndex(m) {
    var e = { p: m.p, high: m.high, low: m.low, ts: m.ts, day: m.day, src: m.src };
    var bt = m.bt;
    if (bt && bt.index && bt.index.p > 0 && bt.ts && m.ts &&
        bt.ts > m.ts && (bt.ts - m.ts) > 6 * 3600e3 &&
        tehranDayStr(bt.ts) > tehranDayStr(m.ts)) {
      e.p = Math.round(bt.index.p);
      e.high = null; e.low = null;   // مکمل سقف/کف ندارد
      e.ts = bt.ts;
      e.day = tehranDayStr(bt.ts);
      e.src = 'BourseTrader';
    }
    return e;
  }

  /**
   * وضعیتِ بورس برای نمایش و برای حکم.
   * chgPct از سریِ تاریخچه حساب می‌شود چون TGJU برای شاخص d/dp نمی‌فرستد.
   */
  function market() {
    if (!MARKET || !(MARKET.p > 0)) return null;
    var ix = effIndex(MARKET);
    var pv = tsePrevClose(ix.p);
    var old = tseOldest(2);
    var ses = (U.tseSession) ? U.tseSession() : { open: false, label: 'نامشخص', next: '' };
    var ageDays = ix.ts ? (Date.now() - ix.ts) / 86400000 : 99;
    var ixDay = ix.day || (ix.ts ? tehranDayStr(ix.ts) : null);
    var flowDay = MARKET.flow && MARKET.flow.day;
    var btDay = MARKET.bt && MARKET.bt.sessionDay;
    var series = MARKET.flowSeries || null;
    var seriesDay = series && series.length && series[0][0] ? tehranDayStr(series[0][0]) : null;
    var tk = tablokhani();
    var tkDay = tk && tk.ts ? tehranDayStr(tk.ts) : null;
    return {
      p: ix.p,
      high: ix.high,
      low: ix.low,
      ts: ix.ts,
      day: ix.day,
      src: ix.src,
      origin: MARKET.origin,
      chgPct: (pv && pv.p > 0) ? (ix.p / pv.p - 1) * 100 : null,
      prevClose: pv ? pv.p : null,
      prevDay: pv ? pv.day : null,
      weekPct: (old && old.p > 0) ? (ix.p / old.p - 1) * 100 : null,
      weekDays: old ? old.days : null,
      session: ses,
      ageDays: ageDays,
      stale: ageDays > 4,          // بیش از ۴ روز یعنی حتی یک جلسه هم عقب نیستیم... بلکه خیلی عقبیم
      flow: MARKET.flow || null,
      flowRatio: (MARKET.flow && MARKET.flow.ratio != null) ? MARKET.flow.ratio : null,
      flowSeries: series,
      flowTrend: flowTrend(series),
      flowFresh: !!(MARKET.flow && MARKET.flow.fresh),
      // اعتبارِ امتیازها به هم‌جلسه‌بودنِ هر مکمل با شاخصِ مؤثر بستگی دارد؛
      // «fresh=false» بعد از بسته‌شدن، به‌تنهایی داده را نامعتبر نمی‌کند.
      flowSameSession: !!(flowDay && ixDay && flowDay === ixDay),
      flowTrendSameSession: !!(seriesDay && ixDay && seriesDay === ixDay),
      flowSessions: tseFlowSessions(5),
      bt: MARKET.bt || null,
      btSameSession: !!(btDay && ixDay && btDay === ixDay),
      btAgeH: MARKET.bt ? (Date.now() - MARKET.bt.ts) / 3600000 : null,
      tk: tk,
      tkSameSession: !!(tkDay && ixDay && tkDay === ixDay)
    };
  }

  /** سریِ جلسه‌ایِ جریانِ پول از history.json (منفی = خروج) */
  function tseFlowDaily() { return (HISTORY && HISTORY.daily && HISTORY.daily.TSEFLOW) || []; }

  /**
   * «روندِ چندجلسه‌ایِ پول»: مجموع و پیاپی‌بودنِ چند جلسه‌ی آخر.
   * چرا مهم است؟ یک جلسه‌ی خروج اتفاق است؛ سه جلسه‌ی پیاپی یعنی رفتار.
   */
  function tseFlowSessions(n) {
    var d = tseFlowDaily();
    if (!d.length) return null;
    var rows = d.slice(-(n || 5)).filter(function (r) { return r && r.length >= 2 && isFinite(+r[1]); });
    if (!rows.length) return null;
    var sum = 0, pos = 0, neg = 0;
    rows.forEach(function (r) {
      sum += +r[1];
      if (+r[1] > 0) pos++;
      else if (+r[1] < 0) neg++;
    });
    return {
      rows: rows.map(function (r) { return { day: r[0], netToman: +r[1] }; }),
      n: rows.length,
      sum: sum,
      pos: pos,
      neg: neg,
      // پیاپی: همه‌ی جلسه‌های موجود هم‌جهت بوده‌اند (حداقل دو جلسه)
      streak: (rows.length >= 2 && (pos === rows.length || neg === rows.length)) ? (pos === rows.length ? 'in' : 'out') : null
    };
  }

  /* ---------- مسیرِ کلیددارِ جریانِ پول (BrsApi) ---------- */
  function getBrsKey() { try { return U.store.get(LS_BRS, null) || null; } catch (e) { return null; } }
  function setBrsKey(k) {
    U.store.set(LS_BRS, k);
    brsAt = 0; // اجازه‌ی تلاشِ فوری
    try { recompute(); } catch (e) {}
    return true;
  }
  function clearBrsKey() {
    U.store.del(LS_BRS);
    brsAt = 0;
    if (MARKET) MARKET.flow = null;
    markIdle('tsetmc', 'کلید حذف شد — جریانِ پول دیگر دریافت نمی‌شود');
    try { recompute(); } catch (e) {}
    emit('quotes', {});
    return true;
  }
  var brsAt = 0;   // آخرین تلاش (مهارِ تعداد درخواست‌ها)

  /** اولین کلیدِ موجود در یک شیء (نامِ فیلدها بین منابع فرق می‌کند) */
  function pickField(o, names) {
    if (!o) return null;
    for (var i = 0; i < names.length; i++) {
      var v = o[names[i]];
      if (v != null && v !== '') {
        var n = U.num(v);
        if (n != null && isFinite(n)) return n;
      }
    }
    return null;
  }

  /**
   * تجمیعِ جریانِ پول از آرایه‌ی نمادها.
   * خالصِ پولِ حقیقی (تومان) = Σ (حجم خرید حقیقی − حجم فروش حقیقی) × میانگین قیمت
   * میانگین قیمت = ارزشِ معاملات ÷ حجم (اگر نبود، قیمتِ پایانی).
   * نسبت = خالص ÷ ارزشِ معاملات — بدون بُعد تا با تورم خراب نشود.
   */
  function aggregateFlow(rows, cfg) {
    if (!Array.isArray(rows) || !rows.length) return null;
    var F = cfg.fields;
    // واحد را حدس نمی‌زنیم: قراردادِ منبع در تنظیمات است (TSETMC ریال می‌دهد)
    var U10 = (cfg.unit === 'toman') ? 1 : 10;
    var netToman = 0, valueToman = 0, n = 0, known = 0;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || typeof r !== 'object') continue;
      var br = pickField(r, F.buyRetail), sr = pickField(r, F.sellRetail);
      if (br == null && sr == null) continue;
      known++;
      var vol = (br || 0) - (sr || 0);                 // خالصِ حجمِ حقیقی (تعداد سهم)
      var vw = pickField(r, F.value), vv = pickField(r, F.volume), px = pickField(r, F.price);
      var avg = (vw != null && vv != null && vv > 0) ? vw / vv : (px != null && px > 0 ? px : null); // ریال
      if (avg == null || !(avg > 0)) continue;
      netToman += vol * (avg / U10);
      if (vw != null && vw > 0) valueToman += vw / U10;
      n++;
    }
    if (!n || !known) return null;
    return {
      netToman: Math.round(netToman),
      valueToman: valueToman > 0 ? Math.round(valueToman) : null,
      ratio: valueToman > 0 ? netToman / valueToman : null,
      n: n,
      src: 'BrsApi'
    };
  }

  /**
   * واکشیِ جریانِ پول با کلیدِ کاربر — فقط مستقیم (بدون پراکسی) و با مهارِ زمانی.
   * هرگز از روی شاخص جریان ساخته نمی‌شود؛ اگر ساختار ناشناخته بود، فقط گزارش.
   */
  function fetchBrsFlow(force) {
    var cfg = CFG.BRSAPI;
    var key = getBrsKey();
    if (!key) { markIdle('tsetmc', 'نیاز به کلید رایگان BrsApi — از «تنظیمات» اضافه کن'); return Promise.resolve(null); }
    if (!force && brsAt && Date.now() - brsAt < cfg.minGapMs) return Promise.resolve(null);
    brsAt = Date.now();
    var url = cfg.base + '/' + cfg.marketPath + '?key=' + encodeURIComponent(key) + '&type=' + encodeURIComponent(cfg.type);
    return fetchIranian(url, {
      timeout: cfg.timeoutMs, noProxy: true,
      validate: function (j) { return j && (Array.isArray(j) || Array.isArray(j.data) || Array.isArray(j.result)); }
    }).then(function (r) {
      if (!r) { markSrc('tsetmc', false, 'بی‌پاسخ یا کلید نامعتبر'); return null; }
      var j = r.j;
      var rows = Array.isArray(j) ? j : (Array.isArray(j.data) ? j.data : (Array.isArray(j.result) ? j.result : null));
      var agg = aggregateFlow(rows, cfg);
      if (!agg || !agg.n) {
        // صداقت: ساختار ناشناخته است، پس عدد نمی‌سازیم — کلیدهای واقعی را گزارش می‌دهیم
        var sample = rows && rows[0] ? Object.keys(rows[0]).slice(0, 14).join(', ') : '(بدون ردیف)';
        markSrc('tsetmc', false, 'ساختارِ پاسخ ناشناخته — کلیدها: ' + sample);
        return null;
      }
      // نگهبانِ مقیاس: ارزشِ معاملاتِ کلِ بازار باید در یک بازه‌ی معقول باشد
      // (کمتر از ۱ میلیارد تومان یا بیش از ۵۰۰۰ همت یعنی اشتباهِ واحد/پارس)
      if (agg.valueToman != null && (agg.valueToman < 1e9 || agg.valueToman > 5e15)) {
        markSrc('tsetmc', false, 'مقیاسِ ارزشِ معاملات غیرمعقول — رد شد');
        return null;
      }
      if (agg.ratio != null && Math.abs(agg.ratio) > 1) {
        markSrc('tsetmc', false, 'نسبتِ جریان ناممکن (>۱) — رد شد');
        return null;
      }
      setMarketFlow({ netToman: agg.netToman, ratio: agg.ratio, n: agg.n, src: 'BrsApi', ts: Date.now() });
      markSrc('tsetmc', true, 'جریانِ پولِ ' + U.fa(agg.n) + ' نماد از BrsApi', r.ms);
      return agg;
    }).catch(function () { markSrc('tsetmc', false, 'بی‌پاسخ یا کلید نامعتبر'); return null; });
  }

  /** ورودِ دستیِ جریانِ پول (برای مسیرِ کلیددار یا مرورگرِ داخل ایران) */
  function setMarketFlow(f) {
    if (!MARKET) MARKET = { p: null, ts: Date.now(), src: 'TSETMC', origin: 'client', flow: null, high: null, low: null, day: null };
    if (!f || !isFinite(+f.netToman)) { MARKET.flow = null; try { recompute(); } catch (e) {} emit('quotes', {}); return false; }
    var flowTs = +f.ts || Date.now();
    MARKET.flow = {
      netToman: +f.netToman,
      ratio: (f.ratio != null && isFinite(+f.ratio)) ? +f.ratio : null,
      n: f.n || null,
      src: f.src || 'TSETMC',
      ts: flowTs,
      day: f.day || tehranDayStr(flowTs)
    };
    try { recompute(); } catch (e) {}
    emit('quotes', {});
    return true;
  }

  /* ============================================================
     تابلوخوانی (tablokhani.com) — «روندِ پولِ پشتِ صف» از مرورگر
     ============================================================
     اندازه‌گیریِ واقعی (reports/probe-moneyflow.md، روی رانرِ گیت‌هاب):
     DNS و TCP و TLS کامل برقرار می‌شود اما هیچ پاسخِ HTTP برنمی‌گردد —
     امضای مسدودسازیِ جغرافیایی. پس برخلافِ بقیه‌ی منابع، ناشرِ سمت‌سرور
     هرگز نمی‌تواند این سایت را بخواند؛ فقط مرورگرِ کاربر (اگر داخلِ ایران
     باشد و CORS اجازه بدهد). برای همین:
       • تلاش، مستقیم و بی‌واسطه است (پراکسی‌های پروژه خارجی‌اند و همان بلاک
         را می‌خورند، پس اینجا بی‌فایده‌اند)؛
       • هر یک ساعت بیش از یک بار نمی‌خوانیم؛
       • «روندِ پولِ پشتِ صف» از پیاپیِ همین برداشت‌ها در خودِ مرورگر ساخته
         می‌شود (سری در localStorage، فقط مربوط به جلسه‌ی امروز)؛
       • اگر یک بخش معتبر نباشد همان بخش نمی‌آید و هیچ عددی ساخته نمی‌شود.
     ============================================================ */
  var TK = {
    url: 'https://tablokhani.com/',
    hotUrl: 'https://tablokhani.com/stock-screener/hot-money',
    gameUrl: 'https://tablokhani.com/stock-screener/market-game',
    minGapMs: 60 * 60000,     // ادب: هر یک ساعت یک‌بار
    timeoutMs: 12000,
    maxSeries: 24,
    lsKey: 'garmasanj.tk.v1'
  };
  var TK_DOC = null;   // آخرین برداشتِ معتبر در این نشست
  var tkAt = 0;

  /* وضعیتِ اولیه در «سلامت داده»: این منبع جغرافیاً محدود است، پس تا اولین
     تلاش نه «سالم» است و نه «بی‌پاسخ» — فقط در انتظارِ یک مرورگرِ داخلِ ایران. */
  SRC['tablokhani'] = { ok: null, ms: null, at: Date.now(), note: 'فقط از مرورگرِ داخلِ ایران — هر یک ساعت یک‌بار تلاش می‌شود' };

  /** واکشیِ متن (همان fetchJSON ولی خروجی رشته) — برای صفحاتِ HTML */
  function fetchText(url, opt) {
    opt = opt || {};
    var timeout = opt.timeout || 12000;
    if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch'));
    var ctl = null;
    try { ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null; } catch (e) { ctl = null; }
    var timer = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) {} }, timeout) : null;
    var t0 = nowMs();
    var fopts = { cache: 'no-store', mode: 'cors' };
    if (ctl) fopts.signal = ctl.signal;
    return fetch(url, fopts).then(function (r) {
      if (timer) clearTimeout(timer);
      var ms = Math.round(nowMs() - t0);
      if (!r.ok) { var e = new Error('HTTP ' + r.status); e.ms = ms; throw e; }
      return r.text().then(function (t) {
        var okv = true;
        if (opt.validate) { try { okv = !!opt.validate(t); } catch (e2) { okv = false; } }
        if (!okv) { var e3 = new Error('invalid body'); e3.ms = ms; throw e3; }
        return { t: t, ms: ms };
      });
    }).catch(function (e) { if (timer) clearTimeout(timer); throw e; });
  }

  /** HTML → متنِ ساده با ارقامِ لاتین (پارسر روی متن کار می‌کند، نه تگ‌ها) */
  function tkPlain(html) {
    return String(html || '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, '\n')
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
      .replace(/[\u0660-\u0669]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[\u2212\u2013\u2014]/g, '-')
      .replace(/[\u066C\u066B]/g, '')
      // «٪» عربی (U+066A) در متنِ فارسی همان «%» است؛ بدون این تبدیل،
      // درصدِ تغییر اصلاً دیده نمی‌شد و همه‌ی شاخص‌ها بی‌درصد می‌ماندند.
      .replace(/[\u066A]/g, '%')
      .replace(/[\u00A0]/g, ' ');
  }

  /** عددهای بعد از یک برچسب (با ضریبِ K/M/B/T و علامتِ درصد) */
  function tkScan(plain, label, span, cap) {
    var i = plain.indexOf(label);
    if (i < 0) return null;
    var chunk = plain.slice(i + label.length, i + label.length + (span || 260));
    var out = [], re = /(-?\d[\d,]*(?:\.\d+)?)\s*(%|K|M|B|T)?/g, m;
    while ((m = re.exec(chunk)) && out.length < (cap || 6)) {
      var v = parseFloat(m[1].replace(/,/g, ''));
      if (!isFinite(v)) continue;
      if (m[2] === '%') out.push({ v: v, unit: '%' });
      else {
        if (m[2]) v *= ({ K: 1e3, M: 1e6, B: 1e9, T: 1e12 })[m[2]];
        out.push({ v: v, unit: m[2] || '' });
      }
    }
    return out;
  }

  /** اولین عددِ بعد از یک برچسب، داخل یک برشِ محدود (مثلاً یک جدول) */
  function tkNumAfter(section, label, span) {
    var i = section.indexOf(label);
    if (i < 0) return null;
    var chunk = section.slice(i + label.length, i + label.length + (span || 140));
    var m = chunk.match(/(-?\d[\d,]*(?:\.\d+)?)/);
    if (!m) return null;
    var v = parseFloat(m[1].replace(/,/g, ''));
    return isFinite(v) ? v : null;
  }

  /** نمادهایِ پُرتراکنشِ صفحه (برای پیوندِ عمیق به تابلوی هر نماد) */
  function tkSymbols(html, cap) {
    var out = [], seen = {};
    var re = /href="https:\/\/tablokhani\.com\/([^"#?]{2,70})"/g, m;
    while ((m = re.exec(html)) && out.length < (cap || 8)) {
      var s;
      try { s = decodeURIComponent(m[1]); } catch (e) { s = m[1]; }
      s = s.replace(/^symbol\//, '').replace(/\/$/, '').trim();
      if (!s || seen[s]) continue;
      if (!/^[\u0600-\u06FF\s]{1,24}$/.test(s)) continue;      // فقط نامِ فارسیِ نماد
      if (/^(توضیحات|مشاهده)$/.test(s)) continue;
      seen[s] = 1; out.push(s);
    }
    return out;
  }

  /**
   * تجزیه‌ی صفحه‌ی تابلوخوانی. هر بخش مستقل نگهبانی می‌شود.
   * واحدها را از عنوانِ خودِ صفحه می‌گیریم (ارزشِ صف‌ها: میلیارد تومان)،
   * نه از حدس روی مقدارِ عدد.
   */
  function parseTablokhani(html) {
    // نگهبانِ اصلی «وجودِ برچسب‌هایِ بازار» است، نه حجمِ صفحه؛
    // این عدد فقط جلویِ صفحاتِ خطا/نگهداریِ تقریباً خالی را می‌گیرد.
    if (!html || html.length < 1200) return { ok: false, why: 'پاسخِ کوتاه/خالی' };
    var t = tkPlain(html);
    if (!/شاخص/.test(t) && !/صف/.test(t)) return { ok: false, why: 'شاخص/صف در صفحه نبود' };
    var out = { ok: false, src: 'Tablokhani', missing: [] };

    /* --- شاخص‌ها: عدد + درصدِ تغییرِ بعدش ---
       نکته: این سایت جهتِ تغییر را با فلش (▼/▲) نشان می‌دهد نه با علامتِ منفی؛
       اگر فلش را نخوانیم، یک افتِ ۲درصدی را «۲+٪» می‌خوانیم. */
    function idx(label, lo, hi) {
      var i = t.indexOf(label);
      if (i < 0) return null;
      var chunk = t.slice(i + label.length, i + label.length + 240);
      var m = chunk.match(/(-?\d[\d,]*(?:\.\d+)?)/);
      if (!m) return null;
      var p = parseFloat(m[1].replace(/,/g, ''));
      if (!(p > lo && p < hi)) return null;
      var pct = null;
      var pm = chunk.match(/([\u25BC\u25B2])\s*(\d[\d.]*)\s*%/);
      if (pm) pct = (pm[1] === '\u25BC' ? -1 : 1) * parseFloat(pm[2]);
      else {
        var pm2 = chunk.match(/(-?\d[\d.]*)\s*%/);
        if (pm2) pct = parseFloat(pm2[1]);
      }
      if (pct != null && (!isFinite(pct) || Math.abs(pct) > 20)) pct = null;
      return { p: p, chgPct: pct };
    }
    out.index = idx('شاخص کل', 1e6, 5e7);
    out.equal = idx('شاخص هم\u200cوزن', 1e4, 5e7);
    if (!out.equal) out.equal = idx('شاخص هم وزن', 1e4, 5e7);
    out.fara = idx('شاخص فرابورس', 1e2, 5e7);

    /* --- تعدادِ صف‌های خرید و فروش --- */
    var cSec = t.indexOf('تعداد صف');
    var cText = cSec >= 0 ? t.slice(cSec, cSec + 420) : '';
    var qb = cText ? tkNumAfter(cText, 'صف خرید', 140) : null;
    var qs = cText ? tkNumAfter(cText, 'صف فروش', 140) : null;

    /* --- ارزشِ صف‌ها: واحد طبقِ عنوانِ جدولِ خودِ سایت «میلیارد تومان» --- */
    var vSec = t.indexOf('ارزش صف');
    var vText = vSec >= 0 ? t.slice(vSec, vSec + 420) : '';
    var vb = vText ? tkNumAfter(vText, 'صف خرید', 140) : null;
    var vs = vText ? tkNumAfter(vText, 'صف فروش', 140) : null;
    if (vb != null) vb = vb * 1e9;
    if (vs != null) vs = vs * 1e9;

    var guards = function (v, hi) { return (v != null && isFinite(v) && v >= 0 && v <= hi) ? v : null; };
    qb = guards(qb, 3000); qs = guards(qs, 3000);
    vb = guards(vb, 5e14); vs = guards(vs, 5e14);
    if (qb != null || qs != null || vb != null || vs != null) {
      out.queue = {
        buy: qb, sell: qs,
        buyToman: vb, sellToman: vs,
        netToman: (vb != null && vs != null) ? Math.round(vb - vs) : null,
        buyShare: (vb != null && vs != null && (vb + vs) > 0) ? vb / (vb + vs) : null
      };
      if (vb == null && vs == null) out.missing.push('ارزشِ صف‌ها استخراج نشد');
    } else out.missing.push('صف‌ها استخراج نشد');

    /* --- نمادهایِ پُرتراکنش (برای پیوندِ عمیق) --- */
    var syms = tkSymbols(html, 8);
    if (syms.length) out.symbols = syms;

    out.ok = !!(out.index || out.equal || out.fara || out.queue || (out.symbols && out.symbols.length));
    if (!out.ok) out.why = 'هیچ بخشِ معتبری استخراج نشد';
    return out;
  }

  /* --- سریِ محلیِ «پولِ پشتِ صف» (فقط جلسه‌ی امروز، در خودِ مرورگر) --- */
  function tkSeriesLoad() {
    var raw = null;
    try { raw = U.store.get(TK.lsKey, null); } catch (e) { raw = null; }
    var doc = null;
    try { doc = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { doc = null; }
    if (!doc || doc.day !== tehranDayStr(Date.now()) || !Array.isArray(doc.pts)) return [];
    return doc.pts.filter(function (p) {
      return Array.isArray(p) && p.length >= 3 && isFinite(+p[0]) && isFinite(+p[1]) && isFinite(+p[2]);
    });
  }

  function tkSeriesSave(pts) {
    try {
      U.store.set(TK.lsKey, JSON.stringify({ day: tehranDayStr(Date.now()), pts: pts }));
      return true;
    } catch (e) { return false; }
  }

  /** یک نقطه به سری: [زمان، ارزش صف خرید، ارزش صف فروش] */
  function tkSeriesPush(q) {
    if (!q || q.buyToman == null || q.sellToman == null) return 0;
    var pts = tkSeriesLoad();
    var now = Date.now();
    var last = pts[pts.length - 1];
    // کمتر از ۵ دقیقه: ادغام (به‌جای انباشتنِ نقطه‌های بی‌معنی)
    if (last && now - last[0] < 5 * 60000) pts[pts.length - 1] = [now, Math.round(q.buyToman), Math.round(q.sellToman)];
    else pts.push([now, Math.round(q.buyToman), Math.round(q.sellToman)]);
    while (pts.length > TK.maxSeries) pts.shift();
    tkSeriesSave(pts);
    return pts.length;
  }

  /**
   * روندِ «پولِ پشتِ صف» از سریِ محلی: خالص (خرید − فروش) در طولِ جلسه.
   * شیبِ مثبت یعنی در طولِ جلسه پولِ بیشتری پشتِ صفِ خرید صف‌آرایی کرده.
   */
  function tkQueueTrend(pts) {
    if (!pts || pts.length < 2) return null;
    var a = pts[0], b = pts[pts.length - 1];
    var spanMin = (b[0] - a[0]) / 60000;
    if (!(spanMin > 0)) return null;
    var netA = a[1] - a[2], netB = b[1] - b[2];
    var d = netB - netA;
    return {
      points: pts.length, spanMin: Math.round(spanMin),
      from: netA, to: netB, delta: d,
      perHour: Math.round(d / (spanMin / 60)),
      rising: d > 0,
      series: pts.map(function (p) { return [p[0], p[1] - p[2]]; })
    };
  }

  /** واکشیِ تابلوخوانی — مستقیم، بی‌واسطه، هر یک ساعت یک‌بار */
  function fetchTablokhani(force) {
    if (!force && tkAt && Date.now() - tkAt < TK.minGapMs) return Promise.resolve(TK_DOC);
    tkAt = Date.now();
    return fetchText(TK.url, { timeout: TK.timeoutMs, validate: function (t) { return t && t.length > 5000; } })
      .then(function (r) {
        var d = parseTablokhani(r.t);
        if (!d.ok) {
          markSrc('tablokhani', false, (d.why || 'ساختارِ ناشناخته') + ' — صفحه آمد ولی چیزِ معتبری در آن نبود', r.ms);
          return null;
        }
        d.ts = Date.now();
        TK_DOC = d;
        if (d.queue) d.queue.points = tkSeriesPush(d.queue);
        var bits = [];
        if (d.index) bits.push('شاخص ' + U.fmt(Math.round(d.index.p)));
        if (d.queue && d.queue.buyToman != null) bits.push('صف خرید ' + U.fa((d.queue.buyToman / 1e12).toFixed(1)) + ' همت');
        if (d.queue && d.queue.buy != null) bits.push(d.queue.buy + '/' + (d.queue.sell || 0) + ' نمادِ صف');
        markSrc('tablokhani', true, bits.join(' · ') || 'صفحه خوانده شد', r.ms);
        try { recompute(); } catch (e) {}
        emit('quotes', {});
        return d;
      })
      .catch(function (e) {
        markSrc('tablokhani', false, 'بی‌پاسخ — این منبع فقط از داخلِ ایران پاسخ می‌دهد (مسدودسازیِ جغرافیایی)');
        return null;
      });
  }

  /** وضعیتِ تابلوخوانی برای نمایش (یا null اگر چیزی نداریم) */
  function tablokhani() {
    var pts = tkSeriesLoad();
    var trend = tkQueueTrend(pts);
    if (!TK_DOC && !trend) return null;
    var out = { ts: (TK_DOC && TK_DOC.ts) || (pts.length ? pts[pts.length - 1][0] : Date.now()), series: pts, trend: trend };
    if (TK_DOC) {
      out.index = TK_DOC.index || null;
      out.equal = TK_DOC.equal || null;
      out.fara = TK_DOC.fara || null;
      out.queue = TK_DOC.queue || null;
      out.symbols = TK_DOC.symbols || null;
    }
    return out;
  }

  /* ----- انتشار زنده‌ی سرور (هم‌مبدأ؛ از CORS و فیلتر عبور می‌کند) ----- */
  function fetchLive() {
    return fetchJSON('assets/data/live.json', {
      timeout: 6000,
      // صداقت: وجودِ «دلار» شرط نیست؛ اگر ناشر دلار را نگرفته باشد ولی بقیه‌ی
      // کوت‌ها سالم باشند، دور ریختنِ کلِ فایل، صفحه را بی‌دلیل خالی می‌کند.
      // شرط این است که دست‌کم یک کوتِ عددیِ معتبر در فایل باشد.
      validate: function (j) {
        if (!j || !j.quotes) return false;
        return Object.keys(j.quotes).some(function (k) {
          return U.num(j.quotes[k] && j.quotes[k].p) > 0;
        });
      }
    }).then(function (r) {
      var age = '';
      try { age = U.relLabel(Date.parse(r.j.generated_at) || 0); } catch (e) {}
      markSrc('live', true, U.fa(Object.keys(r.j.quotes).length) + ' کوت · ' + age, r.ms);
      return { quotes: r.j.quotes, fx: r.j.fx || null, market: r.j.market || null, at: Date.parse(r.j.generated_at) || 0 };
    }).catch(function () { markSrc('live', false, 'فایل انتشار خوانده نشد'); return null; });
  }

  /** بوت: اول اسنپ‌شات (نمایش فوری)، بعد انتشار زنده */
  function bootAll() {
    return snapshotLoad().then(function () {
      return fetchLive().then(function (d) { if (d != null) ingest('live', d); return d; })
        .catch(function () { return null; });
    }).then(function (d) {
      // تاریخچه‌ی بلندمدت بوت را معطل نمی‌کند؛ هر وقت رسید رویداد 'history' می‌آید
      try { fetchHistory(); } catch (e) {}
      return d;
    });
  }

  /** قلب موتور: ساخت همه‌ی کوت‌ها از تازه‌ترین خروجی هر ارائه‌دهنده */
  function recompute(fromBoot) {
    var tgRaw = raw('tgju'), ex = raw('ex'), gl = raw('global'), fx = raw('fx'),
        nav = raw('navasan', SLOW_TTL), lvRaw = raw('live', 12 * 3600000);
    if (!tgRaw && !ex && !gl && !fx && !nav && !lvRaw && !fromBoot && !manualUsd()) return;

    /* ---- پارس TGJU ---- */
    var T = {};
    if (tgRaw && tgRaw.current) {
      CFG.ASSETS.forEach(function (a) {
        if (a.derived || !a.tgju || !a.tgju.length) return;
        for (var i = 0; i < a.tgju.length; i++) {
          var e = tgRaw.current[a.tgju[i]];
          if (e) {
            var q = null;
            try { q = tgjuQuote(a, e); } catch (err) { q = null; }
            if (q && q.p > 0) { T[a.sym] = q; break; }
          }
        }
      });
    }

    /* ---- صرافی‌های ایران (اولویت: نوبیتکس، والکس، بیت‌پین) ---- */
    var E = {};
    if (ex) {
      ['usdt', 'btc'].forEach(function (k) {
        var hit = null, srcFa = '';
        if (ex.nb && ex.nb[k]) { hit = ex.nb[k]; srcFa = 'نوبیتکس'; }
        else if (ex.wx && ex.wx[k]) { hit = ex.wx[k]; srcFa = 'والکس'; }
        else if (ex.bp && ex.bp[k]) { hit = ex.bp[k]; srcFa = 'بیت‌پین'; }
        if (hit) E[k] = { p: hit.p, chgPct: hit.chgPct, src: 'exchange', srcFa: srcFa, ts: Date.now() };
      });
    }

    /* ---- اجماع جهانی BTC و PAXG ---- */
    var G = {};
    if (gl) {
      var bc = consensus([
        gl.cg && gl.cg.btc ? { p: gl.cg.btc.p, chgPct: gl.cg.btc.chgPct, src: 'CoinGecko', w: 9 } : null,
        gl.rk && gl.rk.btc ? { p: gl.rk.btc.p, chgPct: gl.rk.btc.chgPct, src: 'Kraken', w: 9 } : null,
        gl.bn && gl.bn.btc ? { p: gl.bn.btc.p, chgPct: gl.bn.btc.chgPct, src: 'Binance', w: 10 } : null,
        gl.cb && gl.cb.btc ? { p: gl.cb.btc.p, chgPct: gl.cb.btc.chgPct, src: 'Coinbase', w: 8 } : null
      ], 0.02);
      if (bc) G.btc = { p: Math.round(bc.p), chgPct: bc.chgPct, src: 'global', srcFa: bc.agree > 1 ? ('توافق ' + U.fa(bc.agree) + ' منبع جهانی') : bc.src, agree: bc.agree, ts: Date.now() };
      var pc = consensus([
        gl.cg && gl.cg.paxg ? { p: gl.cg.paxg.p, chgPct: gl.cg.paxg.chgPct, src: 'CoinGecko', w: 9 } : null,
        gl.rk && gl.rk.paxg ? { p: gl.rk.paxg.p, chgPct: gl.rk.paxg.chgPct, src: 'Kraken', w: 9 } : null
      ], 0.02);
      if (pc) G.paxg = { p: Math.round(pc.p * 100) / 100, chgPct: pc.chgPct, src: 'global', srcFa: 'PAXG جهانی', agree: pc.agree, ts: Date.now() };
    }

    /* ---- انتشار زنده‌ی سرور: پس از مستقیم‌ها، پیش از فرمول‌ها ---- */
    var LV = {};
    if (lvRaw && lvRaw.quotes) {
      Object.keys(lvRaw.quotes).forEach(function (sym) {
        if (!QUOTES[sym]) return;
        var x = lvRaw.quotes[sym];
        if (x && x.p > 0) LV[sym] = {
          p: x.p, chg: x.chg, chgPct: x.chgPct, high: x.high, low: x.low,
          ts: x.ts || lvRaw.at || Date.now(), src: 'live', srcFa: 'انتشار زنده' + (x.src ? ' · ' + x.src : ''), agree: x.agree || 1
        };
      });
    }
    // بورس: ابتدا مکملِ کاملِ انتشار سرور، سپس شاخص مستقیم TGJU اگر همان
    // جلسه یا جلسه‌ی تازه‌تری دارد. ترتیب مهم است: مسیر مستقیم نباید پهنا،
    // صندوق‌ها و جریان پولِ انتشار را پاک کند.
    if (lvRaw && lvRaw.market) setMarket(lvRaw.market, 'live');
    var directMarket = tgjuMarket(tgRaw && tgRaw.current);
    if (directMarket) setMarketIndex(directMarket, 'direct');

    /* ---- دلار (ورود دستی بر همه مقدم است) ---- */
    var man = manualUsd();
    var usdP = null;
    if (man) { setQ('USD', { p: man, src: 'manual', srcFa: 'ورود دستی', ts: Date.now(), live: true }); usdP = man; }
    else if (T.USD) { if (setQ('USD', T.USD)) usdP = T.USD.p; }
    else if (nav && nav.usd) {
      var nv = fitUnit(nav.usd.p, QUOTES.USD.p, 30000, 3000000);
      if (nv && setQ('USD', { p: Math.round(nv), chgPct: nav.usd.chgPct, src: 'navasan', srcFa: 'ناواسان', ts: Date.now() })) usdP = nv;
    }
    else if (LV.USD) { if (setQ('USD', LV.USD)) usdP = LV.USD.p; }
    if (!usdP && E.usdt) { // تتر ≈ دلار (پروکسی صادقانه با برچسب)
      if (setQ('USD', { p: E.usdt.p, chgPct: E.usdt.chgPct, src: E.usdt.src, srcFa: E.usdt.srcFa + ' (معادل تتر)', ts: Date.now() })) usdP = E.usdt.p;
    }
    if (!usdP) usdP = QUOTES.USD.p; // اسنپ‌شات/کش/قدیمی

    /* ---- انس جهانی ---- */
    var ozP = null;
    if (T.OUNCE_USD) { if (setQ('OUNCE_USD', T.OUNCE_USD)) ozP = T.OUNCE_USD.p; }
    else if (G.paxg) { if (setQ('OUNCE_USD', { p: G.paxg.p, chgPct: G.paxg.chgPct, src: 'global', srcFa: 'PAXG جهانی', ts: Date.now() })) ozP = G.paxg.p; }
    else if (nav && nav.ounce) { if (setQ('OUNCE_USD', { p: nav.ounce.p, chgPct: nav.ounce.chgPct, src: 'navasan', srcFa: 'ناواسان', ts: Date.now() })) ozP = nav.ounce.p; }
    else if (LV.OUNCE_USD) { if (setQ('OUNCE_USD', LV.OUNCE_USD)) ozP = LV.OUNCE_USD.p; }
    if (!ozP) ozP = QUOTES.OUNCE_USD.p;

    var usdLive = !!(QUOTES.USD && QUOTES.USD.live);
    var ozLive = !!(QUOTES.OUNCE_USD && QUOTES.OUNCE_USD.live);

    /* ---- سایر ارزها: TGJU ← ناواسان ← برابری جهانی × دلار ---- */
    var rates = fx && fx.rates;
    function cross(perUsd) { // perUsd: چند واحد ارز به‌ازای هر دلار → تومانِ هر واحد
      if (!(usdP > 0) || !(perUsd > 0)) return null;
      return usdP / perUsd;
    }
    var fiatJobs = [
      { sym: 'EUR', nav: nav && nav.eur, lo: 30000, hi: 4000000, implied: rates ? cross(U.num(rates.EUR)) : null, ref: 'EUR/USD جهانی' },
      { sym: 'GBP', lo: 30000, hi: 5000000, implied: rates ? cross(U.num(rates.GBP)) : null, ref: 'GBP/USD جهانی' },
      { sym: 'AED', lo: 5000, hi: 1000000, implied: usdP ? usdP / CH.AED_PEG : null, ref: 'پگ درهم' },
      { sym: 'CHF', lo: 30000, hi: 4000000, implied: rates ? cross(U.num(rates.CHF)) : null, ref: 'USD/CHF جهانی' },
      { sym: 'CNY', lo: 3000, hi: 500000, implied: rates ? cross(U.num(rates.CNY)) : null, ref: 'USD/CNY جهانی' },
      { sym: 'TRY', lo: 500, hi: 200000, implied: rates ? cross(U.num(rates.TRY)) : null, ref: 'USD/TRY جهانی' }
    ];
    fiatJobs.forEach(function (fj) {
      if (T[fj.sym]) { setQ(fj.sym, T[fj.sym]); return; }
      if (fj.nav) {
        var nv2 = fitUnit(fj.nav.p, QUOTES[fj.sym].p, fj.lo, fj.hi);
        if (nv2) { setQ(fj.sym, { p: Math.round(nv2), chgPct: fj.nav.chgPct, src: 'navasan', srcFa: 'ناواسان', ts: Date.now() }); return; }
      }
      if (LV[fj.sym]) { setQ(fj.sym, LV[fj.sym]); return; }
      if (fj.implied && fj.implied >= fj.lo && fj.implied <= fj.hi) {
        setDerived(fj.sym, { p: Math.round(fj.implied), chgPct: QUOTES.USD.chgPct, src: 'fx', srcFa: 'دلار × ' + fj.ref, ts: Date.now() }, usdLive);
      }
    });

    /* ---- طلا: TGJU ← ناواسان ← انتشار زنده ← فرمول (فقط با ورودی زنده) ---- */
    var fairG18 = (ozP > 0 && usdP > 0) ? (ozP / CH.OUNCE_G) * CH.K18 * usdP : null;
    var g18Done = false;
    if (T.G18) { setQ('G18', T.G18); g18Done = true; }
    if (!g18Done && nav && nav.g18) {
      var ng = fitUnit(nav.g18.p, QUOTES.G18.p, 1000000, 400000000);
      if (ng) { setQ('G18', { p: Math.round(ng), chgPct: nav.g18.chgPct, src: 'navasan', srcFa: 'ناواسان', ts: Date.now() }); g18Done = true; }
    }
    if (!g18Done && LV.G18) { setQ('G18', LV.G18); g18Done = true; }
    if (!g18Done && fairG18) setDerived('G18', { p: Math.round(fairG18), chgPct: QUOTES.OUNCE_USD.chgPct, src: 'formula', srcFa: 'فرمول اونس × دلار', ts: Date.now() }, ozLive && usdLive);
    var g18P = QUOTES.G18.p, g18Live = !!(QUOTES.G18 && QUOTES.G18.live);
    if (T.G24) setQ('G24', T.G24);
    else if (LV.G24) setQ('G24', LV.G24);
    else if (g18P > 0) setDerived('G24', { p: Math.round(g18P * CH.G24_K), chgPct: QUOTES.G18.chgPct, src: 'formula', srcFa: 'مشتق از طلای ۱۸', ts: Date.now() }, g18Live);
    if (T.MESGHAL) setQ('MESGHAL', T.MESGHAL);
    else if (LV.MESGHAL) setQ('MESGHAL', LV.MESGHAL);
    else if (g18P > 0) setDerived('MESGHAL', { p: Math.round(g18P * CH.MESGHAL_K), chgPct: QUOTES.G18.chgPct, src: 'formula', srcFa: 'مشتق از طلای ۱۸', ts: Date.now() }, g18Live);
    if (ozP > 0 && usdP > 0) {
      setDerived('OUNCE_TM', {
        p: Math.round(ozP * usdP), chgPct: ((QUOTES.OUNCE_USD.chgPct || 0) + (QUOTES.USD.chgPct || 0)),
        src: 'formula', srcFa: 'اونس × دلار', ts: Date.now()
      }, ozLive && usdLive, true);
    }

    /* ---- سکه: TGJU ← ناواسان ← ارزش ذاتی ← کش ---- */
    var g24P = QUOTES.G24.p || (g18P > 0 ? g18P * CH.G24_K : null);
    function intrinsic(sym) {
      if (!(g24P > 0)) return null;
      if (sym === 'EMAMI' || sym === 'BAHAR') return g24P * CH.EMAMI_G;
      if (sym === 'NIM') return g24P * CH.NIM_G;
      if (sym === 'ROB') return g24P * CH.ROB_G;
      if (sym === 'GERAMI') return g24P * CH.GERAMI_G;
      return null;
    }
    var g24Live = !!(QUOTES.G24 && QUOTES.G24.live);
    ['EMAMI', 'BAHAR', 'NIM', 'ROB', 'GERAMI'].forEach(function (sym) {
      if (T[sym]) { setQ(sym, T[sym]); return; }
      if (sym === 'EMAMI' && nav && nav.emami) {
        var nc = fitUnit(nav.emami.p, QUOTES.EMAMI.p, 1e7, 3e9);
        if (nc) { setQ(sym, { p: Math.round(nc), chgPct: nav.emami.chgPct, src: 'navasan', srcFa: 'ناواسان', ts: Date.now() }); return; }
      }
      if (LV[sym]) { setQ(sym, LV[sym]); return; }
      var iv = intrinsic(sym);
      if (iv) setDerived(sym, { p: Math.round(iv), chgPct: QUOTES.G18.chgPct, src: 'formula', srcFa: 'ارزش ذاتی (تقریبی)', ts: Date.now() }, g24Live || g18Live);
    });

    /* ---- رمزارز: مستقیم ← انتشار زنده ← تبدیل (فقط با ورودی زنده) ---- */
    if (E.usdt) setQ('USDT', { p: E.usdt.p, chgPct: E.usdt.chgPct, src: E.usdt.src, srcFa: E.usdt.srcFa, ts: Date.now() });
    else if (T.USDT) setQ('USDT', T.USDT);
    else if (LV.USDT) setQ('USDT', LV.USDT);
    if (G.btc) setQ('BTC_USD', { p: G.btc.p, chgPct: G.btc.chgPct, src: G.btc.src, srcFa: G.btc.srcFa, agree: G.btc.agree, ts: Date.now() });
    else if (LV.BTC_USD) setQ('BTC_USD', LV.BTC_USD);
    else if (QUOTES.BTC_TM.p > 0 && usdP > 0) {
      setDerived('BTC_USD', { p: Math.round(QUOTES.BTC_TM.p / usdP), chgPct: QUOTES.BTC_TM.chgPct, src: 'formula', srcFa: 'تومانی ÷ دلار', ts: Date.now() }, !!(QUOTES.BTC_TM.live && QUOTES.USD.live), true);
    }
    var btcUsdP = QUOTES.BTC_USD.p, btcUsdLive = !!(QUOTES.BTC_USD && QUOTES.BTC_USD.live);
    if (E.btc) setQ('BTC_TM', { p: E.btc.p, chgPct: E.btc.chgPct, src: E.btc.src, srcFa: E.btc.srcFa, ts: Date.now() });
    else if (T.BTC_TM) setQ('BTC_TM', T.BTC_TM);
    else if (LV.BTC_TM) setQ('BTC_TM', LV.BTC_TM);
    else if (btcUsdP > 0 && usdP > 0) {
      setDerived('BTC_TM', {
        p: Math.round(btcUsdP * usdP), chgPct: ((QUOTES.BTC_USD.chgPct || 0) + (QUOTES.USD.chgPct || 0)),
        src: 'formula', srcFa: 'دلاری × دلار', ts: Date.now()
      }, btcUsdLive && usdLive, true);
    }

    /* ---- تاریخچه‌ی BTC برای اسپارک‌لاین ---- */
    var bh = raw('btcHist', SLOW_TTL);
    if (bh && bh.length > 4 && usdP > 0) {
      var key = bh[0].t + '_' + bh[bh.length - 1].t;
      if (key !== btcHistKey) {
        btcHistKey = key;
        HIST.BTC_USD = bh.slice(-48).map(function (pt) { return { t: pt.t, p: Math.round(pt.p) }; });
        HIST.BTC_TM = bh.slice(-48).map(function (pt) { return { t: pt.t, p: Math.round(pt.p * usdP) }; });
      }
    }

    emit('quotes', {});
  }
  var btcHistKey = '';

  function diagCycle() {
    ['USD', 'EUR', 'G18', 'MESGHAL', 'OUNCE_USD', 'EMAMI', 'NIM', 'USDT', 'BTC_USD', 'BTC_TM'].forEach(function (s) {
      var q = QUOTES[s];
      if (q && q.p != null) diag((asset(s) || {}).fa || s, q.live, U.fmtCompact(q.p) + ' ← ' + (q.srcFa || ''));
    });
  }

  /* ============================================================
     شاخص‌های مشتق و زنجیره
     ============================================================ */
  function P(sym) { var q = QUOTES[sym]; return (q && q.p > 0) ? q.p : null; }

  function derived() {
    var out = {};
    var usd = P('USD'), usdt = P('USDT'), eur = P('EUR'), g18 = P('G18'),
        g24 = P('G24') || (g18 ? g18 * CH.G24_K : null),
        oz = P('OUNCE_USD'), emami = P('EMAMI'), bahar = P('BAHAR'), mesghal = P('MESGHAL'),
        btcU = P('BTC_USD'), btcT = P('BTC_TM'), nim = P('NIM'), rob = P('ROB'),
        gerami = P('GERAMI');
    if (usd && usdt) out.usdtPrem = (usdt - usd) / usd * 100;
    if (g24 && emami) {
      out.intrinsicEmami = g24 * CH.EMAMI_G;
      out.bubble = (emami / out.intrinsicEmami - 1) * 100;
    }
    if (g24 && bahar) {
      out.intrinsicBahar = g24 * CH.EMAMI_G;
      out.bubbleBahar = (bahar / out.intrinsicBahar - 1) * 100;
    }
    if (g24 && nim) {
      out.intrinsicNim = g24 * CH.NIM_G;
      out.bubbleNim = (nim / out.intrinsicNim - 1) * 100;
    }
    if (g24 && rob) {
      out.intrinsicRob = g24 * CH.ROB_G;
      out.bubbleRob = (rob / out.intrinsicRob - 1) * 100;
    }
    if (g24 && gerami) {
      out.intrinsicGerami = g24 * CH.GERAMI_G;
      out.bubbleGerami = (gerami / out.intrinsicGerami - 1) * 100;
    }
    if (oz && usd) {
      out.fairG18 = (oz / CH.OUNCE_G) * CH.K18 * usd;
      if (g18) out.goldPrem = (g18 / out.fairG18 - 1) * 100;
      out.ounceTm = oz * usd;
    }
    if (g18 && mesghal) out.mesghalDev = (mesghal / (g18 * CH.MESGHAL_K) - 1) * 100;
    if (eur && usd) out.eurUsdImplied = eur / usd;
    if (btcT && btcU) {
      out.btcImpliedUsd = btcT / btcU;
      if (usd) out.btcUsdGap = (out.btcImpliedUsd / usd - 1) * 100;
    }
    return out;
  }

  function chain() {
    var dv = derived();
    var signal = '', tone = '';
    if (dv.bubble != null && dv.goldPrem != null) {
      if (dv.bubble > 22 && Math.abs(dv.goldPrem) < 4) { signal = 'در زنجیره‌ی طلا، مثقال از سکه ارزنده‌تر است — حباب سکه را نخر.'; tone = 'warn'; }
      else if (dv.goldPrem < -3) { signal = 'طلا زیر ارزش جهانی معامله می‌شود — فرصت ارزشی در مثقال.'; tone = 'good'; }
      else if (dv.bubble > 30) { signal = 'حباب سکه در محدوده‌ی خطر — خرید سکه به تعویق بیفتد.'; tone = 'bad'; }
      else if (Math.abs(dv.goldPrem) <= 3 && dv.bubble >= 8 && dv.bubble <= 22) { signal = 'زنجیره متعادل است — نه مثقال گران است نه سکه ارزان.'; tone = 'neutral'; }
      else { signal = 'زنجیره در حال بازتنظیم است — انحراف‌ها را زیر نظر بگیر.'; tone = 'neutral'; }
    }
    function node(sym, extra) {
      var q = QUOTES[sym];
      if (!q || !(q.p > 0)) return null;
      var o = { p: q.p, chgPct: q.chgPct || 0, srcFa: q.srcFa };
      if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
      return o;
    }
    return {
      ounce: node('OUNCE_USD'),
      usd: node('USD'),
      fairG18: dv.fairG18 || null,
      g18: node('G18', { dev: dv.goldPrem }),
      mesghal: node('MESGHAL', { dev: dv.mesghalDev }),
      intrinsicEmami: dv.intrinsicEmami || null,
      emami: node('EMAMI', { bubble: dv.bubble }),
      usdtPrem: dv.usdtPrem != null ? dv.usdtPrem : null,
      btcGap: dv.btcUsdGap != null ? dv.btcUsdGap : null,
      signal: signal, tone: tone
    };
  }

  /**
   * نبض بازار: پهنا، میانگین تغییر و امتیاز ‎-100..+100
   * اصلاح مهم: دارایی‌های «بی‌تغییر» (بازار بسته/کم‌تحرک) دیگر منفی حساب نمی‌شوند.
   * - ups/downs/flat: تعداد؛ part: سهم دارایی‌های متحرک (مشارکت)
   * - breadth: سهم مثبت‌ها فقط میان متحرک‌ها؛ اثرش در امتیاز با مشارکت وزن می‌خورد
   * - مشتقات (اونس تومانی) شمرده نمی‌شوند تا یک حرکت دوبار حساب نشود
   */
  function mood() {
    var act = CFG.ASSETS.filter(function (a) {
      var q = QUOTES[a.sym];
      return !a.derived && q && q.p > 0 && !q.stale && q.chgPct != null && isFinite(q.chgPct);
    });
    if (!act.length) return { n: 0, ups: 0, downs: 0, flat: 0, part: 0, breadth: 50, avg: 0, score: 0, best: null, worst: null, label: '—', quiet: true };
    var upN = act.filter(function (a) { return QUOTES[a.sym].chgPct > 0.05; }).length;
    var downN = act.filter(function (a) { return QUOTES[a.sym].chgPct < -0.05; }).length;
    var flatN = act.length - upN - downN;
    var movers = upN + downN;
    var part = movers / act.length;
    var breadth = movers ? upN / movers * 100 : 50;
    var sum = act.reduce(function (s, a) { return s + QUOTES[a.sym].chgPct; }, 0);
    var avg = sum / act.length;
    var sorted = act.slice().sort(function (a, b) { return QUOTES[b.sym].chgPct - QUOTES[a.sym].chgPct; });
    var score = U.clamp(avg * 15 + (breadth - 50) * 1.1 * part, -100, 100);
    var label = score >= 50 ? 'طوفانی' : score >= 20 ? 'داغ' : score >= 5 ? 'مثبت' :
      score > -5 ? 'آرام' : score > -20 ? 'منفی' : score > -50 ? 'سرد' : 'یخ‌زده';
    var upsP = Math.round(upN / act.length * 100), downsP = Math.round(downN / act.length * 100);
    return {
      // بی‌تغییر از تفاضل حساب می‌شود تا سه درصدِ نمایشی هیچ‌وقت روی هم ۹۹ یا ۱۰۱ نشود
      n: act.length, ups: upsP, downs: downsP, flat: Math.max(0, 100 - upsP - downsP),
      part: part, breadth: Math.round(breadth),
      quiet: part < 0.35, avg: avg, score: Math.round(score),
      best: sorted[0].sym, worst: sorted[sorted.length - 1].sym, label: label
    };
  }

  function meta(sym) {
    var q = QUOTES[sym];
    if (!q) return null;
    return { ts: q.ts, srcs: q.srcFa, agree: q.agree, stale: q.stale, live: q.live };
  }

  /* ============================================================
     حلقه‌های دریافت
     ============================================================ */
  var fastBusy = false, slowBusy = false, okOnce = false, bootDone = false;

  function safeCall(fn) {
    try {
      var r = fn();
      if (r && typeof r.catch === 'function') return r.catch(function () { return null; });
      return Promise.resolve(r);
    } catch (e) { return Promise.resolve(null); }
  }
  function withCap(promise, ms) {
    return Promise.race([promise, new Promise(function (res) { setTimeout(function () { res('cap'); }, ms); })]);
  }

  function exJob() {
    return Promise.all([safeCall(fetchNobitex), safeCall(fetchWallex)]).then(function (rs) {
      var out = { nb: rs[0], wx: rs[1], bp: null };
      var hasUsdt = (rs[0] && rs[0].usdt) || (rs[1] && rs[1].usdt);
      var hasBtc = (rs[0] && rs[0].btc) || (rs[1] && rs[1].btc);
      if (!hasUsdt || !hasBtc) {
        return safeCall(fetchBitpin).then(function (bp) { out.bp = bp; return out; });
      }
      markIdle('bitpin', 'پوشش با نوبیتکس/والکس — فراخوانی نشد');
      return out;
    });
  }
  function globalJob() {
    return Promise.all([safeCall(fetchCG), safeCall(fetchKraken), safeCall(fetchBinance), safeCall(fetchCoinbase)])
      .then(function (rs) {
        var out = { cg: rs[0], rk: rs[1], bn: rs[2], cb: rs[3] };
        return (out.cg || out.rk || out.bn || out.cb) ? out : null;
      });
  }
  function fxJob() {
    return safeCall(fetchFrankfurter).then(function (f) {
      if (f) { markIdle('erapi', 'پوشش با Frankfurter — فراخوانی نشد'); return f; }
      return safeCall(fetchErapi);
    });
  }

  function tickFast() {
    if (fastBusy) return Promise.resolve(false);
    fastBusy = true;
    emit('cycle', { phase: 'fast', start: true });
    var t0 = Date.now();
    var jobs = [
      ['live', fetchLive], ['tgju', fetchTGJU], ['ex', exJob], ['global', globalJob], ['fx', fxJob]
    ];
    var run = Promise.all(jobs.map(function (pair) {
      return safeCall(pair[1]).then(function (d) { if (d != null) ingest(pair[0], d); return d; });
    }));
    return withCap(run, 32000).then(function () {
      cacheSave(); histSave(); fastBusy = false;
      diagCycle();
      emit('cycle', { phase: 'fast', start: false, ms: Date.now() - t0 });
      var live = CFG.ASSETS.filter(function (a) { return QUOTES[a.sym].live; }).length;
      if (!okOnce && live >= 3) {
        okOnce = true;
        emit('toast', { kind: 'ok', title: 'بازار وصل شد', msg: U.fa(live) + ' کوت زنده فعال است.' });
        try { sinceLastVisit(); } catch (e) {}
      }
      return true;
    }).catch(function () { fastBusy = false; emit('cycle', { phase: 'fast', start: false }); return false; });
  }

  function tickSlow() {
    if (slowBusy) return Promise.resolve(false);
    slowBusy = true;
    emit('cycle', { phase: 'slow', start: true });
    var t0 = Date.now();
    var run = Promise.all([
      safeCall(fetchNavasan).then(function (d) { if (d != null) ingest('navasan', d); return d; }),
      safeCall(fetchBrsFlow).then(function (d) { return d; }),
      // تابلوخوانی: فقط از مرورگرِ داخلِ ایران؛ مهارِ زمانی درونِ خودش (هر یک ساعت)
      safeCall(fetchTablokhani).then(function (d) { return d; }),
      safeCall(fetchBtcHist).then(function (d) { if (d != null) ingest('btcHist', d); return d; }),
      safeCall(fetchHistory)
    ]);
    return withCap(run, 40000).then(function () {
      cacheSave(); histSave(); slowBusy = false;
      emit('cycle', { phase: 'slow', start: false, ms: Date.now() - t0 });
      return true;
    }).catch(function () { slowBusy = false; emit('cycle', { phase: 'slow', start: false }); return false; });
  }

  /* ============================================================
     به‌روزرسانی آنی بورس — مسیر اختصاصی و پیش‌رونده
     ============================================================
     انتشار سرور و TGJU همان لحظه روی صفحه می‌نشینند؛ دو مسیر منطقه‌ای نیز
     با نیت صریح کاربر دوباره امتحان می‌شوند. گزینه‌ی includeRegional=false
     فقط برای محیط تست/شبکه‌ی محدود است و در رابط کاربری استفاده نمی‌شود. */
  var bourseBusy = false;
  function refreshBourse(opt) {
    opt = opt || {};
    if (bourseBusy) return Promise.resolve({ ok: false, busy: true, sources: [], ms: 0, market: market() });
    bourseBusy = true;
    var t0 = Date.now(), hits = [];
    emit('bourseRefresh', { start: true });

    var jobs = [
      safeCall(fetchLive).then(function (d) {
        if (d != null) { ingest('live', d); hits.push('انتشار سرور'); }
        return d;
      }),
      safeCall(fetchTGJU).then(function (d) {
        if (d != null) { ingest('tgju', d); if (tgjuMarket(d.current)) hits.push('TGJU مستقیم'); }
        return d;
      })
    ];
    if (opt.includeRegional !== false) {
      jobs.push(safeCall(function () { return fetchBrsFlow(true); }).then(function (d) { if (d) hits.push('BrsApi'); return d; }));
      jobs.push(safeCall(function () { return fetchTablokhani(true); }).then(function (d) { if (d) hits.push('تابلوخوانی'); return d; }));
    }

    // رابط بیش از ۶٫۵ ثانیه منتظر مسیرهای منطقه‌ای نمی‌ماند؛ درخواست‌های کند
    // در پس‌زمینه ادامه می‌دهند و با رسیدن پاسخ، خودشان رویداد quotes می‌فرستند.
    return withCap(Promise.all(jobs), opt.timeoutMs || 6500).then(function () {
      bourseBusy = false;
      cacheSave();
      var out = { ok: hits.length > 0, busy: false, sources: hits, ms: Date.now() - t0, market: market() };
      emit('bourseRefresh', { start: false, result: out });
      // حتی اگر عدد تغییری نکرده باشد، سن/منبع و وضعیت تلاش باید بازنقاشی شود.
      emit('quotes', { bourseRefresh: true });
      return out;
    }).catch(function () {
      bourseBusy = false;
      var out = { ok: false, busy: false, sources: hits, ms: Date.now() - t0, market: market() };
      emit('bourseRefresh', { start: false, result: out });
      return out;
    });
  }

  /* ============================================================
     تاریخچه‌ی بلندمدت — از انتشارهای سرور (assets/data/history.json)
     recent: نقاط خام ۱۴ روز اخیر، daily: خلاصه‌ی روزانه [day, close, high, low]
     ============================================================ */
  var HISTORY = null;
  var TEHRAN_OFF = 3.5 * 3600000;

  function fetchHistory() {
    return fetchJSON('assets/data/history.json', {
      timeout: 9000,
      validate: function (j) { return j && j.daily && j.recent; }
    }).then(function (r) {
      HISTORY = r.j;
      emit('history', HISTORY);
      return HISTORY;
    }).catch(function () { return null; });
  }

  function dayMs(dayKey) { return Date.parse(dayKey + 'T12:00:00Z') - TEHRAN_OFF; } // ظهر تهران همان روز

  /** آیا تاریخچه برای این نماد وجود دارد؟ چند روز؟ */
  function historyMeta(sym) {
    if (!HISTORY) return { ok: false, days: 0, points: 0, from: null };
    var d = (HISTORY.daily && HISTORY.daily[sym]) || [];
    var r = (HISTORY.recent && HISTORY.recent[sym]) || [];
    return { ok: d.length >= 2, days: d.length, points: r.length, from: d.length ? dayMs(d[0][0]) : null, at: Date.parse(HISTORY.generated_at) || 0 };
  }

  /**
   * سری قیمت برای نمودار: [{t,p}] — بازه بر حسب روز.
   * تا ۱۴ روز از نقاط خام، بیشتر از آن از بسته‌های روزانه؛ قیمت زنده‌ی فعلی همیشه نقطه‌ی آخر است.
   */
  function series(sym, days) {
    days = days || 30;
    var now = Date.now(), from = now - days * 86400000, out = [];
    if (HISTORY) {
      if (days <= 14 && HISTORY.recent && HISTORY.recent[sym]) {
        HISTORY.recent[sym].forEach(function (x) { var t = x[0] * 1000; if (t >= from && x[1] > 0) out.push({ t: t, p: x[1] }); });
      }
      if (out.length < 2 && HISTORY.daily && HISTORY.daily[sym]) {
        out = [];
        HISTORY.daily[sym].forEach(function (x) { var t = dayMs(x[0]); if (t >= from - 86400000 && x[1] > 0) out.push({ t: t, p: x[1], hi: x[2], lo: x[3] }); });
      }
    }
    var q = QUOTES[sym];
    if (q && q.p > 0) {
      var last = out[out.length - 1];
      if (!last || q.ts > last.t + 60000) out.push({ t: q.ts || now, p: q.p, live: true });
      else { last.p = q.p; last.live = true; }
    }
    return out;
  }

  /** درصد تغییر نسبت به «days» روز پیش (null اگر تاریخچه کافی نیست) */
  function changeOver(sym, days) {
    var q = QUOTES[sym];
    if (!HISTORY || !q || !(q.p > 0)) return null;
    var target = Date.now() - days * 86400000, best = null;
    var rec = (HISTORY.recent && HISTORY.recent[sym]) || [];
    for (var i = 0; i < rec.length; i++) { var t = rec[i][0] * 1000; if (t <= target + 3 * 3600000) best = { t: t, p: rec[i][1] }; else break; }
    if (!best) {
      var dl = (HISTORY.daily && HISTORY.daily[sym]) || [];
      for (var j = 0; j < dl.length; j++) { var tt = dayMs(dl[j][0]); if (tt <= target + 12 * 3600000) best = { t: tt, p: dl[j][1] }; else break; }
    }
    if (!best || !(best.p > 0)) return null;
    // اگر قدیمی‌ترین نقطه‌ی موجود بیش از ۱٫۵ روز از هدف جدیدتر است، بازه پوشش داده نشده
    if (best.t > target + 1.5 * 86400000) return null;
    return { pct: (q.p / best.p - 1) * 100, from: best.t, fromP: best.p, days: Math.round((Date.now() - best.t) / 86400000) };
  }

  /** تغییر نسبت به «days» روز پیش؛ اگر تاریخچه کوتاه‌تر است، از قدیمی‌ترین نقطه (حداقل minDays روز) */
  function changeOverAvail(sym, days, minDays) {
    var c = changeOver(sym, days);
    if (c) return c;
    var q = QUOTES[sym];
    if (!HISTORY || !q || !(q.p > 0)) return null;
    var oldest = null;
    var dl = (HISTORY.daily && HISTORY.daily[sym]) || [];
    if (dl.length && dl[0][1] > 0) oldest = { t: dayMs(dl[0][0]), p: dl[0][1] };
    var rec = (HISTORY.recent && HISTORY.recent[sym]) || [];
    if (rec.length && rec[0][1] > 0 && (!oldest || rec[0][0] * 1000 < oldest.t)) oldest = { t: rec[0][0] * 1000, p: rec[0][1] };
    if (!oldest) return null;
    var age = (Date.now() - oldest.t) / 86400000;
    if (age < (minDays || 2)) return null;
    return { pct: (q.p / oldest.p - 1) * 100, from: oldest.t, fromP: oldest.p, days: Math.round(age) };
  }

  /**
   * صدکِ توصیفی «جایگاه در بازه»: چند درصد از نقطه‌های بازه‌ی اخیر، قیمتی ≤ قیمت فعلی داشته‌اند.
   * توصیفی است، نه پیش‌بینی؛ حداقل ۵ نقطه و پوشش زمانی ≥ ۱ روز لازم است وگرنه null.
   */
  function percentile(sym, days) {
    days = days || 90;
    var q = QUOTES[sym];
    if (!HISTORY || !q || !(q.p > 0)) return null;
    var pts = series(sym, days).filter(function (x) { return x.p > 0; });
    if (pts.length < 5) return null;
    var t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    if (t1 - t0 < 86400000) return null;
    var le = 0, mn = Infinity, mx = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i].p;
      if (p <= q.p) le++;
      if (p < mn) mn = p;
      if (p > mx) mx = p;
    }
    var pct = le / pts.length * 100;
    var zone = pct >= 85 ? 'nearHigh' : pct >= 60 ? 'high' : pct <= 15 ? 'nearLow' : pct <= 40 ? 'low' : 'mid';
    return {
      pct: pct, zone: zone, points: pts.length, days: Math.max(1, Math.round((t1 - t0) / 86400000)),
      lo: mn, hi: mx, price: q.p
    };
  }

  /** خلاصه‌ی هفتگی برای حکم: تغییر ۷ روزه‌ی دارایی‌های کلیدی (یا کوتاه‌ترین بازه‌ی موجود، ≥۲ روز) + حباب سکه‌ی آن زمان */
  function weekly() {
    if (!HISTORY) return null;
    var syms = ['USD', 'G18', 'EMAMI', 'USDT', 'BTC_USD', 'OUNCE_USD'];
    var out = { rows: [], days: 0 }, any = false;
    syms.forEach(function (s) {
      var c = changeOverAvail(s, 7, 2);
      if (!c) return;
      any = true;
      out.days = Math.max(out.days, c.days);
      var a = asset(s);
      out.rows.push({ sym: s, fa: a ? a.short : s, pct: c.pct, days: c.days });
    });
    // شاخصِ بورس: سری‌اش روزانه است و کوت ندارد، برای همین جدا حساب می‌شود.
    // نکته: عددِ مبنای مقایسه باید همان شاخصِ «مؤثر»ی باشد که صفحه نشان می‌دهد
    // (اگر کلیدِ TGJU کهنه مانده و مکملِ تازه‌تر است، مخلوط‌کردنِ دو منبع
    // درصدی می‌ساخت که به هیچ‌کدام از دو عددِ نمایش‌داده‌شده نمی‌خورد).
    var effMk = MARKET ? effIndex(MARKET) : null;
    if (effMk && effMk.p > 0) {
      var mo = tseOldest(2);
      if (mo && mo.p > 0) {
        any = true;
        out.days = Math.max(out.days, mo.days);
        out.rows.push({ sym: 'TSE', fa: 'شاخص بورس', pct: (effMk.p / mo.p - 1) * 100, days: mo.days });
      }
    }
    if (!any) return null;
    // حباب سکه‌ی هفته‌ی پیش از سری‌های تاریخی
    var e = changeOverAvail('EMAMI', 7, 2), g24 = changeOverAvail('G24', 7, 2), g18 = changeOverAvail('G18', 7, 2);
    var g24Then = g24 ? g24.fromP : (g18 ? g18.fromP * CH.G24_K : null);
    if (e && g24Then) out.bubbleThen = (e.fromP / (g24Then * CH.EMAMI_G) - 1) * 100;
    var dv = derived();
    if (dv.bubble != null) out.bubbleNow = dv.bubble;
    return out;
  }

  /* ---------------- بوت ماژول ---------------- */
  histLoad();
  var cacheTs = cacheLoad();

  GS.data = {
    quotes: QUOTES,
    quote: quote, asset: asset,
    meta: meta,
    slope: slope,
    hist: function (sym) { return HIST[sym] || []; },
    src: SRC,
    netlog: NETLOG,
    diag: DIAG,
    derived: derived,
    chain: chain,
    mood: mood,
    market: market,
    setMarket: setMarket,
    setMarketIndex: setMarketIndex,
    setMarketFlow: setMarketFlow,
    parseTgjuMarket: tgjuMarket,
    tickFast: tickFast,
    tickSlow: tickSlow,
    refreshBourse: refreshBourse,
    isBourseBusy: function () { return bourseBusy; },
    snapshotLoad: snapshotLoad,
    bootAll: bootAll,
    on: on, emit: emit,
    cacheTs: cacheTs,
    setManualUsd: setManualUsd,
    clearManualUsd: clearManualUsd,
    getManualUsd: manualUsd,
    setNavasanKey: setNavasanKey,
    getNavasanKey: getNavasanKey,
    clearNavasanKey: clearNavasanKey,
    setBrsKey: setBrsKey,
    getBrsKey: getBrsKey,
    clearBrsKey: clearBrsKey,
    fetchBrsFlow: fetchBrsFlow,
    aggregateFlow: aggregateFlow,
    tablokhani: tablokhani,
    fetchTablokhani: fetchTablokhani,
    parseTablokhani: parseTablokhani,
    tkQueueTrend: tkQueueTrend,
    tkSeriesLoad: tkSeriesLoad,
    clearTablokhani: function () { TK_DOC = null; tkAt = 0; try { U.store.del(TK.lsKey); } catch (e) {} },
    clearCache: clearCache,
    liveCount: function () { return CFG.ASSETS.filter(function (a) { return QUOTES[a.sym] && QUOTES[a.sym].live; }).length; },
    okSources: function () { return Object.keys(SRC).filter(function (id) { return SRC[id] && SRC[id].ok && id !== 'snapshot'; }).length; },
    sinceLastVisit: sinceLastVisit,
    history: function () { return HISTORY; },
    historyMeta: historyMeta, series: series, changeOver: changeOver, percentile: percentile, weekly: weekly, fetchHistory: fetchHistory,
    _setHistory: function (h) { HISTORY = h; emit('history', h); },
    isFastBusy: function () { return fastBusy; },
    isSlowBusy: function () { return slowBusy; },
    isBootDone: function () { return bootDone; },
    setBootDone: function () { bootDone = true; },
    _recompute: recompute,
    _ingest: ingest,
    _irDelay: function (ms) { IR_DELAY = ms; },
    _mirrorStagger: function (ms) { MIRROR_STAGGER = ms; },
    _rejects: REJECT,
    _clearRaw: function () { RAW = {}; }
  };
})();
