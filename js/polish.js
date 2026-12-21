/* =========================================================
   ClearNote — محرك الحركة التقديمية (Progressive Polish)
   الملف: js/polish.js
   ---------------------------------------------------------
   وظيفته الوحيدة:
   1) يضع اسم الصفحة الحالية على <html data-cnp-page="...">
      لتخصيص الحركة لكل صفحة من css/polish.css.
   2) يكشف العناصر التي تبدأ أسفل الشاشة عند التمرير إليها
      (IntersectionObserver)، ويضيف لها الصنف cnp-in مرة واحدة.
   3) يتابع العناصر التي تُضاف لاحقاً (مثل بطاقات المحتوى
      التي يبنيها app.html) فيُظهرها بسلاسة.

   ضمانات الأمان:
   - لا يخفي أي عنصر ظاهر على الشاشة وقت التحميل.
   - لا يغيّر أي بنية HTML ولا أي نص.
   - إذا لم يعمل، أو لم يدعم المتصفح IntersectionObserver،
     تظهر الصفحة كاملة بشكلها الطبيعي.
   - لا يلمس عناصر محرك الحركة الأصلي data-cnm-enter.
   - يوجد مؤقت أمان يكشف كل شيء بعد 5 ثوانٍ مهما حدث.
   - يحترم "تقليل الحركة" في الجهاز فيتوقف تماماً.
   ========================================================= */
(function () {
  'use strict';

  var doc = document.documentElement;
  if (!doc || !document.body) return;

  /* ---------- 1) اسم الصفحة ---------- */
  var file = (window.location.pathname.split('/').pop() || 'index.html').toLowerCase();
  var page = file.replace(/\.html?$/, '') || 'index';
  doc.setAttribute('data-cnp-page', page);

  /* ---------- 2) احترام إعداد الجهاز ---------- */
  var reduceQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  if (reduceQuery && reduceQuery.matches) return;
  if (!('IntersectionObserver' in window)) return;

  doc.classList.add('cnp-js');

  /* ---------- 3) العناصر التي تُكشف عند التمرير ---------- */
  var SELECTOR = [
    '.section',
    '.card-item',
    '.feat',
    '.stat-card',
    '.quick-card',
    '.sub-card',
    '.help-tile',
    '.info-card',
    '.more',
    'details',
    '.content-grid > *',
    'main > section'
  ].join(',');

  var io = new IntersectionObserver(function (entries) {
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      if (!entry.isIntersecting) continue;
      io.unobserve(entry.target);
      reveal(entry.target);
    }
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.05 });

  function reveal(el) {
    if (!el || el.nodeType !== 1) return;
    el.classList.remove('cnp-pending');
    el.classList.add('cnp-in');
  }

  function eligible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.hasAttribute('data-cnm-enter')) return false;   /* محرك الحركة الأصلي يتولاه */
    if (el.classList.contains('cnp-in')) return false;
    if (el.classList.contains('cnp-pending')) return false;
    return true;
  }

  function hasSize(el) {
    var r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  }

  function belowFold(el) {
    return el.getBoundingClientRect().top > window.innerHeight * 0.92;
  }

  /* الجولة الأولى: لا نخفي أي شيء ظاهر الآن،
     ونتولى فقط ما هو أسفل الشاشة. */
  function initialScan() {
    var nodes = document.querySelectorAll(SELECTOR);
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (!eligible(el) || !hasSize(el)) continue;
      if (belowFold(el)) {
        el.classList.add('cnp-pending');
        io.observe(el);
      }
    }
  }

  /* العناصر الجديدة: إن كانت أسفل الشاشة تُكشف عند الوصول إليها،
     وإن كانت ظاهرة الآن تظهر بحركة قصيرة (لم تكن موجودة قبلها). */
  function scanAdded(roots) {
    for (var i = 0; i < roots.length; i++) {
      var root = roots[i];
      if (!root || root.nodeType !== 1) continue;
      var list = [];
      if (root.matches && root.matches(SELECTOR)) list.push(root);
      if (root.querySelectorAll) {
        var inner = root.querySelectorAll(SELECTOR);
        for (var j = 0; j < inner.length; j++) list.push(inner[j]);
      }
      for (var k = 0; k < list.length; k++) {
        var el = list[k];
        if (!eligible(el) || !hasSize(el)) continue;
        if (belowFold(el)) {
          el.classList.add('cnp-pending');
          io.observe(el);
        } else {
          reveal(el);
        }
      }
    }
  }

  /* ---------- 4) متابعة المحتوى الذي يُضاف لاحقاً ---------- */
  var frame = 0;
  var pendingRoots = [];

  function flush() {
    frame = 0;
    var roots = pendingRoots;
    pendingRoots = [];
    if (roots.length) scanAdded(roots);
  }

  var mo = new MutationObserver(function (mutations) {
    for (var i = 0; i < mutations.length; i++) {
      var added = mutations[i].addedNodes;
      for (var j = 0; j < added.length; j++) {
        if (added[j].nodeType === 1) pendingRoots.push(added[j]);
      }
    }
    if (!pendingRoots.length) return;
    if (!frame) frame = window.requestAnimationFrame(flush);
  });

  /* ---------- 5) مؤقت أمان ----------
     مهما حدث، لا يبقى أي محتوى مخفياً. */
  var failsafe = window.setTimeout(function () {
    var hidden = document.querySelectorAll('.cnp-pending');
    for (var i = 0; i < hidden.length; i++) reveal(hidden[i]);
  }, 5000);

  /* ---------- 6) التشغيل ---------- */
  function start() {
    initialScan();
    try {
      mo.observe(document.body, { childList: true, subtree: true });
    } catch (e) { /* تجاهل: الصفحة تعمل بشكلها الطبيعي */ }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }

  /* عند الرجوع من ذاكرة التصفح السريع: أظهر كل شيء فوراً */
  window.addEventListener('pageshow', function (event) {
    if (!event.persisted) return;
    window.clearTimeout(failsafe);
    var hidden = document.querySelectorAll('.cnp-pending');
    for (var i = 0; i < hidden.length; i++) reveal(hidden[i]);
  });

  /* إعادة المحاولة بعد اكتمال تحميل الصور والخطوط */
  window.addEventListener('load', function () {
    window.setTimeout(initialScan, 300);
  }, { once: true });
})();
