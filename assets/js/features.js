/* ============================================================
   گرماسنج — features.js (نسل ۳)
   نبض لحظه‌ای، حکم امروز، زنجیره، هیت‌مپ، پول داغ، شبیه‌ساز،
   ترکیب‌ساز، رادار و سلامت داده — همه روی کوت‌های واقعی.
   ============================================================ */
(function () {
  'use strict';
  window.GS = window.GS || {};
  var U = GS.utils;
  function D() { return GS.data; }
  function CFG() { return GS.config; }
  function INFL() { return GS.config.INFLATION.value; }

  /** نبض لحظه‌ای یک دارایی از تغییر امروز + شیب نشست (‎-40..+60) */
  function heatOf(sym) {
    var q = D().quote(sym);
    if (!q || !(q.p > 0) || q.stale) return 0;
    var day = (q.chgPct != null && isFinite(q.chgPct)) ? q.chgPct : 0;
    var sl = D().slope(sym);
    sl = isFinite(sl) ? sl : 0;
    return U.clamp(day * 8 + sl * 5, -40, 60);
  }

  /* ================= رد پول داغ ================= */
  function hotScores() {
    var H = CFG().HOTMONEY;
    return CFG().ASSETS
      .filter(function (a) {
        var q = D().quote(a.sym);
        return q && q.p > 0 && !q.stale && !a.derived;
      })
      .map(function (a) {
        var q = D().quote(a.sym), sl = D().slope(a.sym);
        var day = (q.chgPct != null && isFinite(q.chgPct)) ? q.chgPct : 0;
        sl = isFinite(sl) ? sl : 0;
        var sDay = U.clamp(day / H.dayScale, -1, 1);
        var sSlope = U.clamp(sl / H.slopeScale, -1, 1);
        var score = (H.wDay * sDay + H.wSlope * sSlope) * 100;
        return { a: a, q: q, slope: sl, score: score };
      })
      .sort(function (x, y) { return y.score - x.score; });
  }

  function regimeOf() {
    var m = D().mood();
    if (!m.n) return { key: 'neutral', label: 'در انتظار داده', desc: 'هنوز نبضی ثبت نشده.' };
    if (m.quiet) {
      var ses = U.marketSession();
      return { key: 'neutral', label: 'رژیم کم‌تحرک', desc: (ses.open ? 'اکثر دارایی‌ها امروز بی‌تغییرند؛ ' : 'بازار تهران بسته است؛ ') + 'فقط متحرک‌ها (عمدتاً رمزارز) رتبه‌بندی معناداری دارند.' };
    }
    if (m.score >= 20 && m.breadth >= 60) return { key: 'on', label: 'رژیم ریسک‌پذیر', desc: 'اکثر دارایی‌های متحرک مثبت‌اند؛ پول داغ در چرخش است.' };
    if (m.score <= -20 && m.breadth < 40) return { key: 'off', label: 'رژیم ریسک‌گریز', desc: 'پول به پناهگاه‌ها می‌خزد؛ حفظ قدرت خرید اولویت است.' };
    return { key: 'neutral', label: 'رژیم خنثی / چرخشی', desc: 'بازار تصمیم نگرفته؛ پول بین پناهگاه و ریسک در نوسان است.' };
  }

  function renderHotmoney() {
    var host = U.$('#flowBars');
    if (!host) return;
    var rows = hotScores().slice(0, 10);
    var reg = regimeOf();
    var badge = U.$('#regimeBadge');
    if (badge) {
      badge.className = 'regime ' + reg.key;
      badge.innerHTML = '<b>' + reg.label + '</b><span>' + reg.desc + '</span>';
    }
    var bm = U.$('#breadthMeter');
    if (bm) {
      var m = D().mood();
      bm.innerHTML = '<div class="bm-top"><span>پهنای بازار</span><b>' + U.fa(m.ups) + '٪ مثبت · ' + U.fa(m.downs || 0) + '٪ منفی' + (m.flat ? ' · ' + U.fa(m.flat) + '٪ بی‌تغییر' : '') + '</b></div>' +
        '<div class="bm-track bm-tri"><i class="bm-up" style="width:' + U.clamp(m.ups, 0, 100) + '%"></i><i class="bm-down" style="width:' + U.clamp(m.downs || 0, 0, 100) + '%"></i></div>';
    }
    if (!rows.length) {
      host.innerHTML = '<div class="radar-empty">داده‌ی تازه‌ای برای رتبه‌بندی پول داغ نیست.<br>قیمت‌های کش و اسنپ‌شات فقط برای نمایش‌اند و در امتیاز حساب نمی‌شوند.</div>';
      return;
    }
    var max = Math.max.apply(null, rows.map(function (r) { return Math.abs(r.score); }).concat([1]));
    host.innerHTML = rows.map(function (r, i) {
      var s = r.score, hot = s > 12, cold = s < -12;
      var w = Math.max(4, Math.abs(s) / max * 100);
      var tag = (i === 0 && s > 0) ? 'ورود پول داغ' : (i === rows.length - 1 && s < 0) ? 'خروج / سرد' : (hot ? 'گرم' : cold ? 'سرد' : Math.abs(s) < 1 ? 'بی‌تغییر' : 'خنثی');
      return '<div class="flow-row">' +
        '<div class="fl-name"><b>' + U.esc(r.a.short) + '</b><small>امروز <span dir="ltr">' + U.pct(r.q.chgPct || 0) + '</span>' +
        ' · شیب نشست <span dir="ltr">' + U.pct(r.slope, 1) + '/h</span></small></div>' +
        '<div class="fl-track"><i class="fl-fill ' + (hot ? 'hot' : cold ? 'cold' : '') + '" style="width:' + w + '%"></i></div>' +
        '<div class="fl-val"><b dir="ltr">' + (s >= 0 ? '+' : '−') + U.fa(Math.abs(s).toFixed(0)) + '</b><small>' + tag + '</small></div>' +
        '</div>';
    }).join('');
    var note = U.$('#flowNote');
    if (note && rows.length >= 2) {
      var top = rows[0], low = rows[rows.length - 1];
      if (top.score <= 1 && low.score >= -1) note.innerHTML = 'الان جریان معناداری دیده نمی‌شود؛ اکثر دارایی‌ها بی‌تغییرند. رتبه‌بندی با اولین حرکت واقعی بازسازی می‌شود.';
      else if (low.score >= -1) note.innerHTML = 'الان پول داغ به سمت <b>' + U.esc(top.a.short) + '</b> متمایل است؛ خروج معناداری از هیچ دارایی‌ای ثبت نشده. این رتبه‌بندی هر چرخه با داده‌ی زنده بازسازی می‌شود.';
      else note.innerHTML = 'الان پول داغ به سمت <b>' + U.esc(top.a.short) + '</b> متمایل است و از <b>' + U.esc(low.a.short) +
        '</b> فاصله می‌گیرد. این رتبه‌بندی هر چرخه با داده‌ی زنده بازسازی می‌شود.';
    }
  }

  /* ================= شبیه‌ساز ================= */
  var ASSETS = [
    { id: 'cash', name: 'زیر تشک', sub: 'پول نقد', r: 0 },
    { id: 'dep', name: 'سپرده بانکی', sub: 'سود مرکب', r: 27 },
    { id: 'fund', name: 'صندوق درآمد ثابت', sub: 'بازده مرکب', r: 28.5 },
    { id: 'USD', name: 'دلار', sub: 'بازار آزاد', r: 60 },
    { id: 'EUR', name: 'یورو', sub: 'بازار آزاد', r: 58 },
    { id: 'G18', name: 'طلای ۱۸', sub: 'هر گرم', r: 70 },
    { id: 'EMAMI', name: 'سکه امامی', sub: 'طرح جدید', r: 72 },
    { id: 'BTC_TM', name: 'بیت‌کوین', sub: 'معادل تومانی', r: 120 }
  ];
  var simState = { P: 100000000, t: 3, inf: 42, liveSync: true };

  function simRates() {
    if (!simState.liveSync) return ASSETS;
    return ASSETS.map(function (a) {
      var q = D().quote(a.id);
      if (!q || !(q.p > 0)) return a;
      var nominal = simState.inf + heatOf(a.id) * 0.5;
      return { id: a.id, name: a.name, sub: a.sub + ' · زنده', r: +nominal.toFixed(1) };
    });
  }

  function barHTML(a) {
    return '<div class="bar-row" data-id="' + a.id + '">' +
      '<div class="bar-name"><b>' + U.esc(a.name) + '</b><small>' + U.esc(a.sub) + ' • <span dir="ltr">' + U.fa(a.r) + '٪</span></small></div>' +
      '<div class="bar-track"><i class="bar-fill"></i><i class="bar-guide"></i></div>' +
      '<div class="bar-val"><b class="js-v">۰</b><small class="js-r"></small></div></div>';
  }

  function renderSim() {
    var barsEl = U.$('#simBars');
    if (!barsEl) return;
    var assets = simRates();
    var res = assets.map(function (a) {
      var g = Math.pow(1 + a.r / 100, simState.t) / Math.pow(1 + simState.inf / 100, simState.t);
      return { id: a.id, name: a.name, sub: a.sub, r: a.r, real: simState.P * g, ratio: g };
    }).sort(function (x, y) { return y.real - x.real; });
    var max = (res[0] && res[0].real) || 1;
    var built = barsEl.children.length === res.length;
    if (!built) barsEl.innerHTML = res.map(barHTML).join('');
    res.forEach(function (a, idx) {
      var el = barsEl.querySelector('.bar-row[data-id="' + a.id + '"]');
      if (!el) return;
      // ترتیب رتبه‌ای و برچسب نرخ همیشه با وضعیت فعلی (همگام/پایه، تورم، افق) هم‌خوان می‌ماند
      if (barsEl.children[idx] !== el) barsEl.insertBefore(el, barsEl.children[idx] || null);
      var lbl = el.querySelector('.bar-name small');
      if (lbl) {
        var lblTxt = U.esc(a.sub) + ' • <span dir="ltr">' + U.fa(a.r) + '٪</span>';
        if (lbl.innerHTML !== lblTxt) lbl.innerHTML = lblTxt;
      }
      var fill = el.querySelector('.bar-fill'), g = el.querySelector('.bar-guide');
      fill.style.width = Math.max(0, a.real / max * 100) + '%';
      fill.style.background = U.tempColor(a.r - simState.inf);
      g.style.right = U.clamp(simState.P / max * 100, 0, 99) + '%';
      U.animateNum(el.querySelector('.js-v'), a.real, U.fmtMoney);
      el.querySelector('.js-r').innerHTML = '<span dir="ltr">' + U.fa(Math.round(a.ratio * 100)) + '٪</span> سرمایه‌ی اولیه';
    });
    var best = res[0], worst = res[res.length - 1];
    U.$('#simReport').innerHTML =
      '<div class="rp"><span class="rp-k" style="color:' + U.tempColor(best.r - simState.inf) + '">گرم‌ترین سرنوشت</span><b>' + U.esc(best.name) + ' — ' + U.fmtMoney(best.real) + ' تومان</b><small>یعنی ' + U.fa(best.ratio.toFixed(2)) + ' برابر قدرت خرید امروز</small></div>' +
      '<div class="rp"><span class="rp-k" style="color:' + U.tempColor(worst.r - simState.inf) + '">سردترین سرنوشت</span><b>' + U.esc(worst.name) + ' — ' + U.fmtMoney(worst.real) + ' تومان</b><small>فقط <span dir="ltr">' + U.fa(Math.round(worst.ratio * 100)) + '٪</span> سرمایه‌ی اولیه باقی می‌ماند</small></div>' +
      '<div class="rp"><span class="rp-k">شکاف گرمایی</span><b>' + U.fa((best.ratio / worst.ratio).toFixed(1)) + ' برابر تفاوت</b><small>بین انتخاب درست و اشتباه، فقط ' + U.fa(simState.t) + ' سال فاصله است</small></div>';
    U.$('#simTitleAmt').textContent = simState.P >= 1e6 ? U.fmtMoney(simState.P) : 'پولِ';
    U.$('#simTitleYears').textContent = U.fa(simState.t);
  }

  function initSim() {
    if (!U.$('#simBars')) return;
    simState.inf = INFL();
    var out = U.$('#simInflOut');
    if (out) out.textContent = U.fa(simState.inf) + '٪';
    var inflIn = U.$('#simInflation');
    if (inflIn) { inflIn.value = simState.inf; paintRange(inflIn); }
    renderSim();
    var amountIn = U.$('#simAmount');
    if (amountIn) amountIn.addEventListener('input', function () {
      var n = +U.toEn(amountIn.value);
      simState.P = n > 0 ? Math.min(n, 1e13) : 0;
      amountIn.value = n > 0 ? U.fmt(n) : '';
      U.$$('#sim .chip[data-v]').forEach(function (ch) { ch.classList.toggle('on', +ch.dataset.v === simState.P); });
      renderSim();
    });
    U.$$('#sim .chip[data-v]').forEach(function (ch) {
      ch.addEventListener('click', function () {
        simState.P = +ch.dataset.v;
        if (amountIn) amountIn.value = U.fmt(simState.P);
        U.$$('#sim .chip[data-v]').forEach(function (c) { c.classList.toggle('on', c === ch); });
        renderSim();
      });
    });
    var yearsIn = U.$('#simYears');
    if (yearsIn) {
      paintRange(yearsIn);
      yearsIn.addEventListener('input', function () {
        simState.t = +yearsIn.value;
        U.$('#simYearsOut').textContent = U.fa(simState.t) + ' سال';
        paintRange(yearsIn); renderSim();
      });
    }
    if (inflIn) inflIn.addEventListener('input', function () {
      simState.inf = +inflIn.value;
      U.$('#simInflOut').textContent = U.fa(simState.inf) + '٪';
      paintRange(inflIn); renderSim();
    });
    var sync = U.$('#simSync');
    if (sync) sync.addEventListener('click', function () {
      simState.liveSync = !simState.liveSync;
      sync.classList.toggle('on', simState.liveSync);
      sync.setAttribute('aria-pressed', simState.liveSync ? 'true' : 'false');
      sync.innerHTML = simState.liveSync ? 'همگام با نبض زنده: روشن' : 'همگام با نبض زنده: خاموش';
      renderSim();
    });
  }

  function paintRange(r) {
    var p = (r.value - r.min) / (r.max - r.min) * 100;
    r.style.background = 'linear-gradient(to left, var(--gold) 0 ' + p + '%, var(--track) ' + p + '% 100%)';
  }

  /* ================= ترکیب‌ساز هوشمند ================= */
  var P_ASSETS = [
    { id: 'cash', sym: null, base: -18, name: 'نقد', role: 'پل هزینه‌های پیش‌رو', color: '#8B949C' },
    { id: 'fixed', sym: null, base: -4, name: 'صندوق درآمد ثابت', role: 'ترمز امن پرتفوی', color: '#4E8F8B' },
    { id: 'stock', sym: null, base: 6, name: 'بورس / صندوق شاخصی', role: 'موتور رشد تولیدی با سیگنال زنده', color: '#3ECF8E' },
    { id: 'gold', sym: 'G18', base: 8, name: 'طلای ۱۸ / صندوق طلا', role: 'هسته‌ی ضدتورمی', color: '#E3A93C' },
    { id: 'coin', sym: 'EMAMI', base: 10, name: 'سکه (حجم کم)', role: 'پناهگاه داغ با حباب', color: '#D97E32' },
    { id: 'eur', sym: 'EUR', base: 2, name: 'یورو', role: 'تنوع ارزی', color: '#7E97A3' },
    { id: 'usd', sym: 'USD', base: 4, name: 'دلار', role: 'بیمه‌ی ارزی', color: '#6E9B6B' },
    { id: 'btc', sym: 'BTC_TM', base: 14, name: 'رمزارز', role: 'بیشترین حرارت، بیشترین نوسان', color: '#F2662F' }
  ];
  var segMap = {};
  var DONUT_C = 2 * Math.PI * 74;
  var mixState = { amount: 100000000, weights: null, pulse: null };

  /**
   * نبض اختصاصی بورس برای ترکیب‌ساز؛ فقط شاخص کافی نیست. پهنا، جریان پول،
   * نسبت سرانه و ارزش صف‌ها هم‌جهت می‌شوند و هر کدام سقف اثر دارد تا یک
   * فیلدِ پرت نتواند وزن سبد را به‌تنهایی جابه‌جا کند.
   */
  function boursePulse() {
    var mk = null;
    try { mk = D().market ? D().market() : null; } catch (e) { mk = null; }
    if (!mk || !(mk.p > 0)) return { score: 0, reliable: false, label: 'بدون داده', reasons: ['شاخص بورس هنوز نرسیده'] };
    var score = 0, reasons = [], n = 0;
    if (mk.chgPct != null && isFinite(mk.chgPct)) {
      score += U.clamp(mk.chgPct * 12, -28, 28); n++;
      reasons.push('شاخص ' + U.pct(mk.chgPct, 1));
    }
    // مکملِ دیروز می‌تواند برای نمایش/شناسنامه بماند، اما امروز را امتیاز نمی‌دهد.
    var bt = mk.btSameSession ? mk.bt : null;
    if (bt && bt.breadth && bt.breadth.posPct != null) {
      score += U.clamp((bt.breadth.posPct - 50) * 0.7, -24, 24); n++;
      reasons.push('پهنا ' + U.fa(Math.round(bt.breadth.posPct)) + '٪');
    }
    if (mk.flowSameSession && mk.flowRatio != null && isFinite(mk.flowRatio)) {
      score += U.clamp(mk.flowRatio * 40, -12, 12); n++;
      reasons.push((mk.flowRatio >= 0 ? 'ورود' : 'خروج') + ' پول خرد');
    } else if (mk.flow && !mk.flowSameSession) {
      reasons.push('جریانِ خردِ ناهم‌جلسه/نامعلوم کنار گذاشته شد');
    }
    if (mk.bt && !mk.btSameSession) reasons.push('مکملِ بورس‌تریدرِ ناهم‌جلسه/نامعلوم کنار گذاشته شد');
    if (bt && bt.perCapita && bt.perCapita.buy > 0 && bt.perCapita.sell > 0) {
      var pc = bt.perCapita.buy / bt.perCapita.sell;
      score += U.clamp((pc - 1) * 20, -12, 12); n++;
      reasons.push('قدرت خریدار ' + U.fa(pc.toFixed(2)) + '×');
    }
    if (bt && bt.queue && bt.queue.buyShare != null) {
      score += U.clamp((bt.queue.buyShare - 0.5) * 30, -9, 9); n++;
      reasons.push('سهم صف خرید ' + U.fa(Math.round(bt.queue.buyShare * 100)) + '٪');
    }
    score = Math.round(U.clamp(score, -60, 60));
    var reliable = !mk.stale && n >= 2;
    if (!reliable) score = 0; // داده‌ی ناکافی وزن را نمی‌چرخاند؛ فقط وزن پایه می‌ماند
    var label = !reliable ? 'داده ناکافی' : score >= 18 ? 'مثبت' : score <= -18 ? 'دفاعی' : 'خنثی';
    return { score: score, reliable: reliable, label: label, reasons: reasons, ts: mk.ts, n: n };
  }

  function pHeat(p) {
    if (p.id === 'stock') return boursePulse().score;
    if (!p.sym) return p.base;
    var q = D().quote(p.sym);
    if (!q || !(q.p > 0) || q.stale) return p.base;
    return p.base * 0.5 + heatOf(p.sym) * 0.5;
  }

  function initDonut() {
    var svg = U.$('#mixDonut');
    if (!svg || svg.children.length) return;
    var NS = 'http://www.w3.org/2000/svg';
    var g = document.createElementNS(NS, 'g');
    g.setAttribute('transform', 'rotate(-90 100 100)');
    var base = document.createElementNS(NS, 'circle');
    base.setAttribute('cx', 100); base.setAttribute('cy', 100); base.setAttribute('r', 74);
    base.setAttribute('fill', 'none'); base.setAttribute('stroke', '#22282E'); base.setAttribute('stroke-width', 27);
    g.appendChild(base);
    P_ASSETS.forEach(function (a) {
      var cir = document.createElementNS(NS, 'circle');
      cir.setAttribute('cx', 100); cir.setAttribute('cy', 100); cir.setAttribute('r', 74);
      cir.setAttribute('fill', 'none'); cir.setAttribute('stroke', a.color); cir.setAttribute('stroke-width', 27);
      cir.setAttribute('class', 'seg-c');
      cir.style.strokeDasharray = '0 ' + DONUT_C;
      g.appendChild(cir); segMap[a.id] = cir;
    });
    svg.appendChild(g);
    U.$('#mixLegend').innerHTML = P_ASSETS.map(function (a) {
      return '<div class="lg-row" data-id="' + a.id + '">' +
        '<span class="lg-sw" style="background:' + a.color + '"></span>' +
        '<span class="lg-n"><b>' + U.esc(a.name) + '</b><small>' + U.esc(a.role) + '</small></span>' +
        '<span class="lg-p"><b class="js-w">۰٪</b><small class="js-a">—</small></span></div>';
    }).join('');
  }

  function profileVal(n) {
    var el = document.querySelector('input[name=' + n + ']:checked');
    return el ? +el.value : 2;
  }

  function computeWeights(rk, hz, lq) {
    var risky = (rk - 1) / 2, long = (hz - 1) / 2, liqNeed = (3 - lq) / 2;
    var w = {
      cash: 14 - risky * 5 - long * 4 + liqNeed * 11,
      fixed: 26 - risky * 10 - long * 8 + liqNeed * 9,
      // بورس هیچ‌وقت صفر نمی‌شود: از ۲٪ برای محافظه‌کارِ کوتاه‌مدت تا حدود
      // ۳۰٪ برای جسورِ بلندمدت، پیش از چرخشِ داده‌های زنده.
      stock: 6 + risky * 14 + long * 10 - liqNeed * 4,
      gold: 30 + long * 3 - liqNeed * 4,
      coin: 8 - risky * 2,
      eur: 4,
      usd: 12 - long * 3,
      btc: 2 + risky * 14 + long * 7
    };
    // چرخش رژیمی از نبض زنده
    var m = D().mood();
    var tilt = U.clamp(m.score / 60, -1, 1);
    var riskBias = risky - 0.5;
    var k = tilt * (0.5 + Math.abs(riskBias));
    if (k > 0) {
      var hot = hotScores().slice(0, 2).map(function (r) { return r.a.sym; });
      var move = Math.min(10, 6 * k);
      w.cash = Math.max(2, w.cash - move * 0.5);
      w.fixed = Math.max(4, w.fixed - move * 0.5);
      hot.forEach(function (sym) {
        var key = sym === 'BTC_TM' || sym === 'BTC_USD' || sym === 'USDT' ? 'btc' :
          sym === 'EUR' ? 'eur' : sym === 'USD' ? 'usd' :
          (sym === 'G18' || sym === 'G24' || sym === 'MESGHAL' || sym === 'OUNCE_TM') ? 'gold' :
          (sym === 'EMAMI' || sym === 'BAHAR' || sym === 'NIM' || sym === 'ROB' || sym === 'GERAMI') ? 'coin' : null;
        if (key && w[key] != null) w[key] += move / hot.length;
      });
    } else if (k < 0) {
      var cold = Math.min(12, -7 * k);
      w.btc = Math.max(0, w.btc - cold * 0.5);
      w.coin = Math.max(2, w.coin - cold * 0.3);
      w.usd = Math.max(2, w.usd - cold * 0.2);
      w.fixed += cold * 0.55;
      w.gold += cold * 0.45;
    }

    // چرخش مستقل بورس: نبض عمومی ارز/طلا نباید به‌جای وضعیت خودِ سهام تصمیم
    // بگیرد. حداکثر جابه‌جایی محدود و از/به نقد و درآمد ثابت تأمین می‌شود.
    var bp = boursePulse();
    if (bp.reliable && bp.score !== 0) {
      var stockMove = U.clamp(bp.score / 60 * (5 + risky * 5 + long * 2), -9, 10);
      w.stock = Math.max(2, w.stock + stockMove);
      if (stockMove > 0) {
        w.cash = Math.max(2, w.cash - stockMove * 0.35);
        w.fixed = Math.max(4, w.fixed - stockMove * 0.65);
      } else {
        w.cash += -stockMove * 0.3;
        w.fixed += -stockMove * 0.7;
      }
    }
    Object.keys(w).forEach(function (key) { w[key] = U.clamp(w[key], 0, 45); });
    var s = Object.keys(w).reduce(function (a, b) { return a + w[b]; }, 0) || 1;
    Object.keys(w).forEach(function (key) { w[key] = w[key] / s * 100; });
    return { w: w, tilt: tilt, bourse: bp };
  }

  function renderMix() {
    if (!U.$('#mixDonut')) return;
    initDonut();
    var rk = profileVal('rk'), hz = profileVal('hz'), lq = profileVal('lq');
    var out = computeWeights(rk, hz, lq), w = out.w;
    mixState.weights = w;
    mixState.pulse = out.bourse;
    var acc = 0;
    P_ASSETS.forEach(function (a) {
      var len = DONUT_C * w[a.id] / 100;
      segMap[a.id].style.strokeDasharray = len + ' ' + (DONUT_C - len);
      segMap[a.id].style.strokeDashoffset = -acc;
      acc += len;
      var row = document.querySelector('.lg-row[data-id="' + a.id + '"]');
      if (row) {
        row.classList.toggle('off', w[a.id] < 1);
        U.animateNum(row.querySelector('.js-w'), w[a.id], function (v) { return U.fa(v.toFixed(1)) + '٪'; }, 500);
        var amountEl = row.querySelector('.js-a');
        if (amountEl) amountEl.textContent = mixState.amount > 0 ? U.fmtMoney(mixState.amount * w[a.id] / 100) + ' تومان' : 'مبلغ وارد نشده';
      }
    });
    var mixT = P_ASSETS.reduce(function (s, a) { return s + w[a.id] * pHeat(a); }, 0) / 100;
    var tEl = U.$('#mixTemp');
    tEl.textContent = (mixT >= 0 ? '+' : '−') + U.fa(Math.abs(mixT).toFixed(0)) + '°';
    tEl.style.color = U.tempColor(mixT);
    U.$('#mixName').textContent = ['محافظه‌کار', 'متعادل', 'جسور'][rk - 1] + ' • ' + ['کوتاه‌مدت', 'میان‌مدت', 'بلندمدت'][hz - 1];
    var m = D().mood(), diff = mixT - m.score / 4, vs = U.$('#mixVs');
    vs.textContent = 'نبض بازار ' + (m.score >= 0 ? '+' : '−') + U.fa(Math.abs(m.score).toFixed(0)) + ' (' + m.label + ')';
    vs.style.color = U.tempColor(mixT);
    vs.style.borderColor = U.tempRGBA(mixT, 0.4);
    void diff;
    var why = U.$('#mixWhy');
    if (why) {
      var hot = hotScores().slice(0, 2).map(function (r) { return r.a.short; }).join(' و ');
      var tiltTxt = out.tilt > 0.25 ? 'چون بازار داغ است، وزن موتورهای رشد بیشتر شد' :
        out.tilt < -0.25 ? 'چون بازار سرد است، وزن امن‌ها (طلا و درآمد ثابت) بیشتر شد' :
        'رژیم بازار خنثی است؛ ترکیب نزدیک به پروفایل پایه‌ی توست';
      var stockTxt = out.bourse.reliable ?
        ' سهم بورس هم با نبض ' + out.bourse.label + ' خودش روی ' + U.fa(w.stock.toFixed(1)) + '٪ تنظیم شد.' :
        ' برای بورس داده‌ی کافی نیست؛ وزن پایه‌ی پروفایل بدون حدس حفظ شد.';
      why.innerHTML = 'چرا این ترکیب؟ ' + tiltTxt + (hot ? ' — الان پول داغ در <b>' + U.esc(hot) + '</b> می‌چرخد.' : '.') + stockTxt;
    }
    var stockSignal = U.$('#mixStockSignal');
    if (stockSignal) {
      var bp = out.bourse;
      var tone = !bp.reliable ? '' : bp.score >= 18 ? 'hot' : bp.score <= -18 ? 'cold' : '';
      stockSignal.className = 'mix-stock-signal ' + tone;
      stockSignal.innerHTML = '<b>سیگنال بورس: ' + U.esc(bp.label) + (bp.reliable ? ' (' + (bp.score >= 0 ? '+' : '−') + U.fa(Math.abs(bp.score)) + ')' : '') + '</b><br>' +
        U.esc(bp.reasons.length ? bp.reasons.join(' · ') : 'تا رسیدن حداقل دو مؤلفه‌ی معتبر، وزن بورس فقط از پروفایل تو می‌آید.');
    }
    var risk = U.$('#mixRisk');
    if (risk) {
      var riskScore = U.clamp((w.btc * 1 + w.stock * 0.65 + w.coin * 0.6 + w.usd * 0.4 + w.eur * 0.3) / 55 * 10, 1, 10);
      risk.innerHTML = '<span>ریسک پرتفوی</span><b>' + U.fa(riskScore.toFixed(0)) + ' از ۱۰</b>' +
        '<div class="risk-track"><i style="width:' + (riskScore * 10) + '%"></i></div>';
    }
    var total = U.$('#mixTotal');
    if (total) total.textContent = mixState.amount > 0 ? 'جمع برنامه: ' + U.fmt(mixState.amount) + ' تومان · ' + U.fa(P_ASSETS.length) + ' بخش' : 'برای دیدن مبلغ هر بخش، سرمایه را وارد کن.';
  }

  var LS_MIX_AMOUNT = 'garmasanj_mix_amount_v1';
  function mixSummaryText() {
    if (!mixState.weights) renderMix();
    var w = mixState.weights || {};
    var lines = ['گرماسنج — برنامه‌ی تخصیص پرتفوی', 'سرمایه: ' + U.fmt(mixState.amount) + ' تومان'];
    P_ASSETS.forEach(function (a) {
      if (w[a.id] == null) return;
      lines.push('• ' + a.name + ': ' + U.fa(w[a.id].toFixed(1)) + '٪ — ' + U.fmt(Math.round(mixState.amount * w[a.id] / 100)) + ' تومان');
    });
    if (mixState.pulse) lines.push('سیگنال بورس: ' + mixState.pulse.label + (mixState.pulse.reliable ? ' (' + (mixState.pulse.score >= 0 ? '+' : '−') + U.fa(Math.abs(mixState.pulse.score)) + ')' : ''));
    lines.push('آموزشی است، نه توصیه‌ی خرید یا فروش.');
    return lines.join('\n');
  }

  function initMix() {
    if (!U.$('#mixDonut')) return;
    U.$$('input[name=rk],input[name=hz],input[name=lq]').forEach(function (r) {
      r.addEventListener('change', renderMix);
    });
    var amount = U.$('#mixAmount');
    var saved = +U.store.get(LS_MIX_AMOUNT, mixState.amount);
    if (saved > 0 && saved <= 1e15) mixState.amount = Math.round(saved);
    if (amount) {
      amount.value = U.fmt(mixState.amount);
      amount.addEventListener('input', function () {
        var n = +U.toEn(amount.value || '');
        mixState.amount = n > 0 ? Math.min(Math.round(n), 1e15) : 0;
        if (n > 0) amount.value = U.fmt(mixState.amount);
        U.store.set(LS_MIX_AMOUNT, mixState.amount);
        renderMix();
      });
    }
    var copy = U.$('#mixCopyBtn');
    if (copy) copy.addEventListener('click', function () {
      U.copyText(mixSummaryText()).then(function (ok) {
        if (ok) GS.ui.toast('ok', 'برنامه‌ی تخصیص کپی شد', 'وزن و مبلغ هر ' + U.fa(P_ASSETS.length) + ' بخش آماده‌ی ارسال است.');
        else GS.ui.toast('warn', 'کپی ممکن نشد', 'مرورگر اجازه‌ی دسترسی به کلیپ‌بورد نداد.');
      });
    });
    renderMix();
  }

  /* ================= رادار قیمت ================= */
  var ALERTS = [];
  var LS_ALERTS = 'garmasanj_alerts_v6';
  var OLD_ID_MAP = { usd: 'USD', eur: 'EUR', usdt: 'USDT', coin: 'EMAMI', gold: 'G18', btc: 'BTC_TM', tse: null, fund: null };

  var LS_RPREF = 'garmasanj_radar_prefs_v1';
  var RPREF = { repeat: false, sound: false };
  var REARM_BAND = 0.003; // ۰٫۳٪ آن‌سوی هدف → دوباره مسلح
  function prefsLoad() {
    var p = U.store.get(LS_RPREF, null);
    if (p && typeof p === 'object') RPREF = { repeat: !!p.repeat, sound: !!p.sound };
    var r = U.$('#radarRepeat'), so = U.$('#radarSound');
    if (r) r.checked = RPREF.repeat;
    if (so) so.checked = RPREF.sound;
  }
  function prefsSave() { U.store.set(LS_RPREF, RPREF); }

  function alertsLoad() {
    ALERTS.length = 0;
    var a = U.store.get(LS_ALERTS, []);
    if (Array.isArray(a)) a.forEach(function (x) {
      if (!x || !(x.target > 0)) return;
      var sym = x.s || OLD_ID_MAP[x.m];
      if (!sym || !D().asset(sym)) return;
      ALERTS.push({ s: sym, target: x.target, dir: x.dir || null, done: !!x.done, at: x.at || 0,
        repeat: !!x.repeat, armed: x.armed !== false, hits: x.hits || 0, lastHit: x.lastHit || 0 });
    });
  }
  function alertsSave() { U.store.set(LS_ALERTS, ALERTS); }

  /* صدا (WebAudio) — فقط با اجازه‌ی صریح کاربر؛ کانتکست در یک ژست کاربر ساخته می‌شود */
  var audioCtx = null;
  function ensureAudio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended' && audioCtx.resume) audioCtx.resume().catch(function () {});
      return audioCtx;
    } catch (e) { return null; }
  }
  function beep() {
    var ctx = ensureAudio();
    if (!ctx) return false;
    try {
      [[880, 0, 0.12], [1175, 0.16, 0.18]].forEach(function (n) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = n[0];
        g.gain.setValueAtTime(0.0001, ctx.currentTime + n[1]);
        g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + n[1] + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + n[1] + n[2]);
        o.connect(g); g.connect(ctx.destination);
        o.start(ctx.currentTime + n[1]); o.stop(ctx.currentTime + n[1] + n[2] + 0.02);
      });
      return true;
    } catch (e) { return false; }
  }
  function buzz() {
    try { if (navigator.vibrate) return !!navigator.vibrate([180, 90, 180]); } catch (e) {}
    return false;
  }
  /** اعلام فعال‌شدن رادار: توست + اعلان مرورگر + (اختیاری) صدا و لرزش */
  function announceHit(a, al) {
    GS.ui.toast('ok', 'رادار فعال شد', 'قیمت ' + a.fa + ' از ' + U.fmt(al.target) + ' گذشت — وقت تصمیمه.' + (al.repeat ? ' (تکرارشونده — با برگشت قیمت دوباره مسلح می‌شود)' : ''));
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('گرماسنج — رادار فعال شد', { body: a.fa + ' از ' + U.fmt(al.target) + ' گذشت.', tag: 'radar-' + al.s + '-' + al.target });
      }
    } catch (e) {}
    if (RPREF.sound) { beep(); buzz(); }
  }

  function initRadar() {
    var sel = U.$('#radarMarket');
    if (!sel) return;
    alertsLoad();
    sel.innerHTML = CFG().ASSETS.filter(function (a) { return !a.derived; })
      .map(function (a) { return '<option value="' + a.sym + '">' + U.esc(a.fa) + ' (' + U.esc(a.unit) + ')</option>'; }).join('');
    U.$$('.quick .chip').forEach(function (b) {
      b.addEventListener('click', function () {
        var q = D().quote(sel.value);
        if (q && q.p) U.$('#radarTarget').value = U.fmt(Math.round(q.p * (1 + (+b.dataset.rel))));
      });
    });
    prefsLoad();
    initRadarNotify();
    var rp = U.$('#radarRepeat'), so = U.$('#radarSound');
    if (rp) rp.addEventListener('change', function () { RPREF.repeat = rp.checked; prefsSave(); });
    if (so) so.addEventListener('change', function () {
      RPREF.sound = so.checked; prefsSave();
      if (so.checked) { // ژست کاربر: کانتکست صدا همین‌جا باز می‌شود و یک نمونه پخش می‌کنیم
        var ok = beep(); buzz();
        GS.ui.toast('info', 'صدا و لرزش روشن شد', ok ? 'همین صدا هنگام فعال‌شدن رادار پخش می‌شود.' : 'مرورگر اجازه‌ی پخش صدا نداد؛ لرزش (در موبایل) فعال است.');
      }
    });
    U.$('#radarAdd').addEventListener('click', function () {
      var a = D().asset(sel.value), q = D().quote(sel.value);
      if (!a) { GS.ui.toast('warn', 'دارایی نامعتبر', 'یک دارایی از فهرست انتخاب کن.'); return; }
      var t = +U.toEn(U.$('#radarTarget').value);
      if (!(t > 0)) { GS.ui.toast('warn', 'هدف نامعتبر', 'قیمت هدف را یک عدد درست وارد کن.'); return; }
      if (q && q.p > 0 && Math.abs(t - q.p) / q.p < 0.0005) { GS.ui.toast('warn', 'هدف برابر قیمت فعلی است', 'هدفی کمی بالاتر یا پایین‌تر از قیمت الان بگذار.'); return; }
      var dup = ALERTS.some(function (x) { return !x.done && x.s === a.sym && x.target === Math.round(t); });
      if (dup) { GS.ui.toast('info', 'رادار تکراری', 'همین هدف قبلاً برای «' + a.fa + '» ثبت شده.'); return; }
      // اگر هنوز قیمتی نداریم، جهت را در اولین داده تعیین می‌کنیم (نه کورکورانه «پایین»)
      var dir = (q && q.p > 0) ? (t > q.p ? 'up' : 'down') : null;
      ALERTS.push({ s: a.sym, target: Math.round(t), dir: dir, done: false, at: Date.now(), repeat: RPREF.repeat, armed: true, hits: 0, lastHit: 0 });
      U.$('#radarTarget').value = '';
      alertsSave(); renderRadars();
      askNotify(); // اجازه‌ی اعلان فقط وقتی کاربر واقعاً رادار می‌خواهد (نه با اولین کلیک روی صفحه)
      if (RPREF.sound) ensureAudio(); // ژست کاربر → کانتکست صدا برای بعد آماده می‌شود
      GS.ui.toast('ok', 'رادار ثبت شد', '«' + a.fa + '» زیر پایش است — هدف: ' + U.fmt(t) + ' ' + a.unit + (RPREF.repeat ? ' (تکرارشونده)' : '') + '.');
    });
    U.$('#radarItems').addEventListener('click', function (e) {
      var x = e.target.closest('.ri-x');
      if (!x) return;
      var al = ALERTS[+x.dataset.i];
      var name = al ? (D().asset(al.s) || {}).fa : '';
      ALERTS.splice(+x.dataset.i, 1);
      alertsSave(); renderRadars();
      GS.ui.toast('info', 'رادار حذف شد', 'پایش «' + name + '» متوقف شد.');
    });
    renderRadars();
  }

  function renderRadars() {
    var items = U.$('#radarItems'), empty = U.$('#radarEmpty');
    if (!items) return;
    empty.style.display = ALERTS.length ? 'none' : 'block';
    items.innerHTML = ALERTS.map(function (al, i) {
      var a = D().asset(al.s), q = a ? D().quote(al.s) : null;
      if (!a) return '';
      var gap = (q && q.p) ? (al.target - q.p) / q.p * 100 : null;
      var dirTxt = al.dir === 'up' ? '↑ صعود به' : al.dir === 'down' ? '↓ نزول به' : 'هدف:';
      var waiting = al.repeat && !al.armed && !al.done;
      var state = al.done ? '<svg class="ic s14"><use href="#i-check"/></svg> فعال شد' :
        waiting ? '<i class="w-dot"></i> منتظر برگشت قیمت' : '<i class="w-dot"></i> در حال پایش';
      var detail = al.done ? 'عبور از هدف رخ داد' + (al.lastHit ? ' (' + U.relLabel(al.lastHit) + ')' : '') :
        waiting ? 'فعال شد؛ وقتی قیمت ' + U.fa((REARM_BAND * 100).toFixed(1)) + '٪ آن‌سوی هدف برگردد دوباره مسلح می‌شود' :
        (gap != null ? 'فاصله تا هدف: ' + U.fa(Math.abs(gap).toFixed(2)) + '٪' : 'منتظر اولین داده');
      var tags = (al.repeat ? '<em class="ri-tag">تکرارشونده' + (al.hits ? ' · ' + U.fa(al.hits) + ' بار' : '') + '</em>' : '');
      return '<div class="r-item ' + (al.done ? 'hit' : '') + (waiting ? ' wait' : '') + '">' +
        '<svg class="ic s18 ri-ic"><use href="#i-bell"/></svg>' +
        '<div class="ri-mid"><b>' + U.esc(a.fa) + tags + '</b><small>' + dirTxt + ' <span dir="ltr">' + U.fmt(al.target) + '</span> — ' + detail + '</small></div>' +
        '<span class="ri-state ' + (al.done ? 'hit' : '') + '">' + state + '</span>' +
        '<button class="ri-x" data-i="' + i + '" aria-label="حذف رادار"><svg class="ic s14"><use href="#i-x"/></svg></button></div>';
    }).join('');
  }

  function checkRadars() {
    var changed = false;
    ALERTS.forEach(function (al) {
      if (al.done) return;
      var a = D().asset(al.s), q = a ? D().quote(al.s) : null;
      if (!q || !(q.p > 0)) return;
      if (!al.dir) { al.dir = al.target > q.p ? 'up' : 'down'; changed = true; return; } // جهت با اولین قیمت واقعی
      if (al.repeat && al.armed === false) {
        // بازآرم: قیمت باید ۰٫۳٪ به آن‌سوی هدف برگردد (هیسترزیس؛ جلوی پینگ‌پنگ را می‌گیرد)
        var back = al.dir === 'up' ? q.p <= al.target * (1 - REARM_BAND) : q.p >= al.target * (1 + REARM_BAND);
        if (back) { al.armed = true; changed = true; }
        return;
      }
      var hit = al.dir === 'up' ? q.p >= al.target : q.p <= al.target;
      if (hit) {
        changed = true;
        al.hits = (al.hits || 0) + 1; al.lastHit = Date.now();
        if (al.repeat) al.armed = false; else al.done = true;
        announceHit(a, al);
      }
    });
    if (changed) { alertsSave(); renderRadars(); }
    else if (ALERTS.length) renderRadars();
  }

  /**
   * اجازه‌ی اعلان مرورگر — هم از مسیر ثبتِ رادار صدا زده می‌شود و هم از دکمه‌ی
   * اختصاصیِ کنارِ فرمِ رادار (کاربری که می‌خواهد از قبل مطمئن شود).
   * خروجی: Promise با وضعیت نهایی ('granted' | 'denied' | 'default' | 'unsupported').
   */
  function askNotify() {
    try {
      if (!('Notification' in window)) return Promise.resolve('unsupported');
      if (Notification.permission !== 'default') return Promise.resolve(Notification.permission);
      var r = Notification.requestPermission();
      return (r && r.then) ? r.catch(function () { return 'default'; }) : Promise.resolve('default');
    } catch (e) { return Promise.resolve('unsupported'); }
  }

  /** برچسبِ دکمه‌ی اعلان‌ها بر پایه‌ی وضعیتِ واقعیِ مرورگر (صادق، نه خوش‌بینانه) */
  function radarNotifyLabel(btn) {
    if (!btn) return;
    btn.classList.remove('on', 'warn-state');
    btn.removeAttribute('disabled');
    btn.removeAttribute('aria-pressed');
    if (!('Notification' in window)) {
      btn.textContent = 'اعلان مرورگر در این مرورگر پشتیبانی نمی‌شود';
      btn.setAttribute('disabled', '');
      return;
    }
    var p = Notification.permission;
    if (p === 'granted') {
      btn.textContent = 'اعلان مرورگر فعال است ✓';
      btn.classList.add('on');
      btn.setAttribute('aria-pressed', 'true');
    } else if (p === 'denied') {
      btn.textContent = 'اعلان رد شده — از تنظیمات مرورگر اجازه بده';
      btn.classList.add('warn-state');
    } else {
      btn.textContent = 'فعال‌کردن اعلان مرورگر (برای خبرِ رادارها)';
    }
  }

  function initRadarNotify() {
    var btn = U.$('#radarNotifyBtn');
    if (!btn || btn.dataset.wired) return;
    btn.dataset.wired = '1';
    radarNotifyLabel(btn);
    btn.addEventListener('click', function () {
      askNotify().then(function (st) {
        radarNotifyLabel(btn);
        if (st === 'granted') GS.ui.toast('ok', 'اعلان روشن شد', 'وقتی راداری فعال شود، مرورگر خبر می‌دهد — حتی اگر روی تبِ دیگری باشی.');
        else if (st === 'denied') GS.ui.toast('warn', 'اجازه داده نشد', 'اعلان‌ها را از تنظیمات همین سایت در مرورگر آزاد کن؛ رادار و صدا در همین صفحه کار می‌کند.');
      });
    });
    // وضعیت ممکن است از بیرونِ صفحه (تنظیمات مرورگر) عوض شود — با برگشت به تب تازه‌سازی کن
    window.addEventListener('focus', function () { radarNotifyLabel(btn); });
  }

  /* ================= سلامت داده ================= */
  var SRC_LABEL = {
    live: 'انتشار زنده',
    tgju: 'TGJU', nobitex: 'نوبیتکس', wallex: 'والکس', bitpin: 'بیت‌پین',
    coingecko: 'CoinGecko', kraken: 'Kraken', binance: 'Binance Vision', coinbase: 'Coinbase',
    frankfurter: 'Frankfurter', erapi: 'ExchangeRate-API', navasan: 'ناواسان', snapshot: 'اسنپ‌شات',
    tse: 'شاخص بورس', tsetmc: 'جریان پول بورس', btrader: 'بورس‌تریدر', tablokhani: 'تابلوخوانی'
  };

  function renderHealth() {
    var host = U.$('#healthTable');
    if (!host) return;
    var rows = CFG().SOURCES.map(function (s) {
      var st = D().src[s.id] || {};
      var badge = st.ok == null ? '<span class="h-badge wait">در انتظار</span>' :
        st.ok ? '<span class="h-badge ok">سالم</span>' : '<span class="h-badge bad">بی‌پاسخ</span>';
      var ago = st.at ? U.relLabel(st.at) : '—';
      var ms = st.ms != null ? U.fa(st.ms) + 'ms' : '—';
      return '<div class="h-row">' + badge +
        '<span class="h-n"><b>' + U.esc(SRC_LABEL[s.id] || s.name) + '</b><small>' + U.esc(s.scope) + '</small></span>' +
        '<span class="h-note">' + U.esc(st.note || '') + '</span>' +
        '<span class="h-ms" dir="ltr">' + ms + '</span>' +
        '<span class="h-ago">' + ago + '</span></div>';
    }).join('');
    host.innerHTML = rows;
    var tail = U.$('#netTail');
    if (tail) {
      tail.innerHTML = D().netlog.slice(-10).reverse().map(function (x) {
        return '<div class="dg-net ' + (x.ok ? '' : 'dg-bad') + '">' + U.esc(x.note) + '</div>';
      }).join('') || '<p class="dg-empty">—</p>';
    }
    var note = U.$('#healthNote');
    if (note) {
      var oks = CFG().SOURCES.filter(function (s) { return D().src[s.id] && D().src[s.id].ok; }).length;
      note.textContent = 'الان ' + U.fa(oks) + ' از ' + U.fa(CFG().SOURCES.length) + ' منبع پاسخ می‌دهند. هر کوت فقط از مسیر راستی‌آزمایی‌شده می‌آید و منبع و تازگی‌اش زیر قیمت نوشته شده؛ اگر همه‌ی مسیرهای یک دارایی قطع شد، آخرین مقدار معتبر با برچسب «کش» می‌ماند — هرگز عدد ساختگی نمایش داده نمی‌شود.';
    }
  }

  /* ================= دفتر و کارنامه‌ی حکم (خودسنجی) =================
     مسئله‌ی واقعی: «حکم امروز» عددی می‌دهد ولی هیچ‌جا سنجیده نمی‌شود که آیا
     حکمِ دیروز با بازارِ بعدش هم‌جهت بوده یا نه. بدونِ این خودسنجی، کاربر
     راهی ندارد بفهمد به این عدد چقدر می‌شود اعتماد کرد.
     راه‌حل (بدونِ سرور، بدونِ ادعای اضافه):
       • هر روز یک بار، حکم + قیمتِ «لنگر»ها (دلار، طلای ۱۸، سکه، بیت‌کوین، شاخص)
         در localStorage همان مرورگر ثبت می‌شود؛
       • برای هر روزِ گذشته، حرکتِ میانگینِ لنگرها از آن روز تا امروز حساب
         و با جهتِ حکم مقایسه می‌شود (امتیازِ صفر = بی‌طرف، سنجیده نمی‌شود)؛
       • کارنامه صادقانه می‌گوید «نمونه کوچک است و توصیه نیست». */

  var LS_JOURNAL = 'garmasanj_journal_v1';
  var JOURNAL = [];
  var JOURNAL_MAX = 120;   // سقفِ نگه‌داری (۴ ماه) تا حافظه‌ی مرورگر پر نشود

  /** کلید روز به وقت تهران — مرجعِ «یک بار در روز» */
  function tehranDayKey(ms) {
    return new Date((ms || Date.now()) + 3.5 * 3600e3).toISOString().slice(0, 10);
  }
  function journalLoad() {
    var a = U.store.get(LS_JOURNAL, []);
    JOURNAL = Array.isArray(a) ? a.filter(function (x) {
      return x && /^\d{4}-\d{2}-\d{2}$/.test(String(x.day)) && isFinite(+x.score) && x.a && typeof x.a === 'object';
    }).slice(-JOURNAL_MAX) : [];
    return JOURNAL;
  }
  function journalSave() {
    try { U.store.set(LS_JOURNAL, JOURNAL.slice(-JOURNAL_MAX)); } catch (e) {}
  }

  /** قیمتِ لنگر برای سنجش: دارایی‌ها از کوت‌ها، شاخص از بازارِ مؤثر */
  function anchorPrice(sym) {
    if (sym === 'TSE') {
      var mk = null;
      try { mk = D().market ? D().market() : null; } catch (e) { mk = null; }
      return (mk && mk.p > 0) ? mk.p : null;
    }
    var q = D().quote(sym);
    return (q && q.p > 0) ? q.p : null;
  }
  var ANCHORS = ['USD', 'G18', 'EMAMI', 'BTC_USD', 'TSE'];

  function anchorSnapshot() {
    var out = {};
    ANCHORS.forEach(function (s) {
      var p = anchorPrice(s);
      if (p > 0) out[s] = p;
    });
    return out;
  }

  /**
   * ثبتِ حکم امروز. اگر امروز قبلاً ثبت شده، همان سطر «به‌روز» می‌شود
   * (آخرین وضعیتِ روز) — نه اینکه روزی چند سطر ساخته شود.
   */
  function journalRecord(v) {
    if (!v || !v.action) return false;
    var day = tehranDayKey(), snap = anchorSnapshot();
    if (Object.keys(snap).length < 2) return false;   // بدونِ لنگر، سنجش بی‌معناست
    var entry = {
      day: day, score: Math.round(v.score * 10) / 10, action: v.action.t, tone: v.action.tone,
      conf: v.conf, a: snap, ts: Date.now()
    };
    var i = -1;
    for (var k = 0; k < JOURNAL.length; k++) if (JOURNAL[k].day === day) { i = k; break; }
    if (i >= 0) JOURNAL[i] = entry; else JOURNAL.push(entry);
    if (JOURNAL.length > JOURNAL_MAX) JOURNAL = JOURNAL.slice(-JOURNAL_MAX);
    journalSave();
    return true;
  }

  /** فاصله‌ی روزها بر پایه‌ی کلیدِ تاریخ (هر دو به وقت تهران ساخته شده‌اند) */
  function dayDiff(a, b) {
    try { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
    catch (e) { return 0; }
  }

  /**
   * کارنامه: برای هر روزِ گذشته، حرکتِ سبدِ لنگرها و هم‌جهتی با حکم.
   * آستانه‌ها: |امتیاز| ≥ ۱ برای سنجش (امتیازِ نزدیکِ صفر یعنی «تصمیم نگرفته»)،
   * حداقل ۲ لنگرِ موجود، و حداقل یک روز فاصله.
   */
  function journalScorecard() {
    var today = tehranDayKey();
    var rows = [];
    JOURNAL.forEach(function (e) {
      var age = dayDiff(e.day, today);
      if (!(age >= 1)) return;
      var moves = [], used = 0;
      Object.keys(e.a || {}).forEach(function (sym) {
        var prev = +e.a[sym];
        if (!(prev > 0)) return;
        var cur = anchorPrice(sym);
        if (!(cur > 0)) return;
        moves.push(cur / prev - 1);
        used++;
      });
      if (used < 2) return;
      var basket = moves.reduce(function (s, v) { return s + v; }, 0) / moves.length * 100;
      var neutral = Math.abs(+e.score) < 1;
      rows.push({
        day: e.day, age: age, score: +e.score, action: e.action || '—', tone: e.tone || '',
        basket: basket, anchors: used,
        agree: neutral ? null : ((+e.score > 0) === (basket > 0))
      });
    });
    var scored = rows.filter(function (r) { return r.agree !== null; });
    var agree = scored.filter(function (r) { return r.agree; }).length;
    var bull = scored.filter(function (r) { return r.score > 0; });
    var bear = scored.filter(function (r) { return r.score < 0; });
    function avg(list, key) {
      if (!list.length) return null;
      return list.reduce(function (s, r) { return s + r[key]; }, 0) / list.length;
    }
    return {
      today: today, rows: rows, scored: scored.length, agree: agree,
      rate: scored.length ? agree / scored.length * 100 : null,
      bullN: bull.length, bearN: bear.length,
      bullAvg: avg(bull, 'basket'), bearAvg: avg(bear, 'basket'),
      days: JOURNAL.length
    };
  }

  function journalZoneFa(zone) {
    return zone === 'nearHigh' ? 'نزدیکِ سقفِ بازه' : zone === 'high' ? 'نیمه‌ی بالای بازه'
      : zone === 'low' ? 'نیمه‌ی پایینِ بازه' : zone === 'nearLow' ? 'نزدیکِ کفِ بازه' : 'میانه‌ی بازه';
  }

  function journalDetailsHTML() {
    var sc = journalScorecard();
    var head = '<p class="micro">این جدول خودسنجی است، نه وعده: هر روز یک بار حکم ثبت می‌شود و با حرکتِ میانگینِ لنگرها ' +
      '(دلار، طلای ۱۸، سکه امامی، بیت‌کوین دلاری، شاخص بورس — هرکدام که آن روز موجود بوده) از همان روز تا امروز مقایسه می‌شود. ' +
      'امتیازِ نزدیکِ صفر (|امتیاز| < ۱) «بی‌طرف» شمرده و سنجیده نمی‌شود؛ روزِ امروز هم تا فردا سنجیده نمی‌شود.</p>';
    if (!sc.rows.length) return head + '<p class="dg-empty">هنوز روزِ گذشته‌ی قابلِ سنجشی نداریم؛ فردا صبح دوباره سر بزن.</p>';
    var body = sc.rows.slice().reverse().slice(0, 45).map(function (r) {
      var tag = r.agree === null ? '<span class="jt-n">بی‌طرف</span>'
        : r.agree ? '<span class="jt-y">هم‌جهت</span>' : '<span class="jt-x">ناهمسو</span>';
      return '<tr><td>' + U.dateFa(Date.parse(r.day + 'T12:00:00Z') - 3.5 * 3600e3) + '</td>' +
        '<td>' + U.esc(r.action) + '</td>' +
        '<td dir="ltr">' + (r.score >= 0 ? '+' : '−') + U.fa(Math.abs(r.score).toFixed(1)) + '</td>' +
        '<td dir="ltr" class="' + (r.basket > 0.05 ? 'up' : r.basket < -0.05 ? 'down' : 'z') + '">' + U.pct(r.basket, 1) + '</td>' +
        '<td>' + U.fa(r.anchors) + ' لنگر</td><td>' + tag + '</td></tr>';
    }).join('');
    return head + '<div class="jt-wrap"><table class="jt"><thead><tr><th>روز</th><th>حکم</th><th>امتیاز</th><th>حرکتِ سبد</th><th>پوشش</th><th>نتیجه</th></tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  function renderJournal() {
    var host = U.$('#verdictJournal');
    if (!host) return;
    var sc = journalScorecard();
    if (!JOURNAL.length) {
      host.innerHTML = '<div class="vj empty"><b>کارنامه‌ی حکم</b>' +
        '<span>از امروز، هر روز یک بار حکمِ گرماسنج با قیمتِ همان لحظه ثبت می‌شود تا فردا بتوان سنجید که چقدر با بازار هم‌جهت بوده — خودسنجی، نه وعده.</span></div>';
      return;
    }
    var rateCls = sc.rate == null ? '' : sc.rate >= 60 ? 'hot' : sc.rate >= 40 ? 'mid' : 'cold';
    host.innerHTML = '<div class="vj">' +
      '<div class="vj-head"><b>کارنامه‌ی حکم <button class="f-help" type="button" data-formula="journal" aria-label="کارنامه چطور سنجیده می‌شود؟" title="روشِ سنجش">؟</button></b>' +
      '<span>' + U.fa(sc.days) + ' روز ثبت‌شده · ' + U.fa(sc.scored) + ' روزِ قابلِ سنجش</span></div>' +
      '<div class="vj-stats">' +
      '<div class="vj-stat"><small>هم‌جهت با بازار</small><b class="' + rateCls + '">' + (sc.rate == null ? '—' : U.fa(Math.round(sc.rate)) + '٪') + '</b><span>' + U.fa(sc.agree) + ' از ' + U.fa(sc.scored) + '</span></div>' +
      '<div class="vj-stat"><small>بعد از حکمِ رشد‌خواه</small><b dir="ltr">' + (sc.bullAvg == null ? '—' : U.pct(sc.bullAvg, 1)) + '</b><span>' + U.fa(sc.bullN) + ' روز</span></div>' +
      '<div class="vj-stat"><small>بعد از حکمِ دفاعی</small><b dir="ltr">' + (sc.bearAvg == null ? '—' : U.pct(sc.bearAvg, 1)) + '</b><span>' + U.fa(sc.bearN) + ' روز</span></div>' +
      '<div class="vj-actions"><button class="btn btn-ghost sm" type="button" id="vjMore">جدولِ روزها</button>' +
      '<button class="btn btn-ghost sm" type="button" id="vjClear" title="پاک‌کردنِ دفترِ محلی">پاک‌کردن</button></div>' +
      '</div>' +
      '<p class="vj-note">سنجش با حرکتِ میانگینِ لنگرهای همان روز تا امروز انجام می‌شود. نمونه‌ی کوچک و بازارِ پرنوسان یعنی این عدد خودش هم خطا دارد — <b>هیچ‌چیز توصیه‌ی خرید یا فروش نیست</b>.</p>' +
      '</div>';
    var more = U.$('#vjMore');
    if (more) more.addEventListener('click', function () { GS.ui.openInfo('کارنامه‌ی حکم — جدولِ روزها', journalDetailsHTML()); });
    var clr = U.$('#vjClear');
    if (clr) clr.addEventListener('click', function () {
      JOURNAL = []; journalSave(); renderJournal();
      GS.ui.toast('info', 'کارنامه پاک شد', 'دفترِ محلیِ حکم‌ها خالی شد؛ از امروز دوباره ساخته می‌شود.');
    });
  }

  journalLoad();

  /* ================= حکم امروز (موتور تصمیم) ================= */
  function verdict() {
    var m = D().mood(), dv = D().derived();
    var rows = hotScores();
    var total = CFG().ASSETS.length;
    var liveN = CFG().ASSETS.filter(function (a) {
      var q = D().quote(a.sym);
      return q && q.live && !q.stale;
    }).length;
    var freshN = CFG().ASSETS.filter(function (a) {
      var q = D().quote(a.sym);
      return q && q.live && !q.stale && q.p > 0 && (Date.now() - q.ts < 3 * 60000);
    }).length;
    var coverage = total ? freshN / total : 0;
    var ses = U.marketSession();
    var score = 0, reasons = [], warns = [];
    var top = rows[0], low = rows[rows.length - 1];
    function f1(v) { return U.fa(Math.abs(v).toFixed(1)); }
    function sg(v) { return v >= 0 ? '+' : '−'; }
    function usableQuote(sym) {
      var q = D().quote(sym);
      return !!(q && q.p > 0 && !q.stale);
    }
    // ۱) نبض بازار — با صفرِ داراییِ متحرک هیچ سیگنالی وجود ندارد؛
    // پیش‌تر نبضِ «۰» در شاخه‌ی «آرام» می‌افتاد و حکم، دلیلِ ساختگی نشان می‌داد.
    if (!m.n) {
      reasons.push('هنوز هیچ داراییِ متحرکی ثبت نشده؛ این حکم موقت است و به آن اتکا نکن.');
    } else if (m.score >= 50) { score += 3; reasons.push('نبض بازار ' + sg(m.score) + f1(m.score) + ' — طوفانی و پرشتاب.'); }
    else if (m.score >= 20) { score += 2; reasons.push('نبض بازار ' + sg(m.score) + f1(m.score) + ' — داغ و همراه.'); }
    else if (m.score >= 5) { score += 1; reasons.push('نبض بازار ' + sg(m.score) + f1(m.score) + ' — مثبت ولی محتاط.'); }
    else if (m.score > -5) { reasons.push('نبض بازار آرام است — بازار تصمیم نگرفته.'); }
    else if (m.score > -20) { score -= 1; reasons.push('نبض بازار ' + sg(m.score) + f1(m.score) + ' — منفی و کم‌رمق.'); }
    else { score -= 3; reasons.push('نبض بازار ' + sg(m.score) + f1(m.score) + ' — سرد؛ حفظ سرمایه اولویت است.'); }
    // ۲) پهنا — فقط میان دارایی‌های متحرک؛ بازار بسته/بی‌تغییر جریمه نمی‌شود.
    // بدونِ هیچ متحرکی، پهنا معنا ندارد؛ پیش‌تر ۵۰٪ پیش‌فرض یک امتیاز مثبت می‌داد.
    if (!m.n) {
      reasons.push('پهنا و میانگین تغییر تا رسیدن اولین کوت‌های زنده محاسبه نمی‌شوند.');
    } else if (m.quiet) {
      reasons.push(U.fa(m.flat) + '٪ دارایی‌ها بی‌تغییرند' + (!ses.open ? ' — بازار تهران بسته است' : '') + '؛ پهنا فقط از ' + U.fa(Math.round(m.part * 100)) + '٪ متحرک (' + U.fa(m.breadth) + '٪ مثبت) خوانده شد.');
      if (m.breadth >= 70 && m.part >= 0.1) score += 1;
      else if (m.breadth <= 30 && m.part >= 0.1) score -= 1;
    }
    else if (m.breadth >= 70) { score += 2; reasons.push('پهنای بازار ' + U.fa(m.breadth) + '٪ — رشد فراگیر است، نه تک‌محصولی.'); }
    else if (m.breadth >= 50) { score += 1; reasons.push('پهنای بازار ' + U.fa(m.breadth) + '٪ — نیمی از متحرک‌ها مثبت‌اند.'); }
    else if (m.breadth >= 35) { score -= 1; reasons.push('پهنای بازار فقط ' + U.fa(m.breadth) + '٪ — رشد محدود به چند دارایی است.'); }
    else if (m.n) { score -= 2; reasons.push('پهنای بازار ' + U.fa(m.breadth) + '٪ — اکثر دارایی‌های متحرک منفی‌اند.'); }
    // ۳) پول داغ
    if (top && top.score > 20) { score += 1; reasons.push('پول داغ به «' + top.a.short + '» سرازیر شده (امتیاز ' + sg(top.score) + f1(top.score) + ').'); }
    if (low && low.score < -20) { reasons.push('«' + low.a.short + '» سردترین نقطه است — برای خرید عجله نکن.'); }
    // ۴) حباب سکه — فقط با ورودی‌هایِ غیرکش
    if (dv.bubble != null && usableQuote('G24') && usableQuote('EMAMI')) {
      if (dv.bubble > 30) { score -= 2; warns.push('حباب سکه ' + f1(dv.bubble) + '٪ — خرید سکه در اوج هیجان است؛ مثقال کم‌ریسک‌تر است.'); }
      else if (dv.bubble > 22) { score -= 1; reasons.push('حباب سکه ' + f1(dv.bubble) + '٪ — سنگین؛ در خرید سکه پله‌ای عمل کن.'); }
      else if (dv.bubble < 8) { score += 1; reasons.push('حباب سکه سبک (' + f1(dv.bubble) + '٪) — ریسک حبابی پایین است.'); }
    }
    // ۵) پریمیوم تتر
    if (dv.usdtPrem != null && usableQuote('USD') && usableQuote('USDT')) {
      if (dv.usdtPrem > 1.5) { score -= 1; warns.push('پریمیوم تتر ' + f1(dv.usdtPrem) + '٪ — عجله برای خروج از ریال؛ احتمال نوسان ارزی.'); }
      else if (dv.usdtPrem < -1) { reasons.push('تتر ' + f1(dv.usdtPrem) + '٪ زیر دلار — فشار فروش در بازار ارز.'); }
    }
    // ۶) انحراف طلا
    if (dv.goldPrem != null && usableQuote('G18') && usableQuote('OUNCE_USD') && usableQuote('USD') && Math.abs(dv.goldPrem) > 4) {
      warns.push('طلا ' + f1(dv.goldPrem) + '٪ ' + (dv.goldPrem > 0 ? 'بالاتر' : 'پایین‌تر') + ' از ارزش جهانی — ' + (dv.goldPrem > 0 ? 'گران‌فروشی داخلی.' : 'فرصت ارزشی در مثقال.'));
    }
    // ۷) شکاف بیت‌کوین صرافی‌ها
    if (dv.btcUsdGap != null && usableQuote('BTC_TM') && usableQuote('BTC_USD') && usableQuote('USD') && Math.abs(dv.btcUsdGap) > 2) {
      warns.push('نرخ دلاریِ ضمنی بیت‌کوین صرافی‌ها ' + f1(dv.btcUsdGap) + '٪ با دلار آزاد فاصله دارد — نشانه‌ی هیجان یا اختلال در یک سمت.');
    }
    // ۸) «این هفته» — از تاریخچه‌ی انتشارهای سرور (بدون سرور)
    var wk = null;
    try { wk = D().weekly ? D().weekly() : null; } catch (e) { wk = null; }
    if (wk && wk.rows.length >= 2 && wk.days >= 2) {
      var keyRows = wk.rows.filter(function (r) { return r.sym === 'USD' || r.sym === 'G18' || r.sym === 'EMAMI'; });
      if (keyRows.length) {
        var span = wk.days >= 6 ? 'این هفته' : 'در ' + U.fa(wk.days) + ' روز گذشته';
        var txt = span + ': ' + keyRows.map(function (r) { return r.fa + ' ' + U.pct(r.pct, 1); }).join('، ');
        if (wk.bubbleThen != null && wk.bubbleNow != null && Math.abs(wk.bubbleNow - wk.bubbleThen) >= 0.3) {
          txt += '؛ حباب سکه از ' + f1(wk.bubbleThen) + '٪ به ' + f1(wk.bubbleNow) + '٪ ' + (wk.bubbleNow > wk.bubbleThen ? 'رسید (هیجان در حال ساخت).' : 'رسید (هیجان در حال تخلیه).');
          if (wk.bubbleNow > wk.bubbleThen + 3) score -= 1;
        } else txt += '.';
        reasons.push(txt);
        var usdW = keyRows.filter(function (r) { return r.sym === 'USD'; })[0];
        if (usdW && usdW.pct >= 3) { warns.push('دلار ' + span + ' ' + U.pct(usdW.pct, 1) + ' بالا رفته — پله‌ای عمل کن؛ بعد از جهش‌های تند، اصلاح کوتاه رایج است.'); }
      }
    }
    // ۹) بورس — رادار ۶ بعدی (پهنا، جریان خرد، صندوق‌ها، سرانه، صف)
    var mk = null, bourseScored = null, bourseCtx = null, bourseScore = 0, bourseBits = [];
    try { mk = D().market ? D().market() : null; } catch (e) { mk = null; }
    if (mk && mk.p > 0) {
      var MF = CFG().MARKETFLOW || { strong: 0.10, mild: 0.04 };
      var idxTxt = 'شاخص کلِ بورس ' + U.fmt(Math.round(mk.p)) + (mk.chgPct != null ? ' (' + U.pct(mk.chgPct, 1) + ')' : '');
      // جریان خرد
      if (mk.flow && mk.flowRatio != null && mk.flowSameSession && !mk.stale) {
        var rr = mk.flowRatio, ar = Math.abs(rr);
        var netTxt = U.fa((Math.abs(mk.flow.netToman) / 1e12).toFixed(1)) + ' همت';
        var agree = (mk.chgPct == null) || (rr < 0 && mk.chgPct < 0) || (rr > 0 && mk.chgPct > 0);
        if (ar >= MF.strong || (ar >= MF.mild && agree)) {
          if (rr < 0) {
            bourseScore += 1;
            bourseBits.push('خروج ' + netTxt + ' پول حقیقی (' + U.fa(Math.round(ar * 100)) + '٪ ارزش معاملات)');
          } else {
            bourseScore -= 0.8;
            bourseBits.push('ورود ' + netTxt + ' پول حقیقی (' + U.fa(Math.round(ar * 100)) + '٪) — پارک تقاضا در سهام');
          }
        } else {
          bourseBits.push('جریان خرد خفیف ' + netTxt + ' (' + U.fa(Math.round(ar * 100)) + '٪)');
        }
      }
      if (mk.flow && !mk.flowSameSession) bourseBits.push('جریانِ خردِ ناهم‌جلسه/نامعلوم از امتیاز کنار گذاشته شد');
      var bt = mk.btSameSession ? mk.bt : null;
      if (mk.bt && !mk.btSameSession) bourseBits.push('مکملِ بورس‌تریدرِ ناهم‌جلسه/نامعلوم از امتیاز کنار گذاشته شد');
      if (bt) {
        // پهنا
        if (bt.breadth && bt.breadth.posPct != null) {
          var bp = bt.breadth.posPct;
          if (bp >= 65) { bourseScore += 1; bourseBits.push('پهنا ' + U.fa(Math.round(bp)) + '٪ — فراگیر صعودی'); }
          else if (bp >= 55) { bourseScore += 0.5; bourseBits.push('پهنا ' + U.fa(Math.round(bp)) + '٪ مثبت'); }
          else if (bp <= 20) { bourseScore -= 1; bourseBits.push('پهنا ' + U.fa(Math.round(bp)) + '٪ — فراگیر منفی'); }
          else if (bp <= 35) { bourseScore -= 0.5; bourseBits.push('پهنا ' + U.fa(Math.round(bp)) + '٪ کم‌رمق'); }
          else bourseBits.push('پهنا ' + U.fa(Math.round(bp)) + '٪ (' + U.fa(bt.breadth.pos) + '/' + U.fa(bt.breadth.neg) + ')');
        }
        // صندوق درآمد ثابت — خروج = پول از پناهگاه به سهام → ریسک‌پذیر
        if (bt.funds && bt.funds.fixed && bt.funds.fixed.netToman != null) {
          var fFix = bt.funds.fixed.netToman;
          var fAbs = Math.abs(fFix);
          if (fFix < -2e12) { bourseScore += 1; bourseBits.push('خروج ' + fMoney(fAbs) + ' از درآمد ثابت → چرخش به سهام'); }
          else if (fFix < -5e11) { bourseScore += 0.5; bourseBits.push('خروج ' + fMoney(fAbs) + ' از درآمد ثابت'); }
          else if (fFix > 2e12) { bourseScore -= 1; bourseBits.push('ورود ' + fMoney(fAbs) + ' به درآمد ثابت — پناهگاه‌خواهی'); }
          else if (fFix > 5e11) { bourseScore -= 0.5; bourseBits.push('ورود ' + fMoney(fAbs) + ' به درآمد ثابت'); }
          else bourseBits.push('درآمد ثابت: ' + (fFix < 0 ? 'خروج ' : 'ورود ') + fMoney(fAbs));
        }
        // صندوق سهامی
        if (bt.funds && bt.funds.equity && bt.funds.equity.netToman != null) {
          var fEq = bt.funds.equity.netToman;
          if (fEq > 1e12) { bourseScore += 0.8; bourseBits.push('ورود ' + fMoney(fEq) + ' به صندوق‌های سهامی'); }
          else if (fEq > 2e11) { bourseScore += 0.4; bourseBits.push('ورود ' + fMoney(fEq) + ' به سهامی'); }
          else if (fEq < -1e12) { bourseScore -= 0.8; bourseBits.push('خروج ' + fMoney(Math.abs(fEq)) + ' از سهامی'); }
          else if (Math.abs(fEq) >= 1e9) bourseBits.push('سهامی: ' + (fEq < 0 ? 'خروج ' : 'ورود ') + fMoney(Math.abs(fEq)));
        }
        if (bt.funds && bt.funds.commodity && Math.abs(bt.funds.commodity.netToman) >= 1e9) {
          bourseBits.push('صندوق طلا: ' + (bt.funds.commodity.netToman < 0 ? 'خروج ' : 'ورود ') + fMoney(Math.abs(bt.funds.commodity.netToman)));
        }
        // سرانه
        if (bt.perCapita && bt.perCapita.buy && bt.perCapita.sell) {
          var rBuy = bt.perCapita.buy / bt.perCapita.sell;
          if (rBuy >= 1.3) { bourseScore += 1; bourseBits.push('سرانه خرید ' + U.fa(rBuy.toFixed(2)) + '× فروش — قدرت خریدار'); }
          else if (rBuy >= 1.1) { bourseScore += 0.5; bourseBits.push('سرانه ' + U.fa(rBuy.toFixed(2)) + '×'); }
          else if (rBuy <= 0.75) { bourseScore -= 1; bourseBits.push('سرانه ' + U.fa(rBuy.toFixed(2)) + '× — فشار فروش'); }
          else if (rBuy <= 0.9) { bourseScore -= 0.4; bourseBits.push('سرانه ' + U.fa(rBuy.toFixed(2)) + '× ضعیف'); }
          else bourseBits.push('سرانه ' + U.fa(rBuy.toFixed(2)) + '×');
        }
        // صف خرید
        if (bt.breadth && bt.breadth.queueBuy != null && bt.breadth.queueSell != null) {
          var totQ = bt.breadth.queueBuy + bt.breadth.queueSell;
          if (totQ > 0) {
            var qR = bt.breadth.queueBuy / totQ;
            if (qR >= 0.65) { bourseScore += 0.6; bourseBits.push('صف خرید ' + U.fa(bt.breadth.queueBuy) + ' / فروش ' + U.fa(bt.breadth.queueSell) + ' — غلبه خرید'); }
            else if (qR <= 0.35) { bourseScore -= 0.6; bourseBits.push('صف فروش سنگین ' + U.fa(bt.breadth.queueSell) + ' در برابر ' + U.fa(bt.breadth.queueBuy) + ' خرید'); }
            else bourseBits.push('صف ' + U.fa(bt.breadth.queueBuy) + ' خرید / ' + U.fa(bt.breadth.queueSell) + ' فروش');
          }
        }
        // ارزش معاملات خرد — نقدشوندگی
        if (bt.trade && bt.trade.valueToman) {
          var tv = bt.trade.valueToman;
          if (tv >= 15e12) bourseBits.push('ارزش معاملات خرد ' + fMoney(tv) + ' — پرحجم');
          else if (tv <= 3e12) bourseBits.push('ارزش خرد ' + fMoney(tv) + ' — کم‌حجم');
        }
      }
      /* ۱۰) شیبِ جلسه: یک عددِ لحظه‌ای نمی‌گوید پول «در حالِ رفتن» است یا «رفته».
            این همان چیزی است که با سریِ درون‌جلسه‌ای اندازه می‌گیریم. */
      var tr = mk.flowTrendSameSession ? mk.flowTrend : null;
      if (tr && tr.points >= 2 && !mk.stale) {
        var slopeAbs = Math.abs(tr.perHour);
        if (slopeAbs >= 5e11) {              // ۰٫۵ همت در ساعت و بیشتر
          var slopeTxt = U.fa((slopeAbs / 1e12).toFixed(1)) + ' همت در ساعت';
          if (tr.perHour < 0) { bourseScore += 0.5; bourseBits.push('خروجِ شتاب‌دار: ' + slopeTxt); }
          else { bourseScore -= 0.4; bourseBits.push('ورودِ شتاب‌دار: ' + slopeTxt); }
        } else if (tr.reversing) {
          bourseBits.push('جریان در طولِ جلسه برگشت (' + fMoney(Math.abs(tr.from)) + ' → ' + fMoney(Math.abs(tr.to)) + ')');
        } else {
          bourseBits.push('جریان در جلسه کم‌نوسان (' + U.fa(tr.points) + ' برداشت)');
        }
      }
      /* ۱۱) پولِ پشتِ صف: تعدادِ صف نمی‌گوید چقدر پول پشتش ایستاده؛ ارزش می‌گوید. */
      var tk = mk.tkSameSession ? mk.tk : null;
      var btq = (tk && tk.queue) ? tk.queue : (bt && bt.queue ? bt.queue : null);
      if (btq && btq.buyShare != null) {
        var shareTxt = U.fa(Math.round(btq.buyShare * 100)) + '٪';
        if (btq.buyShare >= 0.7) { bourseScore += 0.5; bourseBits.push('پولِ پشتِ صفِ خرید ' + shareTxt + ' — فشارِ تقاضا'); }
        else if (btq.buyShare <= 0.3) { bourseScore -= 0.5; bourseBits.push('سنگینیِ پولِ پشتِ صفِ فروش ' + shareTxt + ' — فشارِ عرضه'); }
        else bourseBits.push('توازنِ پولِ پشتِ صف‌ها: ' + shareTxt + ' خرید');
      }
      /* ۱۲) پیاپی‌بودن: یک جلسه اتفاق است، چند جلسه رفتار. */
      var fs = mk.flowSessions;
      if (fs && fs.streak && fs.n >= 2) {
        var streakTxt = U.fa(fs.n) + ' جلسه · ' + fMoney(Math.abs(fs.sum));
        if (fs.streak === 'out') { bourseScore += 0.4; bourseBits.push('خروجِ پیاپی در ' + streakTxt); }
        else { bourseScore -= 0.3; bourseBits.push('ورودِ پیاپی در ' + streakTxt); }
      }

      // اعمال امتیاز بورس به امتیاز کل — سقف ±۲٫۵
      // (سقف عمداً ثابت ماند: بورس «تأییدکننده» است نه پیشران؛ هرچه عاملِ
      //  بیشتری هم‌زمان بجنبد، فقط تا همین سقف اثر می‌گذارد.)
      bourseScore = U.clamp(bourseScore, -2.5, 2.5);
      score += bourseScore;
      if (bourseBits.length) {
        var joined = bourseBits.slice(0, 5).join(' · ');
        if (Math.abs(bourseScore) >= 0.8) bourseScored = 'بورس: ' + joined + ' — رادار سلامت ' + (bourseScore > 0 ? '+' : '') + U.fa(bourseScore.toFixed(1)) + '.';
        else bourseCtx = idxTxt + ' · ' + joined + '.';
      } else {
        bourseCtx = idxTxt + '؛ جریان بورس در دسترس نیست — فقط زمینه.';
      }
    }

    // تصمیم
    var hotName = top ? top.a.short : 'دارایی‌های داغ';
    var A;
    if (score >= 5) A = { t: 'حمله‌ی حساب‌شده', tone: 'hot', d: 'چراغ سبز؛ وزن موتورهای رشد را بالا ببر — اما با حد ضرر.', steps: ['افزایش وزن «' + hotName + '» تا سقف ریسک پروفایلت', 'خرید پله‌ای در ۲ تا ۳ مرحله، نه یکجا', 'حد ضرر ۸ تا ۱۰ درصدی برای بخش جسور سبد'] };
    else if (score >= 2) A = { t: 'تعادل متمایل به رشد', tone: 'warm', d: 'بازار همراه است؛ هسته‌ی ضدتورمی + چاشنی رشد.', steps: ['هسته‌ی سبد: طلا و درآمد ثابت', 'چاشنی رشد: «' + hotName + '» تا ۲۰٪ سبد', 'بازبینی هفتگی با رادار قیمت'] };
    else if (score >= -1) A = { t: 'حفظ ترکیب، شکار نوسان', tone: 'neutral', d: 'بازار تصمیم نگرفته؛ نه هیجان، نه خواب.', steps: ['ترکیب فعلی را حفظ کن؛ معامله‌ی اضافه ممنوع', 'نقد ذخیره نگه دار برای فرصت‌های ناگهانی', 'رادار روی «' + (low ? low.a.short : 'بازارها') + '» فعال کن'] };
    else if (score >= -4) A = { t: 'حالت دفاعی', tone: 'cold', d: 'سرما نزدیک است؛ به پناهگاه‌ها برگرد.', steps: ['کاهش وزن رمزارز و سکه‌ی حباب‌دار', 'افزایش طلا و صندوق درآمد ثابت', 'خریدهای جدید را به بعد از تثبیت موکول کن'] };
    else A = { t: 'نقد و انتظار', tone: 'ice', d: 'یخ‌زدگی؛ بهترین معامله، عدم معامله است.', steps: ['حداقل ۳۰٪ سبد نقد یا درآمد ثابت', 'فقط خرید پله‌ای طلا در ریزش‌های عمیق', 'تصمیم بزرگ را به بهبود پهنا موکول کن'] };
    // پوشش: در بازار بسته، «زنده بودن منبع» ملاک است نه تازگی آخرین معامله
    var liveCov = total ? liveN / total : 0;
    var effCov = ses.open ? coverage : Math.max(coverage, liveCov * 0.85);
    var conf = Math.round(U.clamp(35 + effCov * 55 + Math.min(12, Math.abs(score) * 2), 5, 97));
    if (liveN < 3) { warns.unshift('داده‌ی زنده‌ی کافی نرسیده — این حکم موقت است؛ وضعیت منابع را در «سلامت داده» ببین.'); conf = Math.min(conf, 45); }
    else if (!ses.open && m.quiet) { warns.push('بازار تهران بسته است' + (ses.next ? ' (' + ses.next + ')' : '') + ' — حکم بر پایه‌ی آخرین جلسه و بازارهای ۲۴ساعته است؛ اقدام را به بازگشایی موکول کن.'); conf = Math.min(conf, 70); }
    else if (coverage < 0.4) { warns.push('پوشش داده‌ی تازه پایین است — حکم را با احتیاط اجرا کن.'); conf = Math.min(conf, 60); }
    /* چیدمانِ «چرا؟» — چرا اینقدر مهم است؟ چون سطرِ «این هفته» همیشه آخرین
       سطرِ ساخته‌شده بود و با آمدنِ هر عاملِ تازه (مثلِ رادارِ بورس) از انتهای
       فهرست بیرون می‌افتاد؛ یعنی دقیقاً همان زمینه‌ای که تصمیم را زمان‌مند
       می‌کند حذف می‌شد. حالا «این هفته» یک جای تضمینی دارد:
         بورسِ امتیازدار (اگر بود) + ۵ عاملِ اصلی + زمینه‌ی این هفته
       و در غیابِ بورسِ امتیازدار: ۵ عامل + این هفته (+ زمینه‌ی بورس در انتها). */
    var core = reasons.slice();
    var weeklyLine = null;
    for (var wi = core.length - 1; wi >= 0; wi--) {
      if (/^(این هفته|در .+روز گذشته)/.test(core[wi])) { weeklyLine = core[wi]; core.splice(wi, 1); break; }
    }
    var keep = core.slice(0, weeklyLine ? 5 : 6);
    if (weeklyLine) keep.push(weeklyLine);
    if (bourseScored) keep.unshift(bourseScored);
    else if (bourseCtx) keep.push(bourseCtx);
    return { mood: m, score: score, conf: conf, reasons: keep, warns: warns.slice(0, 3), action: A, top: top, low: low, coverage: coverage, liveN: liveN, session: ses, weekly: wk, market: mk };
  }

  /** نمایشِ کوتاهِ مبالغِ ریالی-تومانیِ بورس (همت/میلیارد) — فقط برای متنِ حکم */
  function fMoney(v) {
    var a = Math.abs(+v);
    if (!isFinite(a)) return '—';
    if (a >= 1e12) return U.fa(String(+(a / 1e12).toFixed(2))) + ' همت';
    if (a >= 1e9) return U.fa(Math.round(a / 1e9)) + ' میلیارد';
    if (a >= 1e6) return U.fa(Math.round(a / 1e6)) + ' میلیون';
    return U.fmt(Math.round(a)) + ' تومان';
  }

  var TONE_C = { hot: '#FF4E2E', warm: '#E8833A', neutral: '#9AA4AD', cold: '#3E8E9E', ice: '#7FB3D5' };

  function renderVerdict() {
    var host = U.$('#verdictBody');
    if (!host) return;
    var v = verdict();
    // خودسنجی: حکمِ امروز یک بار (به‌وقت تهران) در دفترِ محلی ثبت می‌شود
    try { journalRecord(v); } catch (e) {}
    var col = TONE_C[v.action.tone] || '#E8833A';
    var ang = U.clamp(v.score, -8, 8) / 8 * 80;
    var rad = (ang - 90) * Math.PI / 180;
    var nx = 100 + 62 * Math.cos(rad), ny = 92 + 62 * Math.sin(rad);
    var dial = '<svg viewBox="0 0 200 110" class="v-dial" role="img" aria-label="عقربه حکم بازار">' +
      '<path d="M14 92 A86 86 0 0 1 186 92" fill="none" stroke="#22282E" stroke-width="14" stroke-linecap="round"/>' +
      '<path d="M14 92 A86 86 0 0 1 186 92" fill="none" stroke="' + col + '" stroke-width="14" stroke-linecap="round" stroke-dasharray="' + U.clamp((v.score + 8) / 16 * 270, 8, 270) + ' 270" opacity=".85"/>' +
      '<line x1="100" y1="92" x2="' + nx.toFixed(1) + '" y2="' + ny.toFixed(1) + '" stroke="' + col + '" stroke-width="3.5" stroke-linecap="round"/>' +
      '<circle cx="100" cy="92" r="7" fill="#1A2026" stroke="' + col + '" stroke-width="3"/>' +
      '<text x="14" y="108" font-size="10" fill="#8B949C">دفاع</text>' +
      '<text x="186" y="108" font-size="10" fill="#8B949C" text-anchor="end">حمله</text></svg>';
    host.innerHTML =
      '<div class="verdict" style="--vc:' + col + '">' +
      '<div class="v-side">' + dial +
      '<div class="v-conf"><span>اطمینان حکم</span><b>' + U.fa(v.conf) + '٪</b><div class="risk-track"><i style="width:' + v.conf + '%;background:' + col + '"></i></div></div>' +
      '<div class="v-meters"><span>نبض <b dir="ltr">' + (v.mood.score >= 0 ? '+' : '−') + U.fa(Math.abs(v.mood.score)) + '</b></span>' +
      '<span>پهنا <b>' + U.fa(v.mood.ups) + '٪</b></span></div></div>' +
      '<div class="v-main"><span class="v-kicker">حکم امروز گرماسنج <button class="f-help" type="button" data-formula="verdict" aria-label="فرمول حکم امروز" title="چطور محاسبه می‌شود؟">؟</button></span>' +
      '<h3>' + U.esc(v.action.t) + '</h3><p>' + U.esc(v.action.d) + '</p>' +
      '<div class="v-cols"><div><b>چرا؟</b><ul>' + v.reasons.map(function (r) { return '<li>' + U.esc(r) + '</li>'; }).join('') + '</ul></div>' +
      '<div><b>۳ اقدام امروز</b><ol>' + v.action.steps.map(function (s) { return '<li>' + U.esc(s) + '</li>'; }).join('') + '</ol></div></div>' +
      (v.warns.length ? '<div class="v-warns">' + v.warns.map(function (w) { return '<span>⚠ ' + U.esc(w) + '</span>'; }).join('') + '</div>' : '') +
      '</div></div>';
  }

  /* ================= زنجیره‌ی اقتصاد ================= */
  function renderChain() {
    var flow = U.$('#chainFlow'), sig = U.$('#chainSignal');
    if (!flow) return;
    var c = D().chain();
    function card(label, val, sub, delta, tone, fkey) {
      return '<div class="ch-card ' + (tone || '') + '"><small>' + label + (fkey ? ' <button class="f-help" type="button" data-formula="' + fkey + '" aria-label="فرمول ' + label + '" title="فرمول و ورودی‌های لحظه‌ای">؟</button>' : '') + '</small><b>' + val + '</b>' +
        (sub ? '<span>' + sub + '</span>' : '') + (delta ? '<i class="ch-delta ' + delta[1] + '">' + delta[0] + '</i>' : '') + '</div>';
    }
    var arrow = '<span class="ch-arrow" aria-hidden="true"><i></i><i></i><i></i></span>';
    var cards = [];
    cards.push(card('اونس جهانی', c.ounce ? U.fa(Math.round(c.ounce.p).toLocaleString('en-US')) + ' $' : '—',
      c.ounce ? ('امروز ' + U.pct(c.ounce.chgPct || 0)) : 'منتظر داده'));
    cards.push(card('دلار آزاد', c.usd ? U.fmtCompact(c.usd.p) + ' تومان' : '—',
      c.usd ? U.esc((c.usd.srcFa || '').split('(')[0].split('·')[0]) : 'منتظر داده'));
    cards.push(card('طلای ۱۸ منصفانه', c.fairG18 ? U.fmtCompact(Math.round(c.fairG18)) : '—', 'اونس × دلار × ۰٫۷۵', null, '', 'fairG18'));
    var devCls = c.g18 && c.g18.dev != null ? (Math.abs(c.g18.dev) < 3 ? 'ok' : c.g18.dev > 0 ? 'hi' : 'lo') : '';
    var devTxt = c.g18 && c.g18.dev != null ? ('انحراف ' + U.pct(c.g18.dev, 1)) : '';
    cards.push(card('طلای واقعی بازار', c.g18 ? U.fmtCompact(c.g18.p) : '—',
      c.g18 ? ('امروز ' + U.pct(c.g18.chgPct || 0)) : 'منتظر داده',
      devTxt ? [devTxt, devCls] : null, '', 'goldPrem'));
    var mCls = c.mesghal && c.mesghal.dev != null ? (Math.abs(c.mesghal.dev) < 2 ? 'ok' : c.mesghal.dev > 0 ? 'hi' : 'lo') : '';
    var mTxt = c.mesghal && c.mesghal.dev != null ? ('انحراف ' + U.pct(c.mesghal.dev, 1)) : '';
    cards.push(card('مثقال (مظنه)', c.mesghal ? U.fmtCompact(c.mesghal.p) : '—',
      'گرم ۱۸ × ۴٫۳۵۲', mTxt ? [mTxt, mCls] : null, '', 'mesghal'));
    var bubCls = c.emami && c.emami.bubble != null ? (c.emami.bubble > 25 ? 'hi' : c.emami.bubble > 15 ? 'mid' : 'ok') : '';
    var bubTxt = c.emami && c.emami.bubble != null ? ('حباب ' + U.fa(c.emami.bubble.toFixed(1)) + '٪') : '';
    cards.push(card('سکه امامی', c.emami ? U.fmtCompact(c.emami.p) : '—',
      c.intrinsicEmami ? ('ذاتی ' + U.fmtCompact(Math.round(c.intrinsicEmami))) : 'منتظر داده',
      bubTxt ? [bubTxt, bubCls] : null, '', 'bubble'));
    flow.innerHTML = cards.join(arrow);
    if (sig) {
      sig.className = 'ch-signal ' + (c.tone || '');
      sig.textContent = c.signal || 'زنجیره با رسیدن دلار، اونس، طلا و سکه کامل می‌شود…';
    }
  }

  /* ================= هیت‌مپ بازارها ================= */
  function renderHeatmap() {
    var grid = U.$('#heatGrid');
    if (!grid) return;
    function dayChange(q) { return q && !q.stale && q.chgPct != null && isFinite(q.chgPct) ? q.chgPct : null; }
    var arr = CFG().ASSETS.filter(function (a) { return !a.derived; }).slice()
      .sort(function (a, b) {
        var ca = dayChange(D().quote(a.sym)), cb = dayChange(D().quote(b.sym));
        return (cb == null ? -999 : cb) - (ca == null ? -999 : ca);
      });
    grid.innerHTML = arr.map(function (a) {
      var q = D().quote(a.sym);
      var chg = dayChange(q), hasPrice = q.p > 0, hasChange = hasPrice && chg != null;
      var col = !hasPrice ? '#5A636C' : !hasChange ? '#7A838B' : GS.charts.dirColor(chg);
      var price = !hasPrice ? '—' : GS.ui.dispPrice(a, q);
      var dayCls = !hasChange || Math.abs(chg) < 0.05 ? 'z' : chg > 0 ? 'up' : 'down';
      var title = q.stale ? 'قیمت از کش/اسنپ‌شات است؛ تغییر روز در رتبه‌بندی لحاظ نمی‌شود.' : '';
      return '<button class="heat-tile' + (!hasChange && hasPrice ? ' stale' : '') + '" data-heat="' + a.sym + '"' +
        (title ? ' title="' + title + '"' : '') + ' style="border-color:' + col + '55;background:' + col + '14">' +
        '<span class="ht-n">' + U.esc(a.short) + '</span>' +
        '<b class="ht-p">' + price + '</b>' +
        '<span class="ht-d ' + dayCls + '" dir="ltr">' + (hasChange ? U.pct(chg) : '') + '</span></button>';
    }).join('');
  }

  function initHeatmap() {
    var grid = U.$('#heatGrid');
    if (!grid || grid.dataset.wired) return;
    grid.dataset.wired = '1';
    grid.addEventListener('click', function (e) {
      var t = e.target.closest('[data-heat]');
      if (!t) return;
      var card = GS.ui.ensureCardVisible ? GS.ui.ensureCardVisible(t.dataset.heat) : document.querySelector('.qcard[data-sym="' + t.dataset.heat + '"]');
      if (!card) return;
      try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (err) {}
      card.classList.remove('flash');
      void card.offsetWidth;
      card.classList.add('flash');
      setTimeout(function () { card.classList.remove('flash'); }, 1600);
    });
  }

  GS.features = {
    heatOf: heatOf,
    simAmount: function () { return simState.P; },
    hotScores: hotScores, regimeOf: regimeOf, renderHotmoney: renderHotmoney,
    renderSim: renderSim, initSim: initSim,
    renderMix: renderMix, initMix: initMix,
    computePortfolioWeights: computeWeights, boursePulse: boursePulse, mixSummaryText: mixSummaryText,
    initRadar: initRadar, renderRadars: renderRadars, checkRadars: checkRadars, askNotify: askNotify,
    radarNotifyLabel: radarNotifyLabel,
    renderHealth: renderHealth,
    verdict: verdict, renderVerdict: renderVerdict,
    journal: journalScorecard, journalRecord: journalRecord, journalLoad: journalLoad, renderJournal: renderJournal,
    journalHTML: journalDetailsHTML, _journal: function () { return JOURNAL.slice(); },
    _setJournal: function (a) { JOURNAL = Array.isArray(a) ? a.slice(0, JOURNAL_MAX) : []; journalSave(); },
    renderChain: renderChain, renderHeatmap: renderHeatmap, initHeatmap: initHeatmap
  };
})();
