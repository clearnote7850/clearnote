// ============================================================
// ClearNote · js/chat-nav.js
// شريط التنقل المشترك لصفحة الدردشات — نفس رف js/ui.js بالضبط:
// رف عمودي على الكمبيوتر، وشريط سفلي على الهاتف (يختفي داخل المحادثة)،
// والفتحة الدائرية تنتقل بين العناصر في الاتجاهين.
// يربط زر الرجوع بالمحادثة وبوضع التحديد وبالنوافذ المفتوحة.
// ============================================================
import { ChatCore } from './chat-core.js';
import { ChatSelect } from './chat-select.js';
import { NavBack } from './nav-back.js';

const ICONS = {
  home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  book: 'M4 5a2 2 0 0 1 2-2h5v16H6a2 2 0 0 0-2 2zM20 5a2 2 0 0 0-2-2h-5v16h5a2 2 0 0 1 2 2z',
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.2A8 8 0 1 1 21 12z',
  clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 7v5l3 2',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
};

const ITEMS = [
  { id: 'home', label: 'الرئيسية', icon: 'home', href: 'app.html' },
  { id: 'content', label: 'المحتوى', icon: 'book', href: 'app.html?view=content' },
  { id: 'chats', label: 'الدردشات', icon: 'chat', href: 'chat.html' },
  { id: 'pomodoro', label: 'بومودورو', icon: 'clock', href: 'app.html?view=pomodoro' },
  { id: 'profile', label: 'حسابي', icon: 'user', href: 'profile.html' },
];

/* الهيكل فقط: شكل الرف نفسه وحركته يملكهما js/ui.js وcss/ui.css */
const CSS = `
.cn-shell{display:flex;flex-direction:row;width:100%;height:100vh;height:100dvh}
.cn-main{order:1;flex:1 1 auto;min-width:0;min-height:0;position:relative}
.cn-main>*{max-height:100%}
@media (min-width:900px){
  .cn-shell{padding-inline-start:calc(var(--cnu-rail-w,84px) + 12px);background:var(--cs-bg,#fff)}
}
@media (max-width:899px){
  .cn-shell{flex-direction:column;padding-bottom:calc(var(--cnu-bar-h,60px) + 26px + env(safe-area-inset-bottom,0px))}
  html.cn-room .cn-shell{padding-bottom:0}
  html.cn-room .cnu-rail--h{display:none}
}
`;

let started = false;

function injectStyle() {
  if (document.getElementById('cn-nav-style')) return;
  const style = document.createElement('style');
  style.id = 'cn-nav-style';
  style.textContent = CSS;
  document.head.append(style);
}

function buildNav(cls) {
  const nav = document.createElement('nav');
  nav.className = `cnu-rail ${cls}`;
  nav.setAttribute('aria-label', 'التنقل الرئيسي');
  if (cls === 'cnu-rail--v') nav.classList.add('cnu-rail--full');
  for (const it of ITEMS) {
    const a = document.createElement('a');
    a.className = 'nav-item';
    a.href = it.href;
    if (it.id === 'chats') {
      a.classList.add('active');
      a.setAttribute('aria-current', 'page');
    }
    a.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[it.icon]}"/></svg><span>${it.label}</span>`;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      if (it.id === 'chats') return;      // نحن في الدردشات
      NavBack.goPage(it.href);
    });
    nav.append(a);
  }
  return nav;
}

// نغلف محتوى الصفحة في حاوية مرنة، فيقف الرف بجانبها أو الشريط أسفلها دون أن يغطيها
function buildShell() {
  const body = document.body;
  const shell = document.createElement('div');
  shell.className = 'cn-shell';
  const main = document.createElement('div');
  main.className = 'cn-main';
  for (const n of [...body.childNodes]) {
    if (n.nodeType === 1 && /^(SCRIPT|STYLE|LINK|TEMPLATE)$/.test(n.tagName)) continue;
    main.append(n);
  }
  const side = buildNav('cnu-rail--v');
  const bottom = buildNav('cnu-rail--h');
  shell.append(main, side, bottom);
  body.append(shell);
  // نفس مكوّن الرف المستخدم في بقية الصفحات
  if (window.CNU && window.CNU.rails) window.CNU.rails(shell);
}

function onRoute(key) {
  // الرجوع من المحادثة إلى القائمة يغلق المحادثة
  if (key === 'list' && typeof ChatCore.closeChat === 'function') {
    try { ChatCore.closeChat(); } catch (err) { console.warn('[chat-nav] closeChat', err); }
  }
}

// وضع التحديد خطوة: الرجوع يخرج منه أولاً
function watchSelection() {
  const root = document.documentElement;
  const sync = () => {
    const on = root.classList.contains('cs-sel-on');
    if (on && !NavBack.hasLayer('select')) {
      NavBack.openLayer('select', () => { if (typeof ChatSelect.exit === 'function') ChatSelect.exit(); });
    } else if (!on) {
      NavBack.closeLayer('select');
    }
  };
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['class'] });
}

// المحادثة المفتوحة = شاشة داخل الدردشات يرجع عنها الزر إلى القائمة
function syncRoom(roomId) {
  const cur = NavBack.currentRoute();
  const root = document.documentElement;
  if (roomId) {
    root.classList.add('cn-room');
    const key = `room:${roomId}`;
    if (cur === key) return;
    NavBack.navigate(key, { replace: cur.startsWith('room:') });
  } else {
    root.classList.remove('cn-room');
    if (cur === 'list') return;
    if (cur.startsWith('room:')) NavBack.back();
    else NavBack.navigate('list');
  }
}

function start() {
  if (started) return;
  started = true;
  NavBack.init({ root: 'list', onRoute });
  injectStyle();
  buildShell();
  NavBack.watchDialogs();
  watchSelection();
  ChatCore.on('chat:active', (payload) => syncRoom(payload?.chat?.id || null));
  const active = typeof ChatCore.getActive === 'function' ? ChatCore.getActive() : null;
  const activeId = typeof active === 'string' ? active : (active?.id || active?.chat?.id);
  if (activeId) syncRoom(activeId);
}

export const ChatNav = Object.freeze({ start });
