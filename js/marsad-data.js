/* ============================================================
   js/marsad-data.js: محرك بيانات المرصد
   يقرأ study_sessions و users و content_tree ويحسب كل الأرقام.
   يُفعَّل من صفحة الإدارة بالاستدعاء:
   MarsadData.install({ db, collection, query, where, getDocs })
   بعد التفعيل يصبح window.MarsadSource جاهزاً.
   ============================================================ */
(function () {
  'use strict';

  const TZ = 'Africa/Cairo';
  const HOUR = 3600 * 1000;
  const DAY = 24 * HOUR;
  const ONLINE_WINDOW = 6 * 60 * 1000;   // الجلسة المفتوحة تُعد متصلة إذا حُدّثت خلال 6 دقائق
  const MAX_DAYS = 366;
  const MAX_COMPARE = 5;
  const SOURCE_LABELS = { direct: 'مباشر', search: 'بحث', share: 'رابط مشارك', invite: 'دعوة', link: 'إحالة أخرى' };

  let D = null;                      // الاعتمادات القادمة من صفحة الإدارة
  let usersCache = null, usersAt = 0;
  let treeCache = null, treeAt = 0;

  // ---------- التاريخ والوقت بتوقيت القاهرة ----------
  const cairoFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23'
  });

  function cairoParts(ms) {
    const p = {};
    cairoFmt.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; });
    return p;
  }
  function cairoKey(ms) {
    const p = cairoParts(ms);
    return `${p.year}-${p.month}-${p.day}`;
  }
  function cairoHour(ms) {
    return Number(cairoParts(ms).hour) % 24;
  }
  function addDays(key, n) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  }
  // بداية يوم معين بتوقيت القاهرة
  function dayStartMs(key) {
    let ms = Date.parse(key + 'T00:00:00Z') - 6 * HOUR;
    for (let i = 0; i < 12 && cairoKey(ms) < key; i++) ms += HOUR;
    while (cairoKey(ms - HOUR) === key) ms -= HOUR;
    return ms;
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
  function avgMinutes(sec, count) {
    return count ? Math.round((sec / count / 60) * 10) / 10 : 0;
  }
  function pct(cur, prev) {
    if (!prev) return cur > 0 ? 100 : 0;
    return Math.round(((cur - prev) / prev) * 100);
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

  // الدروس والفيديوهات فقط (ما لها فيديو أو محتوى HTML)
  async function contentNodes() {
    if (treeCache && Date.now() - treeAt < 120000) return treeCache;
    const snap = await D.getDocs(D.collection(D.db, 'content_tree'));
    const seen = new Set();
    const out = [];
    snap.forEach(d => {
      const n = d.data() || {};
      const isLesson = (Array.isArray(n.videos) && n.videos.length > 0) ||
                       (typeof n.htmlContent === 'string' && n.htmlContent.trim() !== '');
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
  function aggregate(list) {
    const r = {
      entries: 0, filesOpened: 0, studySec: 0,
      platformSec: 0, platformCount: 0,
      hours: Array(24).fill(0),
      days: new Map(),
      users: new Map(),
      paths: new Map(),
      uids: new Set()
    };
    for (const s of list) {
      r.uids.add(s.uid);
      r.studySec += s.duration;
      r.hours[cairoHour(s.start)] += s.duration;
      const dk = cairoKey(s.start);
      r.days.set(dk, (r.days.get(dk) || 0) + s.duration);

      let u = r.users.get(s.uid);
      if (!u) {
        u = { entries: 0, sec: 0, platformSec: 0, platformCount: 0, last: 0 };
        r.users.set(s.uid, u);
      }
      u.sec += s.duration;
      u.last = Math.max(u.last, s.last);

      if (s.kind === 'platform') {
        r.entries++; r.platformCount++; r.platformSec += s.duration;
        u.entries++; u.platformCount++; u.platformSec += s.duration;
      } else if (s.kind === 'content') {
        r.filesOpened++;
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
      studyMinutes: minutes(a.studySec),
      avgSessionMinutes: avgMinutes(a.platformSec, a.platformCount),
      filesOpened: a.filesOpened
    };
  }

  // ---------- الواجهات العامة ----------

  // الملخص الرئيسي (العقد الذي تنتظره صفحة الإدارة)
  async function summary(opts) {
    opts = opts || {};
    const { from, to } = resolveRange(opts);
    const span = to - from;
    const prevFrom = from - span;
    const uidSet = (Array.isArray(opts.uids) && opts.uids.length) ? new Set(opts.uids) : null;

    const all = (await fetchSessions(prevFrom, to)).filter(s => !uidSet || uidSet.has(s.uid));
    const cur = all.filter(s => s.start >= from);
    const prev = all.filter(s => s.start < from);
    const A = aggregate(cur);
    const P = aggregate(prev);
    const users = await usersMap();

    const kpis = kpisOf(A);
    kpis.entriesDelta = pct(A.entries, P.entries);

    const hours = A.hours.map(sec => minutes(sec));

    const daily = [];
    const lastKey = cairoKey(to - 1);
    for (let k = cairoKey(from), i = 0; k <= lastKey && i <= MAX_DAYS; i++, k = addDays(k, 1)) {
      daily.push({
        label: k.slice(8) + '/' + k.slice(5, 7),
        key: k,
        value: minutes(A.days.get(k) || 0)
      });
    }

    const topFiles = [...A.paths.entries()]
      .map(([path, v]) => ({ title: path, path, opens: v.opens, minutes: minutes(v.sec) }))
      .sort((a, b) => (b.opens - a.opens) || (b.minutes - a.minutes))
      .slice(0, 10);

    const students = [...A.users.entries()].map(([uid, u]) => {
      const info = users.get(uid) || { name: 'حساب محذوف', role: 'student' };
      return {
        uid,
        name: info.name,
        role: info.role,
        entries: u.entries,
        studyMinutes: minutes(u.sec),
        avgSessionMinutes: avgMinutes(u.platformSec, u.platformCount),
        lastSeen: u.last
      };
    }).sort((a, b) => b.studyMinutes - a.studyMinutes);

    // عودة الطلاب: نشطون في الفترة وكانوا نشطين في الفترة السابقة المساوية لها
    let returning = 0;
    A.uids.forEach(uid => { if (P.uids.has(uid)) returning++; });

    return {
      range: { from, to },
      kpis,
      hours,
      daily,
      topFiles,
      students,
      returningStudents: returning,
      newStudents: A.uids.size - returning,
      previousActive: P.uids.size
    };
  }

  // الطلاب غير النشطين خلال آخر N يوماً (الافتراضي 7)
  async function inactive(opts) {
    opts = opts || {};
    const days = Number(opts.days) || 7;
    const now = Date.now();
    const all = await fetchSessions(now - 30 * DAY, now + HOUR);
    const recent = new Set(all.filter(s => s.start >= now - days * DAY).map(s => s.uid));
    const lastBy = new Map();
    all.forEach(s => lastBy.set(s.uid, Math.max(lastBy.get(s.uid) || 0, s.last)));
    const users = await usersMap();
    const list = [];
    users.forEach((u, uid) => {
      if (u.role !== 'student' || recent.has(uid)) return;
      list.push({ uid, name: u.name, lastSeen: lastBy.get(uid) || null });
    });
    list.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
    return { days, count: list.length, list };
  }

  // المتصلون الآن (تقريبي: دقة حتى 5 دقائق)
  async function online() {
    const now = Date.now();
    const list = await fetchSessions(now - DAY, now + HOUR);
    const users = await usersMap();
    const seen = new Set();
    list.forEach(s => {
      if (s.kind !== 'platform') return;
      if (now - s.last > ONLINE_WINDOW) return;
      seen.add(s.uid);
    });
    const arr = [...seen].map(uid => ({ uid, name: (users.get(uid) || {}).name || '—' }));
    return { count: arr.length, list: arr };
  }

  // مقارنة عدة فترات (حتى 5)
  async function compare(opts) {
    const periods = ((opts && opts.periods) || []).slice(0, MAX_COMPARE);
    const out = [];
    for (const p of periods) {
      const { from, to } = resolveRange(p);
      const A = aggregate(await fetchSessions(from, to));
      out.push({ label: p.label || '', from, to, kpis: kpisOf(A) });
    }
    return out;
  }

  // الدروس والفيديوهات الأقل فتحاً (تشمل الصفر)
  async function leastOpened(opts) {
    opts = opts || {};
    const { from, to } = resolveRange(opts);
    const A = aggregate(await fetchSessions(from, to));
    const opens = new Map();
    A.paths.forEach((v, p) => opens.set(p, v.opens));
    const nodes = await contentNodes();
    const rows = nodes.map(n => ({ title: n.title, opens: opens.get(n.title) || 0 }));
    rows.sort((a, b) => (a.opens - b.opens) || a.title.localeCompare(b.title, 'ar'));
    return rows.slice(0, Number(opts.limit) || 10);
  }

  // مصادر الوصول لجلسات المنصة
  async function sources(opts) {
    const { from, to } = resolveRange(opts);
    const list = await fetchSessions(from, to);
    const count = {};
    Object.keys(SOURCE_LABELS).forEach(k => { count[k] = 0; });
    list.forEach(s => {
      if (s.kind !== 'platform') return;
      const raw = s.path.startsWith('app:') ? s.path.slice(4) : 'direct';
      const key = SOURCE_LABELS[raw] ? raw : 'link';
      count[key]++;
    });
    return Object.keys(SOURCE_LABELS).map(k => ({ key: k, label: SOURCE_LABELS[k], count: count[k] }));
  }

  const api = Object.freeze({
    version: '1.0',
    labels: SOURCE_LABELS,
    summary,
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
