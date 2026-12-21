/* =========================================================
   ClearNote — طبقة الواجهة (UI layer)
   الملف: js/ui.js
   ---------------------------------------------------------
   1) مؤشر التحميل — المدار: ستة شرر بتلف وتنط على القلب (SVG + CSS فقط).
   2) شريط تنقّل واحد بروح واحدة: سفلي أفقي على الهاتف،
      ورف عمودي على الكمبيوتر، وفتحة دائرية تنتقل في الاتجاهين.
   3) تنقّل سريع: تحميل مسبق للصفحات الشقيقة، وView Transitions،
      واستعادة موضع التمرير، ومنع تكرار شاشة التحميل.
   لا يغيّر أي نص أو رابط أو وجهة موجودة، ويعمل بلا JS بشكل طبيعي.
   ========================================================= */
(function () {
  'use strict';

  var doc = document;
  var html = doc.documentElement;

  /* =========================================================
     0) بيئة الجهاز والتنقّل الداخلي
     ========================================================= */
  var mqWide = window.matchMedia ? window.matchMedia('(min-width: 900px)') : null;
  var mqReduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function isWide() { return !!(mqWide && mqWide.matches); }
  function isReduced() { return !!(mqReduce && mqReduce.matches); }
  function now() {
    return (window.performance && window.performance.now) ? window.performance.now() : Date.now();
  }

  var INTERNAL_KEY = 'cn-internal';
  var INTERNAL_MS = 8000;

  function markInternal() {
    try { sessionStorage.setItem(INTERNAL_KEY, String(Date.now())); } catch (e) { /* تجاهل */ }
  }

  /* هل وصل المستخدم من صفحة داخلية (شريط تنقّل) وليس من فتح جديد؟ */
  function isInternal() {
    try {
      var t = Number(sessionStorage.getItem(INTERNAL_KEY)) || 0;
      return t > 0 && Date.now() - t < INTERNAL_MS;
    } catch (e) { return false; }
  }

  var fromApp = isInternal();
  if (fromApp) html.classList.add('cnu-internal');

  /* =========================================================
     1) مؤشر التحميل: تجمّع النقاط
     ========================================================= */
  var START = now();

  /* هندسة المؤشر (المدار): ستة شرر على مدار واحد بتصغّر بالتدريج،
     وقلب في النص، وحلقة رقيقة بتتطلق من القلب في آخر الدورة.
     نفس الشكل اللي جوه الصفحات — الحركة كلها هناك. */
  var ORBIT = [
    { x: 0, y: -14, r: 4.4 },
    { x: 12.12, y: -7, r: 4.0 },
    { x: 12.12, y: 7, r: 3.4 },
    { x: 0, y: 14, r: 2.9 },
    { x: -12.12, y: 7, r: 2.5 },
    { x: -12.12, y: -7, r: 2.2 }
  ];

  function svgMarkup() {
    var out = '<svg viewBox="-24 -24 48 48" aria-hidden="true" focusable="false"><g class="lo-spin">';
    for (var i = 0; i < ORBIT.length; i++) {
      out += '<circle class="lo-dot" r="' + ORBIT[i].r + '" style="--x:' + ORBIT[i].x + 'px;--y:' + ORBIT[i].y + 'px;--i:' + i + '"/>';
    }
    out += '</g><circle class="lo-core" r="6.2"/>'
      + '<circle class="lo-halo" r="10.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
    return out;
  }

  function inline(size) {
    var cls = 'cnu-loader' + (size ? ' cnu-loader--' + size : '');
    return '<span class="' + cls + '" role="status" aria-label="جارٍ التحميل">' + svgMarkup() + '</span>';
  }

  /* يستبدل أي عنصر <... data-cnu-loader="sm|md|lg|onDark"> بالمؤشر */
  function mount(root) {
    var scope = root || doc;
    var nodes = scope.querySelectorAll('[data-cnu-loader]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var spec = el.getAttribute('data-cnu-loader') || 'lg';
      var cls = 'cnu-loader';
      spec.split(/\s+/).forEach(function (s) { if (s) cls += ' cnu-loader--' + s; });
      el.innerHTML = '<span class="' + cls + '" role="status" aria-label="جارٍ التحميل">' + svgMarkup() + '</span>';
      el.classList.add('cnu-loader-slot');
      el.removeAttribute('data-cnu-loader');
    }
  }

  /* =========================================================
     2) شاشة الانتظار: كم تبقى ظاهرة؟
     ---------------------------------------------------------
     - أول فتح للصفحة (أي مقاس): الستارة تتشال لحظة ما الصفحة
       تجهز، والمؤشر بيكمل دورته كاملة فوق الصفحة وبعدها يتلاشى.
       يعني المؤشر بيتشاف مرة كاملة، والصفحة مش محجوزة ولا ثانية.
     - تنقّل داخلي بين تبويبين: الصفحة مخزّنة بالفعل، نبضة قصيرة.
     - لو الصفحة مش جاهزة (تحميل بطيء): الستارة تفضل لحد ما تجهز،
       مع إعادة المحاولة زي ما هي.
     ========================================================= */
  var CYCLE = 2000;   /* مدة دورة المؤشر (المدار) في الستايل الجوه الصفحة */

  function holdFor(ms) {
    var base = (typeof ms === 'number' && ms >= 0) ? ms : 820;
    /* لو الجهاز طالب تقليل الحركة، مفيش دورة بنستناها أصلًا */
    if (isReduced()) return 0;
    /* التنقّل الداخلي: نبضة قصيرة */
    if (fromApp) return Math.min(base, 240);
    /* أول فتح: الصفحة تبان لحظة ما تجهز — مفيش أي حجز عليها.
       المؤشر بيكمل دورته فوق الصفحة (hide بتتكفل بالباقي). */
    return 0;
  }

  function afterMin(fn, ms) {
    var wait = Math.max(0, holdFor(ms) - (now() - START));
    return window.setTimeout(fn, wait);
  }

  /* هل خلصت دورة كاملة من حركة المؤشر اللي جوه العنصر؟
     بنسأل الحركة نفسها (Web Animations API) بدل ما نفترض توقيت.
     لو المتصفح ما بيدعمهاش، أو مفيش حركة، نكمّل فورًا. */
  function cycleDone(el) {
    if (!el || !el.getAnimations) return true;
    var list;
    try { list = el.getAnimations({ subtree: true }); } catch (e) { return true; }
    if (!list || !list.length) return true;
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      var t = (a.effect && a.effect.getTiming) ? a.effect.getTiming() : null;
      if (!t || !t.iterations) continue;
      var dur = t.duration;
      if (typeof dur !== 'number' || !isFinite(dur) || dur <= 0) continue;
      /* currentTime لازم يعدّي المدة + تأخير النقطة دي، يعني دورة كاملة */
      if ((a.currentTime || 0) < dur + (t.delay || 0)) return false;
    }
    return true;
  }

  /* إخفاء ناعم: لا يقبل اللمس أبدًا، ويخرج من الرسم بعد التلاشي */
  function fadeOut(el) {
    el.setAttribute('data-cnu-gone', '1');
    el.setAttribute('aria-hidden', 'true');
    el.classList.add('cnu-gone');
    window.setTimeout(function () { el.style.display = 'none'; }, 240);
  }

  /* الستارة (الخلفية والنص) تتشال، والمؤشر يكمل دورته فوق الصفحة */
  function clearCurtain(el) {
    el.classList.add('cnu-clear');
  }

  function hide(el) {
    if (!el || el.getAttribute('data-cnu-gone') === '1' || el.getAttribute('data-cnu-wait') === '1') return;
    /* التنقّل الداخلي: الصفحة مخزّنة بالفعل، فمفيش دورة بنستناها */
    if (fromApp || cycleDone(el)) { fadeOut(el); return; }
    /* الصفحة جاهزة والمؤشر لسه في نص دورته: الصفحة تبان فورًا،
       والمؤشر يكمل دورته فوقها وبعدها يتلاشى. الصفحة مش مستنية حاجة. */
    clearCurtain(el);
    /* سقف أمان 4 ثوانٍ: لو الحركة متوقفة (تاب في الخلفية مثلاً)
       المؤشر يختفي برضه، وما يفضلش معلّق أبدًا. */
    el.setAttribute('data-cnu-wait', '1');
    var deadline = now() + 4000;
    (function poll() {
      if (cycleDone(el) || now() > deadline) {
        el.removeAttribute('data-cnu-wait');
        fadeOut(el);
        return;
      }
      window.setTimeout(poll, 40);
    })();
  }

  /* شبكة أمان: إذا طال الانتظار تظهر إعادة المحاولة بدل التعليق */
  function watch(el, ms) {
    if (!el) return;
    window.setTimeout(function () {
      if (el.getAttribute('data-cnu-gone') === '1') return;
      el.classList.add('cnu-slow');
      if (el.querySelector('.cnu-retry')) return;
      var box = doc.createElement('div');
      box.className = 'cnu-slow-box';
      var txt = doc.createElement('p');
      txt.className = 'cnu-slow-text';
      txt.textContent = 'الاتصال بطيء';
      var btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'cnu-retry';
      btn.textContent = 'إعادة المحاولة';
      btn.addEventListener('click', function () { window.location.reload(); });
      box.appendChild(txt);
      box.appendChild(btn);
      el.appendChild(box);
    }, ms || 4500);
  }

  /* =========================================================
     3) الرف: شريط أفقي على الهاتف، ورف عمودي على الكمبيوتر
     ---------------------------------------------------------
     نفس الهندسة في الاتجاهين: حبّة دائرية بارزة، وفتحة في
     حافة الرف حولها، والفتحة تنتقل بحركة واحدة عند تغيير العنصر.
     ========================================================= */
  var NS = 'http://www.w3.org/2000/svg';
  /* الشريط الأفقي (الهاتف): حبّة 40px وفتحة نصف قطرها 27px */
  var R = 20, GAP = 7, RG = R + GAP, OUT = 2, CR = 12, CRV = 16;
  /* الرف العمودي (الكمبيوتر): نفس الهندسة بمقاسات أنحف —
     حبّة 30px وفتحة نصف قطرها 20px. لازم تطابق css/ui.css */
  var RV = 15, RGV = 20, CRV_V = 14;

  function arcSeg(cx, cy, r, a0, a1, out) {
    var n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2)));
    var da = (a1 - a0) / n, k = 4 / 3 * Math.tan(da / 4);
    for (var i = 0; i < n; i++) {
      var s = a0 + i * da, e = s + da;
      var x0 = cx + r * Math.cos(s), y0 = cy + r * Math.sin(s);
      var x1 = cx + r * Math.cos(e), y1 = cy + r * Math.sin(e);
      out.push('C' + (x0 - r * Math.sin(s) * k).toFixed(2) + ',' + (y0 + r * Math.cos(s) * k).toFixed(2) +
        ' ' + (x1 + r * Math.sin(e) * k).toFixed(2) + ',' + (y1 - r * Math.cos(e) * k).toFixed(2) +
        ' ' + x1.toFixed(2) + ',' + y1.toFixed(2));
    }
  }

  /* الشريط الأفقي: الفتحة في الحافة العليا عند x */
  function pathH(W, H, x) {
    var dy = -OUT, dx = Math.sqrt(Math.max(1, RG * RG - dy * dy));
    var phi = 0.42, f = Math.min(22, Math.max(12, (W - 2 * dx) * 0.18));
    var a1 = Math.atan2(-dy, -dx), a2 = Math.atan2(-dy, dx);
    var aL = a1 - phi, aR = a2 + phi;
    var x1 = x - dx, x2 = x + dx;
    var pL = [x + RG * Math.cos(aL), -OUT + RG * Math.sin(aL)];
    var pR = [x + RG * Math.cos(aR), -OUT + RG * Math.sin(aR)];
    var tL = [-Math.sin(aL), Math.cos(aL)];
    var tR = [-Math.sin(aR), Math.cos(aR)];
    var startL = Math.max(x1 - f, CR), startR = Math.min(x2 + f, W - CR);
    var kR = Math.max(8, Math.abs(startR - pR[0]) * 0.5);
    var kL = Math.max(8, Math.abs(pL[0] - startL) * 0.5);
    var d = ['M' + (W - CR).toFixed(2) + ',0'];
    d.push('L' + startR.toFixed(2) + ',0');
    d.push('C' + (startR - kR).toFixed(2) + ',0 ' + (pR[0] - tR[0] * kR).toFixed(2) + ',' + (pR[1] - tR[1] * kR).toFixed(2) + ' ' + pR[0].toFixed(2) + ',' + pR[1].toFixed(2));
    arcSeg(x, -OUT, RG, aR, aL, d);
    d.push('C' + (pL[0] + tL[0] * kL).toFixed(2) + ',' + (pL[1] + tL[1] * kL).toFixed(2) + ' ' + (startL + kL).toFixed(2) + ',0 ' + startL.toFixed(2) + ',0');
    d.push('L' + CR.toFixed(2) + ',0');
    d.push('A' + CR + ',' + CR + ' 0 0 0 0,' + CR);
    d.push('L0,' + (H - CR) + 'A' + CR + ',' + CR + ' 0 0 0 ' + CR + ',' + H);
    d.push('L' + (W - CR) + ',' + H + 'A' + CR + ',' + CR + ' 0 0 0 ' + W + ',' + (H - CR));
    d.push('L' + W + ',' + CR + 'A' + CR + ',' + CR + ' 0 0 0 ' + (W - CR) + ',0 Z');
    return d.join('');
  }

  /* الرف العمودي: فتحة نصف دائرية في الحافة الداخلية عند y.
     الحبّة تجلس في منتصفها، نصفها داخل الرف ونصفها ناحية المحتوى،
     وحولها فاصل من لون الصفحة — نفس فكرة الشريط السفلي بالضبط. */
  function pathV(W, H, y, side) {
    var c = CRV_V, d = [];
    if (side === 'right') {
      d.push('M' + (W - c) + ',0');
      d.push('L' + c + ',0');
      d.push('A' + c + ',' + c + ' 0 0 0 0,' + c);
      d.push('L0,' + (H - c));
      d.push('A' + c + ',' + c + ' 0 0 0 ' + c + ',' + H);
      d.push('L' + (W - c) + ',' + H);
      d.push('A' + c + ',' + c + ' 0 0 0 ' + W + ',' + (H - c));
      d.push('L' + W + ',' + (y + RGV).toFixed(2));
      arcSeg(W, y, RGV, Math.PI / 2, 3 * Math.PI / 2, d);
      d.push('L' + W + ',' + c);
      d.push('A' + c + ',' + c + ' 0 0 0 ' + (W - c) + ',0 Z');
    } else {
      d.push('M' + (W - c) + ',0');
      d.push('L' + c + ',0');
      d.push('A' + c + ',' + c + ' 0 0 0 0,' + c);
      d.push('L0,' + (y - RGV).toFixed(2));
      arcSeg(0, y, RGV, -Math.PI / 2, Math.PI / 2, d);
      d.push('L0,' + (H - c));
      d.push('A' + c + ',' + c + ' 0 0 0 ' + c + ',' + H);
      d.push('L' + (W - c) + ',' + H);
      d.push('A' + c + ',' + c + ' 0 0 0 ' + W + ',' + (H - c));
      d.push('L' + W + ',0 Z');
    }
    return d.join('');
  }

  function itemsOf(nav) {
    return [].filter.call(nav.children, function (el) {
      return el.tagName === 'A' || el.tagName === 'BUTTON';
    });
  }

  function iconOf(el) {
    return el ? el.querySelector('i, svg') : null;
  }

  function sideOf(nav) {
    var dir = '';
    try { dir = window.getComputedStyle(nav).direction || ''; } catch (e) { /* تجاهل */ }
    return dir === 'ltr' ? 'right' : 'left';
  }

  function upgradeRail(nav) {
    if (!nav || nav.dataset.cnuRail === '1') return;
    var items = itemsOf(nav);
    if (items.length < 2) return;

    nav.dataset.cnuRail = '1';
    var vertical = String(window.getComputedStyle(nav).flexDirection || '').indexOf('column') === 0;
    nav.classList.add('cnu-rail', vertical ? 'cnu-rail--v' : 'cnu-rail--h');
    if (vertical) nav.classList.add(sideOf(nav) === 'right' ? 'cnu-notch-right' : 'cnu-notch-left');
    /* نصف قطر الفتحة متاح للتنسيق والقياس (نفس الرقم المستخدم في الرسم) */
    nav.style.setProperty('--cnu-notch-r', (vertical ? RGV : RG) + 'px');

    var svg = doc.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'cnu-rail-svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('preserveAspectRatio', 'none');
    var path = doc.createElementNS(NS, 'path');
    path.setAttribute('class', 'cnu-rail-path');
    svg.appendChild(path);

    var disc = doc.createElement('span');
    disc.className = 'cnu-disc';
    disc.setAttribute('aria-hidden', 'true');

    nav.insertBefore(svg, nav.firstChild);
    nav.insertBefore(disc, nav.firstChild);

    var W = 0, H = 0, cur = 0, raf = 0, side = sideOf(nav);

    function activeItem() {
      for (var i = 0; i < items.length; i++) {
        if (items[i].classList.contains('active') || items[i].getAttribute('aria-current') === 'page') return items[i];
      }
      return null;
    }

    function posOf(el) {
      var nr = nav.getBoundingClientRect();
      var ico = iconOf(el);
      var er = el.getBoundingClientRect();
      var ir = ico ? ico.getBoundingClientRect() : er;
      if (vertical) return (ir.top - nr.top) + ir.height / 2;
      return (er.left - nr.left) + er.width / 2;
    }

    function paint(pos) {
      cur = pos;
      if (vertical) {
        disc.style.transform = 'translate3d(' + (-RV) + 'px,' + (pos - RV).toFixed(2) + 'px,0)';
        path.setAttribute('d', pathV(W, H, pos, side));
      } else {
        disc.style.transform = 'translate3d(' + (pos - R).toFixed(2) + 'px,' + (-OUT - R) + 'px,0)';
        path.setAttribute('d', pathH(W, H, pos));
      }
    }

    function animate(to) {
      window.cancelAnimationFrame(raf);
      var from = cur, t0 = now(), dur = 470;
      function step() {
        var p = Math.min(1, (now() - t0) / dur);
        var e = 1 - Math.pow(1 - p, 3);
        paint(from + (to - from) * e);
        if (p < 1) raf = window.requestAnimationFrame(step);
        else paint(to);
      }
      raf = window.requestAnimationFrame(step);
    }

    function measure() {
      var r = nav.getBoundingClientRect();
      W = Math.round(r.width);
      H = Math.round(r.height);
      if (W < 2 || H < 2) return false;
      svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      svg.setAttribute('width', String(W));
      svg.setAttribute('height', String(H));
      return true;
    }

    function sync(instant) {
      if (!measure()) return;
      var act = activeItem();
      if (!act) return;
      var target = posOf(act);

      var ico = iconOf(act);
      disc.textContent = '';
      if (ico) {
        var clone = ico.cloneNode(true);
        if (clone.tagName === 'I') clone.className = ico.className;
        disc.appendChild(clone);
      }
      for (var i = 0; i < items.length; i++) items[i].classList.toggle('cnu-on', items[i] === act);
      disc.classList.remove('cnu-swap');
      void disc.offsetWidth;
      disc.classList.add('cnu-swap');

      if (instant || isReduced() || Math.abs(target - cur) < 0.5) { paint(target); return; }
      animate(target);
    }

    sync(true);

    if (window.ResizeObserver) {
      new window.ResizeObserver(function () { sync(true); }).observe(nav);
    }
    window.addEventListener('resize', function () { sync(true); }, { passive: true });
    new window.MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        if (items.indexOf(muts[i].target) >= 0) { sync(false); return; }
      }
    }).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class', 'aria-current'] });
  }

  function upgradeRails(root) {
    var scope = root || doc;
    var list = scope.querySelectorAll('.cnu-rail, .bottom-nav, .side-nav, [data-cnu-rail]');
    for (var i = 0; i < list.length; i++) upgradeRail(list[i]);
  }

  /* رف عمودي للكمبيوتر على الصفحات التي لا تملك واحدًا:
     يُنسخ من شريط الهاتف نفسه (نفس العناصر، نفس الوجهات). */
  function mirrorRail() {
    if (!doc.body || !doc.body.hasAttribute('data-cnu-side')) return;
    if (doc.querySelector('.side-nav, .cnu-rail--v')) return;
    var bar = doc.querySelector('.bottom-nav');
    if (!bar) return;
    var side = doc.createElement('aside');
    side.className = 'cnu-rail cnu-rail--v cnu-rail--full';
    side.setAttribute('aria-label', bar.getAttribute('aria-label') || 'التنقل الرئيسي');
    var items = itemsOf(bar);
    for (var i = 0; i < items.length; i++) {
      var src = items[i];
      var copy = src.cloneNode(true);
      copy.classList.toggle('active', src.classList.contains('active'));
      if (src.getAttribute('aria-current') === 'page') copy.setAttribute('aria-current', 'page');
      side.appendChild(copy);
    }
    doc.body.appendChild(side);
    return side;
  }

  /* =========================================================
     4) تنقّل أسرع بين الصفحات
     ========================================================= */
  var NAV_ENTRY = (function () {
    try { return window.performance.getEntriesByType('navigation')[0] || null; } catch (e) { return null; }
  })();

  function slowNetwork() {
    var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!c) return false;
    if (c.saveData) return true;
    return /(^|-)2g$/.test(String(c.effectiveType || ''));
  }

  function isPageLink(url) {
    if (url.origin !== window.location.origin) return false;
    if (!/\.html?$/i.test(url.pathname)) return false;
    return true;
  }

  /* تحميل مسبق صامت للصفحات الشقيقة في وقت الفراغ.
     المصادر: روابط <a> في الصفحة، ثم ما تعلنه الصفحة في data-cnu-prefetch
     (لأن بعض أزرار التنقل تُنفّذ JS ولا تحمل href). */
  function prefetch() {
    if (slowNetwork()) return;
    var seen = {}, urls = [];
    function add(href) {
      var url;
      try { url = new URL(href, window.location.href); } catch (e) { return; }
      if (!isPageLink(url)) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      var key = url.pathname + url.search;
      if (seen[key]) return;
      seen[key] = 1;
      urls.push(url.href);
    }
    var extra = (doc.body && doc.body.getAttribute('data-cnu-prefetch')) || '';
    extra.split(/\s+/).forEach(function (h) { if (h) add(h); });
    var links = doc.querySelectorAll('a[href]');
    for (var i = 0; i < links.length; i++) {
      var raw = links[i].getAttribute('href');
      if (!raw || raw.charAt(0) === '#') continue;
      add(raw);
    }
    var at = 0;
    function next() {
      if (at >= urls.length) return;
      var target = urls[at++];
      fetch(target, { credentials: 'same-origin', cache: 'force-cache', priority: 'low' })
        .catch(function () { /* تجاهل */ })
        .then(function () { window.setTimeout(next, 90); });
    }
    next();
  }

  /* موضع التمرير: يُحفظ عند المغادرة، ويُستعاد عند العودة */
  var SCROLL_KEY = 'cn-scroll';
  function scrollMap() {
    try { return JSON.parse(sessionStorage.getItem(SCROLL_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function pageKey() { return window.location.pathname + window.location.search; }
  function saveScroll() {
    var map = scrollMap();
    map[pageKey()] = Math.max(0, Math.round(window.pageYOffset || 0));
    try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify(map)); } catch (e) { /* تجاهل */ }
  }
  function restoreScroll() {
    if (!fromApp) return;
    var saved = scrollMap()[pageKey()];
    if (!saved || saved < 40) return;
    var tries = 0;
    (function attempt() {
      window.scrollTo(0, saved);
      if (++tries < 4) window.setTimeout(attempt, 180);
    })();
  }

  /* =========================================================
     5) التشغيل
     ========================================================= */
  window.CNU = {
    inline: inline,
    mount: mount,
    afterMin: afterMin,
    holdFor: holdFor,
    hide: hide,
    watch: watch,
    rail: upgradeRail,
    rails: upgradeRails,
    prefetch: prefetch
  };

  /* يلتقط أي مؤشر يُضاف لاحقًا عبر innerHTML (قوائم، لوحات، صفوف) */
  if (window.MutationObserver) {
    new window.MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var added = muts[i].addedNodes;
        for (var k = 0; k < added.length; k++) {
          var n = added[k];
          if (n.nodeType !== 1) continue;
          if (n.hasAttribute && n.hasAttribute('data-cnu-loader')) { mount(n.parentNode || doc); return; }
          if (n.querySelector && n.querySelector('[data-cnu-loader]')) { mount(n); return; }
        }
      }
    }).observe(html, { childList: true, subtree: true });
  }

  function boot() {
    mount(doc);
    mirrorRail();
    upgradeRails(doc);

    var overlay = doc.getElementById('loadingOverlay');
    if (overlay) watch(overlay, isWide() ? 4000 : 6000);

    if ('scrollRestoration' in window.history) {
      try { window.history.scrollRestoration = 'manual'; } catch (e) { /* تجاهل */ }
    }
    restoreScroll();

    if (window.requestIdleCallback) window.requestIdleCallback(prefetch, { timeout: 3000 });
    else window.setTimeout(prefetch, 1400);
  }

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  /* أي ضغطة على رابط داخلي: نعرف أنها تنقّل داخلي، ونحفظ موضع التمرير */
  doc.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var el = e.target;
    while (el && el !== doc && el.tagName !== 'A') el = el.parentNode;
    if (!el || el.tagName !== 'A') return;
    if (el.target && el.target !== '_self') return;
    if (el.hasAttribute('download')) return;
    var url;
    try { url = new URL(el.href, window.location.href); } catch (err) { return; }
    if (!isPageLink(url)) return;
    markInternal();
    saveScroll();
  }, true);

  window.addEventListener('pagehide', saveScroll);
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    var overlay = doc.getElementById('loadingOverlay');
    if (overlay) hide(overlay);
  });
})();
