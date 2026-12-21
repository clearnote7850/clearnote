/* =========================================================
   ClearNote — js/notify.js
   ---------------------------------------------------------
   إشعارات واحدة لكل الصفحات: نفس الجرس، نفس العدّاد، ونفس
   اللوحة، واشتراك واحد حقيقي (onSnapshot) في كل صفحة مفتوحة.
   أي إشعار جديد بيوصل وانت في أي صفحة بيظهر توست فوق الصفحة
   اللي فاتحها، من غير ما يغيّر اللينك اللي انت واقف عليه.

   يعتمد على shared.js بس. لو الصفحة عندها لوحة جاهزة
   (#notifPanel) بيستخدمها زي ما هي بدل ما يبني واحدة تانية.
   ========================================================= */
import { onAuth, listenUserNotifications, markNotificationRead, markAllNotificationsRead, escapeHtml } from '../shared.js';

const CSS = `
.cnn-bell{position:relative;display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border:0;background:none;color:inherit;font-size:17px;cursor:pointer;border-radius:10px;-webkit-tap-highlight-color:transparent}
.cnn-bell:hover{background:rgba(21,39,65,.06)}
.cnn-bell.cnn-float{position:fixed;top:12px;inset-inline-end:12px;z-index:900;background:#fff;color:#152741;box-shadow:0 2px 10px rgba(15,30,51,.14);width:40px;height:40px;border-radius:50%}
/* الجرس بيقعد جوه هيدر الصفحة نفسها، ومش بيعوم فوق أي حاجة */
.cnn-bell.cnn-dock-end{margin-inline-start:auto}
.cs-side-actions .cnn-bell{width:40px;height:40px;border-radius:50%;color:var(--cs-text-2,#5b6472);font-size:17px}
.cs-side-actions .cnn-bell:hover{background:var(--cs-surface-3,#eef2f6);color:var(--cs-text,#111418)}
.cs-side-actions .cnn-bell svg{width:20px;height:20px;display:block}
.head .cnn-bell svg{width:20px;height:20px;display:block}
.head .cnn-bell{color:inherit}
.cnn-badge{position:absolute;top:2px;inset-inline-start:2px;min-width:18px;height:18px;padding:0 5px;background:#c0392b;color:#fff;border-radius:999px;font-size:10px;font-weight:800;display:none;align-items:center;justify-content:center;border:2px solid var(--card,#fff);font-family:inherit}
.cnn-badge.show{display:flex}
.cnn-overlay{position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:99998;display:none}
.cnn-overlay.active{display:block}
.cnn-panel{position:fixed;top:0;inset-inline-end:0;bottom:0;width:100%;max-width:420px;background:var(--card,#fff);color:var(--text,#111d2e);z-index:99999;transform:translateX(100%);transition:transform .3s ease;display:flex;flex-direction:column;box-shadow:-4px 0 20px rgba(0,0,0,.15);font-family:var(--font-ar,'Cairo',system-ui,sans-serif)}
html[dir="rtl"] .cnn-panel{transform:translateX(-100%)}
.cnn-panel.active{transform:translateX(0)}
/* في RTL قاعدة html[dir=rtl] .cnn-panel أقوى من .cnn-panel.active،
   فكانت اللوحة تفضل بره الشاشة على الشمال وما تفتحش خالص */
html[dir="rtl"] .cnn-panel.active{transform:translateX(0)}
.cnn-head{background:var(--navy,#152741);color:#fff;padding:16px 20px;display:flex;justify-content:space-between;align-items:center}
.cnn-head h3{margin:0;font-size:16px;font-weight:800}
.cnn-head button{background:none;border:0;color:#fff;font-size:20px;cursor:pointer;padding:4px 8px}
.cnn-body{flex:1;overflow-y:auto;padding:12px;background:var(--bg,#f4f6f8)}
.cnn-item{background:var(--card,#fff);border-radius:10px;padding:12px;margin-bottom:8px;border-inline-end:3px solid var(--line,#e3e7ee);cursor:pointer}
.cnn-item.unread{border-inline-end-color:var(--accent,#d8ad58);background:#fefaf0}
.cnn-item .t{font-weight:800;font-size:14px;color:var(--navy,#152741);margin-bottom:4px}
.cnn-item .m{font-size:13px;color:var(--text-muted,#5b6472);line-height:1.55;margin-bottom:6px}
.cnn-item .d{font-size:11px;color:var(--text-light,#8894a3)}
.cnn-empty{text-align:center;color:var(--text-muted,#5b6472);padding:40px 20px;font-size:14px}
.cnn-foot{padding:12px;border-top:1px solid var(--line,#e3e7ee);text-align:center}
.cnn-foot button{background:none;border:0;color:var(--accent,#a8741a);font-family:inherit;font-size:13px;font-weight:700;cursor:pointer}
.cnn-toast{position:fixed;inset-inline:12px;bottom:calc(84px + env(safe-area-inset-bottom,0px));z-index:100000;display:flex;gap:10px;align-items:flex-start;background:#152741;color:#fff;border-radius:14px;padding:12px 14px;box-shadow:0 10px 30px rgba(10,20,35,.28);cursor:pointer;opacity:0;transform:translateY(14px);transition:opacity .22s ease,transform .22s ease;font-family:var(--font-ar,'Cairo',system-ui,sans-serif);max-width:520px;margin:0 auto}
.cnn-toast.on{opacity:1;transform:none}
.cnn-toast i{font-size:16px;margin-top:2px;color:#d8ad58}
.cnn-toast .tt{font-weight:800;font-size:13.5px;margin:0 0 2px}
.cnn-toast .tm{font-size:12.5px;opacity:.85;margin:0;line-height:1.5}
@media (min-width:900px){.cnn-toast{bottom:24px;inset-inline-start:auto;inset-inline-end:24px;width:360px}}
`;

