/* =========================================================
   ClearNote — محرك الحركة (Motion Engine)
   الملف: js/motion.js
   ---------------------------------------------------------
   الاستخدام (سيُربط بـ app.html لاحقاً):
   <link rel="stylesheet" href="css/motion.css">
   <script type="module" src="js/motion.js"></script>

   - <h1 data-cnm-type>...</h1>            كتابة العنوان الرئيسي (مرة واحدة في الجلسة)
   - <div data-cnm-enter="right">...</div> ظهور العنصر من اليمين
     الاتجاهات: bottom | top | right | left | zoom
   - <div data-cnm-enter="left" data-cnm-delay="120">  تأخير إضافي بالمللي ثانية
   - CNM.enter(view)        تشغيل ظهور العناصر داخل قسم تم إظهاره الآن
   - CNM.enter(view, {replay:true})  إعادة تشغيل الظهور
   - CNM.dropIn(menu)       فتح قائمة منسدلة بحركة
   - CNM.dropOut(menu, fn)  إغلاق القائمة ثم استدعاء fn (تخفيها أنت بعدها)
   - CNM.staggerIn(list)    ظهور عناصر القائمة واحداً بعد آخر
   - CNM.runSplash({force:true})  عرض الشاشة الافتتاحية من جديد للاختبار

   تحذير مهم:
   لا تضع data-cnm-enter على عنصر له transform خاص به في styles.css
   (مثل نافذة منتصف الشاشة). المحرك يتجاهل هذه العناصر تلقائياً
   حتى لا تقفز من مكانها.
   ========================================================= */

const KEYS = Object.freeze({
  splash: 'cnm-splash-seen',
  typed: 'cnm-typed:'
});

const TIMING = Object.freeze({
  splashTotal: 2500,          // المدة الكاملة للشاشة الافتتاحية
  splashLeave: 1900,          // بداية الانسحاب
  splashRemoveAfterSkip: 600, // مدة الانسحاب عند التخطي
  splashTotalReduced: 900,    // عند تفعيل تقليل الحركة
  splashLeaveReduced: 500,
  dropOutMs: 200,             // يطابق مدة cnm-drop-out في CSS
  enterDurationMs: 1000,       // يطابق --cnm-dur في CSS
  enterStepMs: 270             // يطابق --cnm-stagger في CSS
});

const ENTER_CLASS = Object.freeze({
  bottom: 'cnm-from-bottom',
  top: 'cnm-from-top',
  right: 'cnm-from-right',
  left: 'cnm-from-left',
  zoom: 'cnm-zoom'
});

const SPLASH_NAME = 'ClearNote';
const SPLASH_LOGO = 'logo.png';

const dropTimers = new WeakMap();
let splashPending = null;

/* ---------- أدوات مساعدة ---------- */

const reduceQuery = (typeof window !== 'undefined' && window.matchMedia)
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

export function prefersReducedMotion() {
  return !!(reduceQuery && reduceQuery.matches);
}

function storageGet(key) {
  try { return sessionStorage.getItem(key); } catch (e) { return null; }
}

function storageSet(key, value) {
  try { sessionStorage.setItem(key, value); } catch (e) { /* تجاهل */ }
}

