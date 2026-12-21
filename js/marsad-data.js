/* ============================================================
   js/marsad-data.js: محرك بيانات المرصد (النسخة 1.1)
   يقرأ study_sessions و users و content_tree ويحسب الأرقام.
   يُفعَّل تلقائياً من الجزء 6 في admin.html.
   ملاحظة: وقت المنصة ووقت الدروس لا يُجمعان معاً، لأن الدرس
   يحدث داخل جلسة المنصة نفسها.
   ============================================================ */
(function () {
  'use strict';

  const TZ = 'Africa/Cairo';
  const HOUR = 3600 * 1000;
  const DAY = 24 * HOUR;
  const ONLINE_WINDOW = 6 * 60 * 1000;   // جلسة حُدّثت خلال 6 دقائق تُعد متصلة
  const MAX_DAYS = 366;
  const MAX_COMPARE = 5;
  const SOURCE_LABELS = { direct: 'مباشر', search: 'بحث', share: 'رابط مشارك', invite: 'دعوة', link: 'إحالة أخرى' };

  let D = null;
  let usersCache = null, usersAt = 0;
  let treeCache = null, treeAt = 0;

  // ---------- التاريخ والوقت بتوقيت القاهرة ----------
  const cairoFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });

  function cairoParts(ms) {
    const p = {};
    cairoFmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; });
    return { y: +p.year, m: +p.month, d: +p.day, h: (+p.hour) % 24, mi: +p.minute, s: +p.second };
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function cairoKey(ms) {
    const p = cairoParts(ms);
    return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
  }
  function cairoHour(ms) { return cairoParts(ms).h; }
  function addDays(key, n) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  }
  // بداية يوم معين بتوقيت القاهرة
  function dayStartMs(key) {
    const [y, m, d] = key.split('-').map(Number);
    const naive = Date.UTC(y, m - 1, d);
    let x = naive;
    for (let i = 0; i < 2; i++) {
      const p = cairoParts(x);
      const wall = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
      x = naive - (wall - x);
    }
    return x;
  }

  function toMs(v, asEnd) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return v.getTime();
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
      return asEnd ? dayStartMs(addDays(v, 1)) : dayStartMs(v);
    }
    const t = Date.parse(v);
    return isNaN(t) ? null : t;
  }

  function resolveRange(opts) {
    opts = opts || {};
    let to = toMs(opts.to, true);
    if (to == null) to = Date.now();
    let from = toMs(opts.from, false);
    if (from == null) from = to - 7 * DAY;
    if (from >= to) throw new Error('فترة غير صالحة: تاريخ البداية بعد النهاية');
    if ((to - from) / DAY > MAX_DAYS) throw new Error('الفترة أطول من الحد المسموح (366 يوماً)');
    return { from, to };
  }

  function msOf(x) {
    if (!x) return 0;
    if (typeof x.toMillis === 'function') return x.toMillis();
    if (x instanceof Date) return x.getTime();
    return Number(x) || 0;
  }
  function minutes(sec) { return Math.round((sec || 0) / 60); }
  function avgMinutes(sec, count) { return count ? Math.round((sec / count / 60) * 10) / 10 : 0; }
  function pct(cur, prev) {
    if (!prev) return cur > 0 ? 100 : 0;
    return Math.round(((cur - prev) / prev) * 100);
  }
  function uidSetOf(uids) {
    return (Array.isArray(uids) && uids.length) ? new Set(uids) : null;
  }

  // ---------- قراءة البيانات ----------
  async function fetchSessions(fromMs, toMs2) {
    const q = D.query(
      D.collection(D.db, 'study_sessions'),
      D.where('start', '>=', new Date(fromMs)),
      D.where('start', '<', new Date(toMs2))
    );
    const snap = await D.getDocs(q);
    return snap.docs.map(d => {
      const s = d.data() || {};
      const start = msOf(s.start);
      return {
        uid: s.uid || '',
        kind: s.kind || '',
        path: String(s.path || ''),
        duration: Number(s.duration) || 0,
        start,
        last: Math.max(msOf(s.end), start)
      };
    }).filter(s => s.uid && s.start);
  }

  async function usersMap() {
    if (usersCache && Date.now() - usersAt < 120000) return usersCache;
    const snap = await D.getDocs(D.collection(D.db, 'users'));
    const m = new Map();
    snap.forEach(d => {
      const u = d.data() || {};
      m.set(d.id, { uid: d.id, name: u.name || 'بدون اسم', role: u.role || 'student' });
    });
    usersCache = m;
    usersAt = Date.now();
    return m;
  }

  // الدروس والفيديوهات فقط (ما له فيديو أو محتوى HTML)
  async function contentNodes() {
    if (treeCache && Date.now() - treeAt < 120000) return treeCache;
    const snap = await D.getDocs(D.collection(D.db, 'content_tree'));
    const seen = new Set();
    const out = [];
    snap.forEach(d => {
      const n = d.data() || {};
      const isLesson = (Array.isArray(n.videos) && n.videos.length > 0) ||
                       (typeof n.htmlContent === 'string' && n.htmlContent.trim() !== '') ||
                       (typeof n.htmlUrl === 'string' && n.htmlUrl.trim() !== '');
      const title = String(n.title || '').trim();
      if (!isLesson || !title || seen.has(title)) return;
      seen.add(title);
      out.push({ title });
    });
    treeCache = out;
    treeAt = Date.now();
    return out;
  }

  // ---------- التجميع ----------
  // جلسات المنصة: الدخول ووقت الحضور. جلسات المحتوى: الدروس المفتوحة.
  function aggregate(list) {
    const r = {
      entries: 0, filesOpened: 0,
      platformSec: 0, platformCount: 0, contentSec: 0,
      hours: Array(24).fill(0),
      days: new Map(),
      users: new Map(),
      paths: new Map(),
      uids: new Set()
    };
    for (const s of list) {
      r.uids.add(s.uid);
      let u = r.users.get(s.uid);
      if (!u) {
        u = { entries: 0, platformSec: 0, platformCount: 0, contentSec: 0, last: 0 };
        r.users.set(s.uid, u);
      }
      u.last = Math.max(u.last, s.last);

      if (s.kind === 'platform') {
        r.entries++;
        r.platformCount++;
        r.platformSec += s.duration;
        r.hours[cairoHour(s.start)] += 1;
        const dk = cairoKey(s.start);
        r.days.set(dk, (r.days.get(dk) || 0) + 1);
        u.entries++;
        u.platformCount++;
        u.platformSec += s.duration;
      } else if (s.kind === 'content') {
        r.filesOpened++;
        r.contentSec += s.duration;
        u.contentSec += s.duration;
        const p = r.paths.get(s.path) || { opens: 0, sec: 0 };
        p.opens++;
        p.sec += s.duration;
        r.paths.set(s.path, p);
      }
    }
    return r;
  }

  function kpisOf(a) {
    return {
      entries: a.entries,
      activeStudents: a.uids.size,
      studyMinutes: minutes(a.platformSec),
      contentMinutes: minutes(a.contentSec),
      avgSessionMinutes: avgMinutes(a.platformSec, a.platformCount),
      filesOpened: a.filesOpened
    };
  }

  // ---------- الواجهات العامة ----------

  // الملخص الرئيسي (العقد الذي تنتظره صفحة الإدارة)
  async function summary(opts) {
    opts = opts || {};
    const { from, to } = resolveRange(opts);
    const prevFrom = from - (to - from);
    const uidSet = uidSetOf(opts.uids);

    const all = (await fetchSessions(prevFrom, to)).filter(s => !uidSet || uidSet.has(s.uid));
    const A = aggregate(all.filter(s => s.start >= from));
    const P = aggregate(all.filter(s => s.start < from));
    const users = await usersMap();

    const kpis = kpisOf(A);
    kpis.entriesDelta = pct(A.entries, P.entries);

    const daily = [];
    const lastKey = cairoKey(to - 1);
    for (let k = cairoKey(from), i = 0; k <= lastKey && i <= MAX_DAYS; i++, k = addDays(k, 1)) {
      daily.push({
        label: k.slice(8) + '/' + k.slice(5, 7),
        key: k,
        value: A.days.get(k) || 0
      });
    }

    const topFiles = [...A.paths.entries()]
      .map(([path, v]) => ({ title: path, path, opens: v.opens, minutes: minutes(v.sec) }))
      .sort((a, b) => (b.opens - a.opens) || (b.minutes - a.minutes))
      .slice(0, 50);

    const students = [...A.users.entries()].map(([uid, u]) => {
      const info = users.get(uid) || { name: 'حساب محذوف', role: 'student' };
      return {
        uid,
        name: info.name,
        role: info.role,
        entries: u.entries,
        studyMinutes: minutes(u.platformSec),
        contentMinutes: minutes(u.contentSec),
        avgSessionMinutes: avgMinutes(u.platformSec, u.platformCount),
        lastSeen: u.last
      };
    }).sort((a, b) => b.studyMinutes - a.studyMinutes);

    let returning = 0;
    A.uids.forEach(uid => { if (P.uids.has(uid)) returning++; });

    return {
      range: { from, to },
      kpis,
      hours: A.hours.slice(),
      daily,
      topFiles,
      students,
      returningStudents: returning,
      newStudents: A.uids.size - returning,
      previousActive: P.uids.size
    };
  }

  // عودة الطلاب:
  // أسبوع: من دخل قبل 7 إلى 14 يوماً، كم منهم عاد خلال آخر 7 أيام.
  // شهر: من دخل قبل 30 إلى 37 يوماً، كم منهم عاد خلال آخر 30 يوماً.
  async function retention(opts) {
    const now = Date.now();
    const uidSet = uidSetOf(opts && opts.uids);
    const list = (await fetchSessions(now - 38 * DAY, now + HOUR))
      .filter(s => s.kind === 'platform' && (!uidSet || uidSet.has(s.uid)));
    const seen = (from, to) => {
      const set = new Set();
      list.forEach(s => { if (s.start >= from && s.start < to) set.add(s.uid); });
      return set;
    };
    const rate = (cohort, back) => {
      const c = cohort.size;
      let b = 0;
      cohort.forEach(uid => { if (back.has(uid)) b++; });
      return { cohort: c, back: b, rate: c ? Math.round((b / c) * 100) : null };
    };
    const last7 = seen(now - 7 * DAY, now + HOUR);
    const last30 = seen(now - 30 * DAY, now + HOUR);
    return {
      week: rate(seen(now - 14 * DAY, now - 7 * DAY), last7),
      month: rate(seen(now - 37 * DAY, now - 30 * DAY), last30)
    };
  }

  // الطلاب غير النشطين خلال آخر N يوماً (7 أو 14 أو 30)
  async function inactive(opts) {
    opts = opts || {};
    const days = Math.min(Math.max(Number(opts.days) || 7, 1), 30);
    const uidSet = uidSetOf(opts.uids);
    const now = Date.now();
    const all = await fetchSessions(now - 30 * DAY, now + HOUR);
    const recent = new Set();
    const lastBy = new Map();
    all.forEach(s => {
      if (s.start >= now - days * DAY) recent.add(s.uid);
      lastBy.set(s.uid, Math.max(lastBy.get(s.uid) || 0, s.last));
    });
    const users = await usersMap();
    const list = [];
    users.forEach((u, uid) => {
      if (u.role !== 'student') return;
      if (uidSet && !uidSet.has(uid)) return;
      if (recent.has(uid)) return;
      list.push({ uid, name: u.name, lastSeen: lastBy.get(uid) || null });
    });
    list.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
    return { days, count: list.length, list };
  }

  // المتصلون الآن (تقريبي: دقة حتى 5 دقائق)
  async function online(opts) {
    const now = Date.now();
    const uidSet = uidSetOf(opts && opts.uids);
    const list = await fetchSessions(now - DAY, now + HOUR);
    const users = await usersMap();
    const seen = new Map();
    list.forEach(s => {
      if (s.kind !== 'platform' || now - s.last > ONLINE_WINDOW) return;
      if (uidSet && !uidSet.has(s.uid)) return;
      seen.set(s.uid, true);
    });
    const arr = [...seen.keys()].map(uid => ({ uid, name: (users.get(uid) || {}).name || '—' }));
    return { count: arr.length, list: arr };
  }

  // مقارنة عدة فترات (حتى 5)
  async function compare(opts) {
    opts = opts || {};
    const periods = (Array.isArray(opts.periods) ? opts.periods : []).slice(0, MAX_COMPARE);
    const uidSet = uidSetOf(opts.uids);
    const out = [];
    for (const p of periods) {
      const { from, to } = resolveRange(p);
      const list = (await fetchSessions(from, to)).filter(s => !uidSet || uidSet.has(s.uid));
      out.push({ label: p.label || '', from, to, kpis: kpisOf(aggregate(list)) });
    }
    return out;
  }

  // الدروس والفيديوهات الأقل فتحاً (تشمل الصفر)
  async function leastOpened(opts) {
    opts = opts || {};
    const { from, to } = resolveRange(opts);
    const uidSet = uidSetOf(opts.uids);
    const list = (await fetchSessions(from, to)).filter(s => !uidSet || uidSet.has(s.uid));
    const A = aggregate(list);
    const nodes = await contentNodes();
    const rows = nodes.map(n => {
      const p = A.paths.get(n.title);
      return { title: n.title, opens: p ? p.opens : 0, minutes: p ? minutes(p.sec) : 0 };
    });
    rows.sort((a, b) => (a.opens - b.opens) || a.title.localeCompare(b.title, 'ar'));
    return rows.slice(0, Number(opts.limit) || 10);
  }

  // مصادر الوصول لجلسات المنصة
  async function sources(opts) {
    const { from, to } = resolveRange(opts || {});
    const uidSet = uidSetOf(opts && opts.uids);
    const list = (await fetchSessions(from, to))
      .filter(s => s.kind === 'platform' && (!uidSet || uidSet.has(s.uid)));
    const count = {};
    Object.keys(SOURCE_LABELS).forEach(k => { count[k] = 0; });
    list.forEach(s => {
      const raw = s.path.startsWith('app:') ? s.path.slice(4) : 'direct';
      const key = Object.prototype.hasOwnProperty.call(SOURCE_LABELS, raw) ? raw : 'link';
      count[key]++;
    });
    return Object.keys(SOURCE_LABELS).map(k => ({ key: k, label: SOURCE_LABELS[k], count: count[k] }));
  }

  const api = Object.freeze({
    version: '1.1',
    labels: SOURCE_LABELS,
    summary,
    retention,
    inactive,
    online,
    compare,
    leastOpened,
    sources
  });

  // ---------- التفعيل ----------
  function install(deps) {
    const need = ['db', 'collection', 'query', 'where', 'getDocs'];
    const missing = need.filter(k => !deps || !deps[k]);
    if (missing.length) throw new Error('المرصد: ينقص ' + missing.join(', '));
    D = deps;
    window.MarsadSource = api;
    return api;
  }

  window.MarsadData = Object.freeze({ install });
})();