function injectCSS() {
  if (document.getElementById('cnn-style')) return;
  const st = document.createElement('style');
  st.id = 'cnn-style';
  st.textContent = CSS;
  document.head.appendChild(st);
}

let panel, overlay, body, badge, bell, list = [];
let adopted = false;
let firstSnapshot = true;
let toastTimer = 0;

function buildPanel() {
  if (document.getElementById('notifPanel')) {
    panel = document.getElementById('notifPanel');
    overlay = document.getElementById('notifOverlay');
    body = document.getElementById('notifBody') || panel.querySelector('.notif-panel-body');
    if (overlay) overlay.addEventListener('click', close);
    return;
  }
  overlay = document.createElement('div');
  overlay.className = 'cnn-overlay';
  overlay.id = 'notifOverlay';
  overlay.addEventListener('click', close);
  panel = document.createElement('div');
  panel.className = 'cnn-panel';
  panel.id = 'notifPanel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'الإشعارات');
  panel.innerHTML = '<div class="cnn-head"><h3>الإشعارات</h3>'
    + '<button type="button" data-cnn-close aria-label="إغلاق">&times;</button></div>'
    + '<div class="cnn-body" id="notifBody"><div class="cnn-empty">لا توجد إشعارات</div></div>'
    + '<div class="cnn-foot"><button type="button" data-cnn-all>تعليم الكل كمقروء</button></div>';
  panel.querySelector('[data-cnn-close]').addEventListener('click', close);
  panel.querySelector('[data-cnn-all]').addEventListener('click', markAll);
  body = panel.querySelector('#notifBody');
  document.body.appendChild(overlay);
  document.body.appendChild(panel);
}

function buildBell() {
  if (document.getElementById('userNotifBadge')) {
    badge = document.getElementById('userNotifBadge');
    bell = badge.closest('button') || badge.parentElement;
    adopted = true;
    return;
  }
  bell = document.createElement('button');
  bell.type = 'button';
  bell.className = 'cnn-bell';
  bell.setAttribute('aria-label', 'الإشعارات');
  /* أيقونة SVG جوه الملف: مش كل الصفحات بتحمّل Font Awesome،
     فكان الجرس بيطلع دايرة فاضية من غير أي علامة */
  bell.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg><span class="cnn-badge" id="userNotifBadge">0</span>';
  badge = bell.querySelector('#userNotifBadge');
  bell.addEventListener('click', open);

  placeBell(bell);
}

/* ---------- تركيب الجرس في هيدر الصفحة ----------
   قاعدة واحدة على كل الصفحات: الجرس بيتحط جوه هيدر الصفحة نفسها،
   ولو الصفحة مالهاش هيدر بيقعد عايم في ركن ما فوقوش أي زر أو لينك. */
const DOCK_RULES = [
  { sel: '.topbar-actions', mode: 'start' },   // profile.html
  { sel: '.top-navbar', mode: 'avatar' },      // app.html
  { sel: '.cs-side-actions', mode: 'start' },  // chat.html
  { sel: '.page > .head', mode: 'end' },       // search.html
];

function dockBell(bell) {
  for (const rule of DOCK_RULES) {
    const host = document.querySelector(rule.sel);
    if (!host) continue;
    if (rule.mode === 'avatar') {
      const avatar = host.querySelector('.top-avatar');
      if (avatar && avatar.parentNode === host) host.insertBefore(bell, avatar);
      else host.appendChild(bell);
    } else if (rule.mode === 'end') {
      bell.classList.add('cnn-dock-end');
      host.appendChild(bell);
    } else {
      host.insertBefore(bell, host.firstChild);
    }
    return true;
  }
  return false;
}

function isInteractive(el) {
  if (!el || el === bell || el.nodeType !== 1) return false;
  const hit = el.closest('button,a,input,select,textarea,label,summary,[role="button"],[role="link"],[onclick],[tabindex]:not([tabindex="-1"])');
  if (hit) return true;
  try { return getComputedStyle(el).cursor === 'pointer'; } catch (e) { return false; }
}