function make(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function isVisible(el) {
  return !!el && el.getClientRects().length > 0;
}

function reflow(el) {
  void el.offsetWidth;
}

function restartClass(el, className) {
  el.classList.remove(className);
  reflow(el);
  el.classList.add(className);
}

/* =========================================================
   1) الشاشة الافتتاحية
   ========================================================= */

function buildSplash(logoSrc) {
  const root = make('div', 'cnm-splash');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', SPLASH_NAME);

  const glow = make('div', 'cnm-splash-glow');

  const inner = make('div', 'cnm-splash-inner');

  const logo = make('img', 'cnm-splash-logo');
  logo.src = logoSrc;
  logo.alt = '';
  logo.draggable = false;
  logo.decoding = 'async';
  // إذا لم يُعثر على الشعار تختفي الصورة فقط، ويبقى الاسم
  logo.addEventListener('error', () => logo.remove());

  const name = make('p', 'cnm-splash-name');
  name.setAttribute('aria-hidden', 'true');
  [...SPLASH_NAME].forEach((ch, i) => {
    const letter = make('span', 'cnm-ch');
    letter.textContent = ch;
    letter.style.setProperty('--i', String(i));
    name.appendChild(letter);
  });
  const caretWrap = make('span', 'cnm-caret-wrap');
  caretWrap.appendChild(make('span', 'cnm-caret'));
  name.appendChild(caretWrap);

  inner.append(logo, name);

  const hint = make('div', 'cnm-splash-hint');
  hint.textContent = 'اضغط للتخطي';

  root.append(glow, inner, hint);
  return root;
}

/**
 * يعرض الشاشة الافتتاحية مرة واحدة في الجلسة.
 * يعيد Promise تنتهي عند إزالة الشاشة (true) أو عدم عرضها (false).
 */
export function runSplash(options = {}) {
  if (splashPending) return splashPending;

  const force = options.force === true;
  if (!force && storageGet(KEYS.splash) === '1') {
    return Promise.resolve(false);
  }
  storageSet(KEYS.splash, '1');

  const logoSrc = options.logoSrc || SPLASH_LOGO;
  const reduced = prefersReducedMotion();
  const leaveAt = reduced ? TIMING.splashLeaveReduced : TIMING.splashLeave;
  const removeAt = reduced ? TIMING.splashTotalReduced : TIMING.splashTotal;

  splashPending = new Promise((resolve) => {
    const html = document.documentElement;
    let root = null;
    let finished = false;
    let leaving = false;
    const timers = [];

    const onKey = (e) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        skip();
      }
    };

    const cleanup = () => {
      if (finished) return;
      finished = true;
      timers.forEach(clearTimeout);
      document.removeEventListener('keydown', onKey, true);
      if (root) root.remove();
      html.classList.remove('cnm-lock');
      splashPending = null;
      resolve(true);
    };

    const leave = () => {
      if (leaving || finished || !root) return;
      leaving = true;
      root.classList.add('is-leaving');
    };

    const skip = () => {
      if (finished) return;
      timers.forEach(clearTimeout);
      timers.length = 0;
      leave();
      timers.push(setTimeout(cleanup, TIMING.splashRemoveAfterSkip));
    };

    try {
      root = buildSplash(logoSrc);
      root.addEventListener('click', skip);
      (document.body || html).appendChild(root);
      html.classList.add('cnm-lock');
      document.addEventListener('keydown', onKey, true);
      timers.push(setTimeout(leave, leaveAt));
      timers.push(setTimeout(cleanup, removeAt));
    } catch (err) {
      console.warn('[ClearNote motion] تم تخطي الشاشة الافتتاحية:', err);
      cleanup();
    }
  });

  return splashPending;
}

/* =========================================================
   2) ظهور العناصر من الاتجاهات
   ========================================================= */

function canTakeEnter(el) {
  const cs = getComputedStyle(el);
  // عنصر له transform خاص به: نتجاوزه لئلا يقفز من مكانه
  if (cs.transform && cs.transform !== 'none') return false;
  // عنصر عليه حركة أخرى من مكان آخر: لا نتدخل
  if (cs.animationName && cs.animationName !== 'none') return false;
  return true;
}

function startEnter(el, index, replay) {
  if (replay) {
    el.classList.remove('cnm-enter', 'cnm-done', ...Object.values(ENTER_CLASS));
  }
  if (!canTakeEnter(el)) return;

  const key = ENTER_CLASS[el.dataset.cnmEnter] ? el.dataset.cnmEnter : 'bottom';
  const delay = Number(el.dataset.cnmDelay) || 0;

  el.style.setProperty('--i', String(index));
  if (delay) el.style.setProperty('--cnm-delay', delay + 'ms');
  el.classList.add('cnm-enter', ENTER_CLASS[key]);

  const done = () => el.classList.add('cnm-done');
  const fallback = setTimeout(done, TIMING.enterDurationMs + index * TIMING.enterStepMs + delay + 200);
  el.addEventListener('animationend', function onEnd(e) {
    if (e.target !== el) return;
    el.removeEventListener('animationend', onEnd);
    clearTimeout(fallback);
    done();
  });
}

/**
 * يشغّل ظهور كل عنصر فيه data-cnm-enter داخل root.
 * العناصر المخفية تُتجاهل، ويُشغَّل ظهورها لاحقاً عند استدعاء enter لقسمها.
 */
export function enter(root = document, options = {}) {
  const scope = root && root.querySelectorAll ? root : document;
  const replay = options.replay === true;
  const counters = new Map();

  scope.querySelectorAll('[data-cnm-enter]').forEach((el) => {
    if (!replay && el.classList.contains('cnm-enter')) return;
    if (!isVisible(el)) return;

    const parent = el.parentElement;
    const index = counters.get(parent) || 0;
    counters.set(parent, index + 1);

    startEnter(el, index, replay);
  });
}

