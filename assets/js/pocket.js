/* ============================================================
   گرماسنج — pocket.js (نسل ۱۱: «جیب من»)
   دفترِ داراییِ شخصی، فقط در مرورگرِ خودِ کاربر:
   • مقدار و قیمتِ خریدِ هر دارایی ذخیره می‌شود (localStorage)؛
   • ارزشِ امروز با همان کوت‌های زنده حساب می‌شود؛
   • سود/زیانِ اسمی + سودِ تعدیل‌شده با تورمِ مرجع نمایش داده می‌شود؛
   • ردیفی که کوتِ معتبر ندارد، در جمع‌ها نمی‌آید و صادقانه برچسب می‌خورد؛
   • هیچ داده‌ای به هیچ سروری فرستاده نمی‌شود.
   ============================================================ */
(function () {
  'use strict';
  window.GS = window.GS || {};
  var U = GS.utils;

  function D() { return GS.data; }
  function CFG() { return GS.config; }

  var LS_KEY = 'garmasanj_pocket_v1';
  var MAX_ROWS = 24;
  var HOLD = [];
  var clearArmed = 0, clearTimer = null;

  function toast(k, t, m) { try { GS.ui.toast(k, t, m); } catch (e) {} }

  /** فقط دارایی‌های تومانیِ غیرمشتق؛ مشتق‌ها مالکیتِ مستقیم ندارند */
  function tomanAssets() {
    return CFG().ASSETS.filter(function (a) { return a.kind === 'toman' && !a.derived; });
  }
  function asset(sym) { return D().asset(sym); }

  function validRow(x) {
    if (!x) return null;
    var a = asset(x.sym);
    if (!a || a.kind !== 'toman' || a.derived) return null;
    var qty = +x.qty, buy = +x.buy, at = +x.at;
    if (!(qty > 0) || !isFinite(qty) || qty > 1e12) return null;
    if (!(buy > 0) || !isFinite(buy) || buy > 1e15) return null;
    if (!(at > 0) || !isFinite(at)) at = Date.now();
    return { sym: x.sym, qty: qty, buy: Math.round(buy), at: at };
  }

  function load() {
    var a = U.store.get(LS_KEY, []);
    HOLD = [];
    if (!Array.isArray(a)) return;
    a.forEach(function (x) {
      if (HOLD.length >= MAX_ROWS) return;
      var r = validRow(x);
      if (r) HOLD.push(r);
    });
  }
  function save() { U.store.set(LS_KEY, HOLD); }

  function qtyFa(n) {
    var dec = Math.abs(n - Math.round(n)) > 1e-9 ? 3 : 0;
    return U.fa(Number(n).toFixed(dec).replace(/\B(?=(\d{3})+(?!\d))/g, ','));
  }

  /**
   * ارزش‌گذاری: جمع‌ها فقط روی ردیف‌هایی است که کوتِ معتبر دارند.
   * سودِ واقعی = ارزشِ امروز − (بهای تمام‌شده × ضریبِ تورم تا امروز)؛
   * یعنی بهای خرید به پولِ امروز بازبیان می‌شود و با ارزشِ امروز مقایسه می‌شود.
   */
  function valuation() {
    var infl = (CFG().INFLATION && CFG().INFLATION.value) || 0;
    var now = Date.now();
    var rows = [], cost = 0, value = 0, realCost = 0, allCost = 0, missing = 0;
    HOLD.forEach(function (h, i) {
      var a = asset(h.sym), q = D().quote(h.sym);
      var live = !!(q && q.p > 0);
      var c = h.qty * h.buy;
      var v = live ? h.qty * q.p : null;
      var years = Math.max(0, (now - h.at) / 31557600000); // ۳۶۵٫۲۵ روز
      var inflFactor = Math.pow(1 + infl / 100, years);
      allCost += c;
      if (v != null) { value += v; cost += c; realCost += c * inflFactor; }
      else missing++;
      rows.push({ i: i, h: h, a: a, q: q, live: live, cost: c, value: v, years: years, inflFactor: inflFactor });
    });
    rows.sort(function (x, y) {
      var vx = x.value == null ? -1 : x.value, vy = y.value == null ? -1 : y.value;
      return vy - vx;
    });
    var realPnl = value - realCost;
    return {
      rows: rows, cost: cost, allCost: allCost, value: value,
      pnl: value - cost, realPnl: realPnl, realCost: realCost,
      infl: infl, missing: missing, priced: rows.length - missing
    };
  }

  function fmtT(v) { return U.fmtMoney(v) + ' تومان'; }
  function signedT(v) { return (v >= 0 ? '+' : '−') + U.fmtMoney(Math.abs(v)) + ' تومان'; }

  function summaryHTML(v) {
    if (!HOLD.length) return '';
    var priced = v.priced > 0;
    var pnlCls = !priced ? '' : v.pnl > 0 ? 'up' : v.pnl < 0 ? 'down' : '';
    var realCls = !priced ? '' : v.realPnl > 0 ? 'up' : v.realPnl < 0 ? 'down' : '';
    var pnlPct = (priced && v.cost > 0) ? v.pnl / v.cost * 100 : null;
    var realPct = (priced && v.realCost > 0) ? v.realPnl / v.realCost * 100 : null;
    var cover = U.fa(v.priced) + ' از ' + U.fa(HOLD.length) + ' ردیف دارای کوت' +
      (v.missing ? ' · ' + U.fa(v.missing) + ' ردیف در انتظار' : '');
    return '<div class="pk-stat"><small>ارزش امروز</small><b dir="ltr">' + (priced ? fmtT(v.value) : '—') + '</b><span>' + cover + '</span></div>' +
      '<div class="pk-stat"><small>بهای تمام‌شده</small><b dir="ltr">' + (priced ? fmtT(v.cost) : '—') + '</b><span>قیمت خرید × مقدار (ردیف‌های دارای کوت)</span></div>' +
      '<div class="pk-stat ' + pnlCls + '"><small>سود / زیان اسمی</small><b dir="ltr">' + (priced ? signedT(v.pnl) : '—') + '</b><span>' + (pnlPct != null ? U.pct(pnlPct, 1) : '—') + '</span></div>' +
      '<div class="pk-stat ' + realCls + '"><small>سود واقعی (تعدیل تورم)</small><b dir="ltr">' + (priced ? signedT(v.realPnl) : '—') + '</b><span>' + (realPct != null ? U.pct(realPct, 1) : '—') + ' · تورم مرجع ' + U.fa(v.infl) + '٪</span></div>';
  }

  function rowHTML(r, v) {
    var a = r.a, q = r.q;
    var share = (r.value != null && v.value > 0) ? r.value / v.value * 100 : 0;
    var pnl = r.value != null ? r.value - r.cost : null;
    var pct = (pnl != null && r.cost > 0) ? pnl / r.cost * 100 : null;
    var cls = pnl == null ? '' : pnl > 0 ? 'up' : pnl < 0 ? 'down' : '';
    return '<div class="pk-row' + (r.live ? '' : ' wait') + '">' +
      '<span class="pk-ic"><svg class="ic s18"><use href="#' + a.icon + '"/></svg></span>' +
      '<div class="pk-main"><b>' + U.esc(a.short) + ' <small>' + qtyFa(r.h.qty) + ' × ' + U.fmt(r.h.buy) + '</small></b>' +
      '<div class="pk-bar"><i style="width:' + U.clamp(share, 0, 100).toFixed(1) + '%"></i></div>' +
      '<small class="pk-src">' + (r.live ? U.esc(q.srcFa || '') + ' · ' + U.relLabel(q.ts) : 'در انتظار کوتِ معتبر — در جمع نیست') + '</small></div>' +
      '<div class="pk-val"><b>' + (r.value != null ? U.fmtMoney(r.value) : '—') + '</b><small>' + (r.value != null ? 'سهم ' + U.fa(share.toFixed(1)) + '٪' : 'بدون ارزش') + '</small></div>' +
      '<div class="pk-pnl ' + cls + '"><b dir="ltr">' + (pct != null ? U.pct(pct, 1) : '—') + '</b><small dir="ltr">' + (pnl != null ? signedT(pnl) : '—') + '</small></div>' +
      '<button class="pk-x" type="button" data-i="' + r.i + '" aria-label="حذف ' + U.esc(a.fa) + '"><svg class="ic s14"><use href="#i-x"/></svg></button>' +
      '</div>';
  }

  function render() {
    var list = U.$('#pkList');
    if (!list) return;
    var v = valuation();
    var sum = U.$('#pkSummary');
    if (sum) sum.innerHTML = summaryHTML(v);
    list.innerHTML = HOLD.length
      ? v.rows.map(function (r) { return rowHTML(r, v); }).join('')
      : '<div class="pk-empty">هنوز چیزی در جیب نیست.<br>دارایی، مقدار و قیمتِ خرید را وارد کن تا ارزش امروز و سود/زیانش همین‌جا زنده شود.</div>';
  }

  function addFromForm() {
    var sel = U.$('#pkAsset'), qtyIn = U.$('#pkQty'), buyIn = U.$('#pkBuy');
    if (!sel || !qtyIn || !buyIn) return false;
    var sym = sel.value, a = asset(sym);
    var qtyRaw = U.toEn(qtyIn.value);
    var qty = +qtyRaw;
    if (!a || a.kind !== 'toman' || a.derived) { toast('warn', 'دارایی نامعتبر', 'یک دارایی تومانی از فهرست انتخاب کن.'); return false; }
    if (!(qty > 0) || !isFinite(qty) || qty > 1e12) { toast('warn', 'مقدار نامعتبر', 'مقدار را یک عددِ مثبت وارد کن (مثلاً ۲٫۵ برای طلا).'); return false; }
    var q = D().quote(sym);
    var buyRaw = U.toEn(buyIn.value);
    var buy = buyRaw !== '' ? +buyRaw : (q && q.p > 0 ? q.p : 0);
    if (!(buy > 0) || !isFinite(buy) || buy > 1e15) { toast('warn', 'قیمت خرید نامعتبر', 'قیمت خرید را به تومان وارد کن یا خالی بگذار تا قیمت لحظه استفاده شود.'); return false; }
    if (HOLD.length >= MAX_ROWS) { toast('warn', 'سقف ردیف‌ها', 'حداکثر ' + U.fa(MAX_ROWS) + ' ردیف می‌شود؛ یک ردیف را حذف کن.'); return false; }
    HOLD.push({ sym: sym, qty: qty, buy: Math.round(buy), at: Date.now() });
    save(); render();
    qtyIn.value = ''; buyIn.value = '';
    toast('ok', 'به جیب اضافه شد', '«' + a.fa + '» با ' + qtyFa(qty) + ' واحد ثبت شد؛ ارزشش با کوت‌های زنده به‌روز می‌شود.');
    return true;
  }

  function removeAt(i) {
    var h = HOLD[i];
    if (!h) return false;
    var a = asset(h.sym);
    HOLD.splice(i, 1);
    save(); render();
    toast('info', 'از جیب حذف شد', '«' + (a ? a.fa : h.sym) + '» از دفتر حذف شد.');
    return true;
  }

  function clearAll() {
    var btn = U.$('#pkClear');
    var now = Date.now();
    if (!HOLD.length) { toast('info', 'جیب خالی است', 'چیزی برای پاک‌کردن نیست.'); return false; }
    if (now - clearArmed > 4000) {
      clearArmed = now;
      if (btn) btn.textContent = 'مطمئنی؟ دوباره بزن';
      toast('warn', 'پاک‌کردن جیب', 'برای تأیید، دوباره روی همان دکمه بزن. ۴ ثانیه فرصت داری.');
      clearTimeout(clearTimer);
      clearTimer = setTimeout(function () {
        clearArmed = 0;
        if (btn) btn.textContent = 'پاک‌کردن همه';
      }, 4000);
      return false;
    }
    HOLD.length = 0;
    save(); render();
    clearArmed = 0; clearTimeout(clearTimer);
    if (btn) btn.textContent = 'پاک‌کردن همه';
    toast('info', 'جیب پاک شد', 'دفترِ محلی خالی شد؛ از این به بعد دوباره بسازش.');
    return true;
  }

  function summaryText() {
    var v = valuation();
    var lines = ['👛 گرماسنج — جیب من'];
    if (!HOLD.length) {
      lines.push('هنوز چیزی ثبت نشده است.');
    } else {
      v.rows.forEach(function (r) {
        lines.push('• ' + r.a.fa + ': ' + qtyFa(r.h.qty) + ' واحد · خرید ' + U.fmt(r.h.buy) +
          ' · ارزش ' + (r.value != null ? U.fmt(Math.round(r.value)) : 'بدون کوت') +
          (r.value != null && r.cost > 0 ? ' (' + U.pct((r.value / r.cost - 1) * 100, 1) + ')' : ''));
      });
      if (v.priced) {
        lines.push('جمع ارزش: ' + U.fmt(Math.round(v.value)) + ' تومان · بهای تمام‌شده: ' + U.fmt(Math.round(v.cost)) + ' تومان');
        lines.push('سود/زیان اسمی: ' + (v.pnl >= 0 ? '+' : '−') + U.fmt(Math.abs(Math.round(v.pnl))) + ' تومان (' + U.pct(v.cost > 0 ? v.pnl / v.cost * 100 : 0, 1) + ')');
        lines.push('سود واقعی با تورم ' + U.fa(v.infl) + '٪: ' + (v.realPnl >= 0 ? '+' : '−') + U.fmt(Math.abs(Math.round(v.realPnl))) + ' تومان (' + U.pct(v.realCost > 0 ? v.realPnl / v.realCost * 100 : 0, 1) + ')');
      }
      if (v.missing) lines.push(U.fa(v.missing) + ' ردیف به‌خاطر نبودِ کوتِ معتبر در جمع نیامد.');
    }
    lines.push('دفترِ محلیِ مرورگر — توصیه‌ی خرید یا فروش نیست.');
    return lines.join('\n');
  }

  function init() {
    var sel = U.$('#pkAsset'), add = U.$('#pkAdd');
    if (!sel || !add || !U.$('#pkList')) return;
    sel.innerHTML = tomanAssets().map(function (a) {
      return '<option value="' + a.sym + '">' + U.esc(a.fa) + (a.sub ? ' — ' + U.esc(a.sub) : '') + '</option>';
    }).join('');
    load();
    render();

    add.addEventListener('click', function () { addFromForm(); });
    var nowBtn = U.$('#pkNow');
    if (nowBtn) nowBtn.addEventListener('click', function () {
      var q = D().quote(sel.value);
      var buyIn = U.$('#pkBuy');
      if (q && q.p > 0 && buyIn) buyIn.value = U.fmt(Math.round(q.p));
      else toast('warn', 'قیمت در دسترس نیست', 'برای این دارایی هنوز کوتِ معتبری نرسیده؛ قیمت خرید را دستی وارد کن.');
    });
    var qtyIn = U.$('#pkQty');
    if (qtyIn) qtyIn.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addFromForm(); }
    });
    var copyBtn = U.$('#pkCopy');
    if (copyBtn) copyBtn.addEventListener('click', function () {
      U.copyText(summaryText()).then(function (ok) {
        if (ok) toast('ok', 'خلاصه‌ی جیب کپی شد', 'ارزش و سود/زیان هر ردیف آماده‌ی ارسال است.');
        else toast('warn', 'کپی ممکن نشد', 'مرورگر اجازه‌ی دسترسی به کلیپ‌بورد نداد.');
      });
    });
    var clearBtn = U.$('#pkClear');
    if (clearBtn) clearBtn.addEventListener('click', clearAll);
    var list = U.$('#pkList');
    list.addEventListener('click', function (e) {
      var x = e.target.closest('.pk-x');
      if (x) removeAt(+x.dataset.i);
    });
  }

  GS.pocket = {
    init: init, render: render,
    add: addFromForm, remove: removeAt, clear: clearAll,
    holdings: function () { return HOLD.slice(); },
    valuation: valuation, summaryText: summaryText,
    LS_KEY: LS_KEY,
    _setHoldings: function (a) {
      U.store.set(LS_KEY, Array.isArray(a) ? a.slice(0, MAX_ROWS) : []);
      load(); render();
    }
  };
})();