/* العوم آخر حل: بنجرب الأركان، وأول ركن ما فوقوش عنصر تفاعلي هو اللي يثبت */
function floatSafely(bell) {
  bell.classList.add('cnn-float');
  document.body.appendChild(bell);
  const rtl = (document.documentElement.getAttribute('dir') || 'ltr') === 'rtl';
  const corners = rtl
    ? [{ top: '12px', left: '12px' }, { top: '12px', right: '12px' }, { bottom: '84px', left: '12px' }, { bottom: '84px', right: '12px' }]
    : [{ top: '12px', right: '12px' }, { top: '12px', left: '12px' }, { bottom: '84px', right: '12px' }, { bottom: '84px', left: '12px' }];
  const clear = (spot) => {
    bell.style.top = spot.top || 'auto';
    bell.style.bottom = spot.bottom || 'auto';
    bell.style.left = spot.left || 'auto';
    bell.style.right = spot.right || 'auto';
    const r = bell.getBoundingClientRect();
    const under = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !isInteractive(under);
  };
  for (const spot of corners) {
    if (clear(spot)) return;
  }
  clear(corners[0]);
}

function placeBell(bell) {
  if (dockBell(bell)) return;
  // صفحة الدردشات بتبني هيدرها بعد إشعارات الصفحة، فبنستنى ظهوره
  if (document.querySelector('#csRoot')) {
    const obs = new MutationObserver(() => { if (dockBell(bell)) obs.disconnect(); });
    obs.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => {
      obs.disconnect();
      if (!bell.parentNode) floatSafely(bell);
    }, 4000);
    return;
  }
  floatSafely(bell);
}

function fmt(n) {
  try {
    if (n.createdAt && n.createdAt.toDate) return n.createdAt.toDate().toLocaleString('ar-EG');
    if (typeof n.createdAt === 'string') return new Date(n.createdAt).toLocaleString('ar-EG');
  } catch (e) { /* ignore */ }
  return '';
}

function render() {
  if (!badge) return;
  const unread = list.filter((n) => !n.read).length;
  badge.textContent = unread > 9 ? '9+' : String(unread);
  badge.classList.toggle('show', unread > 0);
  if (!body) return;
  if (!list.length) {
    body.innerHTML = '<div class="cnn-empty">لا توجد إشعارات</div>';
    return;
  }
  body.innerHTML = list.map((n) => {
    const cls = document.getElementById('notifPanel') && document.getElementById('notifPanel').classList.contains('cnn-panel')
      ? 'cnn-item' : 'notif-item';
    return '<div class="' + cls + (n.read ? '' : ' unread') + '" data-cnn-id="' + escapeHtml(n.id) + '">'
      + '<div class="' + (cls === 'cnn-item' ? 't' : 'n-title') + '">' + escapeHtml(n.title || '') + '</div>'
      + '<div class="' + (cls === 'cnn-item' ? 'm' : 'n-msg') + '">' + escapeHtml(n.message || '') + '</div>'
      + '<div class="' + (cls === 'cnn-item' ? 'd' : 'n-time') + '">' + fmt(n) + '</div>'
      + '</div>';
  }).join('');
  body.querySelectorAll('[data-cnn-id]').forEach((el) => {
    el.addEventListener('click', () => handleItem(el.getAttribute('data-cnn-id')));
  });
}

function toast(n) {
  if (!n) return;
  let el = document.getElementById('cnnToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'cnnToast';
    el.className = 'cnn-toast';
    el.setAttribute('role', 'status');
    el.addEventListener('click', () => { el.classList.remove('on'); open(); });
    document.body.appendChild(el);
  }
  el.innerHTML = '<i class="fas fa-bell" aria-hidden="true"></i><div><p class="tt">'
    + escapeHtml(n.title || 'إشعار جديد') + '</p><p class="tm">' + escapeHtml(n.message || '') + '</p></div>';
  requestAnimationFrame(() => el.classList.add('on'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 6000);
}

function open() {
  if (!panel) return;
  panel.classList.add('active');
  if (overlay) overlay.classList.add('active');
}

function close() {
  if (!panel) return;
  panel.classList.remove('active');
  if (overlay) overlay.classList.remove('active');
}

let uid = null;

async function handleItem(id) {
  close();
  const n = list.find((x) => x.id === id);
  if (n && n.link) { window.location.href = n.link; return; }
  if (uid) { try { await markNotificationRead(uid, id); } catch (e) { /* ignore */ } }
}

async function markAll() {
  if (!uid) return;
  try { await markAllNotificationsRead(uid, list); } catch (e) { /* ignore */ }
}

function start() {
  injectCSS();
  buildPanel();
  buildBell();
  if (bell && !adopted) bell.addEventListener('click', open);
  render();

  onAuth((user) => {
    if (!user) {
      if (bell) bell.style.display = 'none';
      return;
    }
    uid = user.uid;
    if (bell) bell.style.display = '';
    try {
      listenUserNotifications(user.uid, (notifs) => {
        const before = new Set(list.map((n) => n.id));
        const fresh = notifs.filter((n) => !before.has(n.id));
        const first = firstSnapshot;
        firstSnapshot = false;
        list = notifs;
        render();
        if (!first && fresh.length) toast(fresh[0]);
      });
    } catch (e) {
      console.warn('notify listener failed:', e);
    }
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();

window.CNNotify = { open, close, markAll, get list() { return list; } };