/* =========================================================
   3) القوائم المنسدلة
   ========================================================= */

/** يفتح القائمة: اعرضها أولاً بنفسك (display) ثم استدعِ هذه الدالة. */
export function dropIn(el) {
  if (!el) return;

  const pending = dropTimers.get(el);
  if (pending) {
    clearTimeout(pending);
    dropTimers.delete(el);
  }

  el.classList.remove('is-closing', 'cnm-drop');
  reflow(el);
  el.classList.add('cnm-drop');

  const items = Array.from(el.children);
  items.forEach((child, i) => {
    child.classList.remove('cnm-drop-item');
    child.style.setProperty('--i', String(i));
  });
  reflow(el);
  items.forEach((child) => child.classList.add('cnm-drop-item'));
}

/**
 * يغلق القائمة بحركة ثم يستدعي onDone لتخفيها.
 * إذا أُعيد فتحها أثناء الإغلاق لا يُستدعى onDone.
 */
export function dropOut(el, onDone) {
  return new Promise((resolve) => {
    const finish = () => {
      if (el) el.classList.remove('cnm-drop', 'is-closing');
      dropTimers.delete(el);
      if (typeof onDone === 'function') onDone();
      resolve();
    };

    if (!el || !el.classList.contains('cnm-drop') || !isVisible(el)) {
      finish();
      return;
    }

    el.classList.add('is-closing');
    dropTimers.set(el, setTimeout(finish, TIMING.dropOutMs + 20));
  });
}

/* =========================================================
   4) ظهور القائمة عنصراً بعد آخر
   ========================================================= */

export function staggerIn(el) {
  if (!el) return;
  restartClass(el, 'cnm-stagger');
}

/* =========================================================
   5) كتابة العنوان الرئيسي
   تُكتب كل كلمة أمام المستخدم، وتُعرض مرة واحدة في الجلسة فقط
   ========================================================= */

export function typeHeading(el, key) {
  if (!el || el.dataset.cnmTyped === '1') return false;
  if (!isVisible(el)) return false;

  const storeKey = KEYS.typed + (key || el.id || 'heading');
  if (storageGet(storeKey) === '1') return false;

  const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (!text) return false;

  storageSet(storeKey, '1');
  el.dataset.cnmTyped = '1';
  el.setAttribute('aria-label', text);

  const words = text.split(' ');
  const frag = document.createDocumentFragment();

  words.forEach((word, i) => {
    if (i > 0) frag.appendChild(document.createTextNode(' '));
    const span = make('span', 'cnm-word');
    span.setAttribute('aria-hidden', 'true');
    span.style.setProperty('--i', String(i));
    span.textContent = word;
    frag.appendChild(span);
  });

  const caret = make('span', 'cnm-caret');
  caret.setAttribute('aria-hidden', 'true');
  frag.appendChild(caret);

  el.textContent = '';
  el.classList.add('cnm-type');
  el.appendChild(frag);

  // يختفي المؤشر بعد انتهاء الكتابة
  const lifetime = 120 + words.length * 160 + 1400;
  setTimeout(() => caret.remove(), lifetime);

  return true;
}

function typeAll(root) {
  root.querySelectorAll('[data-cnm-type]').forEach((el) => {
    typeHeading(el, el.dataset.cnmType || undefined);
  });
}

/* =========================================================
   6) التشغيل
   الشاشة الافتتاحية أولاً، ثم تظهر المحتويات بعدها
   ========================================================= */

export function init(options = {}) {
  if (document.documentElement.hasAttribute('data-cnm-off')) {
    return Promise.resolve(false);
  }

  const start = () => {
    try {
      enter(document);
      typeAll(document);
    } catch (err) {
      console.warn('[ClearNote motion] خطأ في الحركة (الصفحة تعمل بشكلها الطبيعي):', err);
    }
  };

  return Promise.resolve(runSplash(options.splash || {}))
    .catch(() => false)
    .then(start)
    .then(() => true);
}

export const CNM = Object.freeze({
  init,
  runSplash,
  enter,
  typeHeading,
  dropIn,
  dropOut,
  staggerIn,
  prefersReducedMotion
});

if (typeof window !== 'undefined') {
  window.CNM = CNM;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { init(); }, { once: true });
} else {
  init();
}
