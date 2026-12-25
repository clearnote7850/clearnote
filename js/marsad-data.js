/* ============================================================
   js/marsad-data.js: محرك بيانات المرصد (النسخة 1.2)
   يقرأ study_sessions و users و content_tree ويحسب الأرقام.

   ما تغيّر عن 1.1 (كل بند سببه خطأ في رقم ظاهر في اللوحة):
   1) "الدخول" صار زيارة لا وثيقة: كل تحديث للصفحة أو رجوع من خمول
      كان يفتح وثيقة جديدة فتُحسب دخولاً زائداً. الآن الجلسات
      المتتابعة لنفس الطالب (فجوة أقل من 30 دقيقة) تُجمع في زيارة.
   2) الجلسة التي تعبر منتصف الليل: صار وقتها يُقص على حدود الفترة
      بتوقيت القاهرة، بدل ما تُحسب كلها على يوم بدايتها. وكذلك
      الجلسة التي بدأت قبل الفترة واستمرت داخلها لم تعد تُفقد.
   3) الدقائق تُحسب من الوقت الفعلي داخل الفترة، لا من مجموع
      الوثائق التي بدأت داخلها.
   4) متوسط الجلسة صار على الزيارات التي لها وقت فعلي فقط، فلم تعد
      الفتحات الصفرية تسحبه لتحت.
   5) "عودة الطلاب" صارت عيّنة حقيقية: الطلاب الجدد (من createdAt)
      في الأسبوع قبل الماضي، وكم منهم عاد في آخر 7 أيام. قبلها كان
      أي طالب نشط في النافذة يُحسب "جديداً" فتطلع النسبة 100%.
   6) مقارنة "الفترة السابقة" لليوم/الساعة صارت نفس الساعة أمس، لا
      الساعات التي قبل منتصف الليل.
   7) الدروس الأقل فتحاً: الفتحات التي لا تطابق عنواناً في شجرة
      المحتوى لم تعد تختفي بصمت، تظهر في سطر مستقل.
   8) تشخيصات: عدد الوثائق المقروءة، والجلسات المرفوضة، والجلسات
      التي وصلت سقف 6 ساعات.
   9) وقت المنصة ووقت الدروس لا يُجمعان معاً (الدرس داخل جلسة المنصة).
   ============================================================ */
(function () {
  'use strict';

  const TZ = 'Africa/Cairo';
  const HOUR = 3600 * 1000;
  const DAY = 24 * HOUR;
  const ONLINE_WINDOW = 6 * 60 * 1000;         // جلسة حُدّثت خلال 6 دقائق تُعد متصلة
  const MAX_DAYS = 366;
  const MAX_COMPARE = 5;
  const MAX_SESSION_SEC = 21600;               // سقف وثيقة الجلسة في firestore.rules
  const SESSION_LOOKBACK_MS = MAX_SESSION_SEC * 1000 + HOUR; // جلسة بدأت قبل الفترة وقد تمتد داخلها
  const VISIT_GAP_MS = 30 * 60 * 1000;         // فجوة تفصل زيارتين
  const INACTIVE_LOOKBACK_DAYS = 90;           // مدى كافٍ لمعرفة آخر ظهور حقيقي
  const SOURCE_LABELS = { direct: 'مباشر', search: 'بحث', share: 'رابط مشارك', invite: 'دعوة', link: 'إحالة أخرى' };

  // مؤشر الدخول في بطاقة المؤشرات. سطر واحد يتغيّر لو حب رقم واحد بس:
  //   'both'   = الزيارات رقم كبير، والفتحات رقم صغير بجانبه (الوضع الحالي)
  //   'visits' = رقم واحد: الزيارات
  //   'opens'  = رقم واحد: الفتحات
  // باقي اللوحة (الطلاب، المقارنة، دخول آخر ساعة/اليوم...) تفضل على الزيارات.
  const ENTRY_MODE = 'both';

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
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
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

  // مقارنة اليوم/الساعة تكون بنفس الوقت أمس، لا بالساعات التي قبل منتصف الليل
  function previousWindow(from, to) {
    const len = to - from;
    if (len <= 2 * DAY) return { from: from - DAY, to: to - DAY, label: 'أمس في نفس الوقت' };
    return { from: from - len, to: from, label: 'الفترة السابقة' };
  }

  function parseTime(v) {
    if (v == null) return 0;
    if (typeof v === 'number') return v;
    if (v instanceof Date) return v.getTime();
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    const t = Date.parse(String(v));
    return isNaN(t) ? 0 : t;
  }
  function secOf(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function minutes(sec) { return Math.round((sec || 0) / 60); }
  function avgMinutes(sec, count) { return count ? Math.round((sec / count / 60) * 10) / 10 : 0; }
  function pct(cur, prev) {
    // مفيش مقارنة ممكنة لو الفترة السابقة صفر: null تعني "مش متاح"،
    // مش 0% ولا 100% اللي بتتقري كأنها نتيجة حقيقية
    if (!prev) return null;
    return Math.round(((cur - prev) / prev) * 100);
  }
  function median(arr) {
    if (!arr.length) return 0;
    const s2 = arr.slice().sort((a, b) => a - b);
    const m = Math.floor(s2.length / 2);
    return s2.length % 2 ? s2[m] : (s2[m - 1] + s2[m]) / 2;
  }
  function newDiag() {
    return { fetched: 0, badStart: 0, noUid: 0, capped: 0, future: 0, over24h: 0, noEnd: 0 };
  }
  function uidSetOf(uids) {
    return (Array.isArray(uids) && uids.length) ? new Set(uids) : null;
  }

  // ---------- قراءة البيانات ----------
  // نقرأ أيضاً ما بدأ قبل بداية الفترة بسقف أقصى جلسة، لأن جلسة الساعة 11:30
  // مساءً قد تحمل وقتاً بعد منتصف الليل داخل الفترة المطلوبة.
  async function fetchSessions(fromMs, toMs2, diag) {
    const q = D.query(
      D.collection(D.db, 'study_sessions'),
      D.where('start', '>=', new Date(fromMs - SESSION_LOOKBACK_MS)),
      D.where('start', '<', new Date(toMs2))
    );
    const snap = await D.getDocs(q);
    const out = [];
    snap.docs.forEach(d => {
      const s = d.data() || {};
      const start = parseTime(s.start);
      if (diag) diag.fetched++;
      if (!start) { if (diag) diag.badStart++; return; }
      if (!s.uid) { if (diag) diag.noUid++; return; }
      // ساعة الجهاز غلط: بداية في المستقبل بتوقع الجلسة في يوم غلط، فنتجاهلها ونعدّها
      if (start > Date.now() + 5 * 60 * 1000) { if (diag) diag.future++; return; }
      let duration = secOf(s.duration);
      if (duration > DAY / 1000) { if (diag) diag.over24h++; duration = DAY / 1000; }
      if (diag && duration >= MAX_SESSION_SEC) diag.capped++;
      if (diag && !parseTime(s.end)) diag.noEnd++;
      out.push({
        uid: s.uid,
        kind: s.kind === 'platform' ? 'platform' : 'content',
        path: String(s.path || ''),
        duration,
        start,
        last: Math.max(parseTime(s.end), start)
      });
    });
    return out;
  }

  async function usersMap() {
    if (usersCache && Date.now() - usersAt < 120000) return usersCache;
    const snap = await D.getDocs(D.collection(D.db, 'users'));
    const m = new Map();
    snap.forEach(d => {
      const u = d.data() || {};
      m.set(d.id, {
        uid: d.id,
        name: u.name || 'بدون اسم',
        role: u.role || 'student',
        created: parseTime(u.createdAt)
      });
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
  // الجلسات المتتابعة لنفس الطالب (فجوة أقل من 30 دقيقة) زيارة واحدة.
  function sessionize(list) {
    const byUid = new Map();
    list.forEach(s => {
      if (!byUid.has(s.uid)) byUid.set(s.uid, []);
      byUid.get(s.uid).push(s);
    });
    const visits = [];
    byUid.forEach((arr, uid) => {
      arr.sort((a, b) => a.start - b.start);
      let cur = null;
      arr.forEach(s => {
        const end = s.start + s.duration * 1000;
        if (cur && s.start - cur.endMs <= VISIT_GAP_MS) {
          cur.endMs = Math.max(cur.endMs, end, s.start);
          cur.last = Math.max(cur.last, s.last);
          cur.sessions.push(s);
        } else {
          cur = { uid, start: s.start, endMs: Math.max(end, s.start), last: Math.max(s.last, s.start), sessions: [s] };
          visits.push(cur);
        }
      });
    });
    visits.sort((a, b) => a.start - b.start);
    return visits;
  }

  // الوقت الفعلي للجلسة داخل [from, to). الجلسة تمتد من بدايتها لمسافة مدتها.
  function secIn(s, from, to) {
    if (!s.duration) return 0;
    const a = s.start;
    const b = s.start + s.duration * 1000;
    const lo = Math.max(a, from);
    const hi = Math.min(b, to);
    return hi > lo ? (hi - lo) / 1000 : 0;
  }

  // نفس الفكرة لكن على اتحاد الفترات: لو الطالب فاتح تابين في نفس الوقت،
  // الوقت المشترك مايتحسبش مرتين (ده كان بيضاعف الدقائق).
  function unionSec(sessions, from, to) {
    const iv = [];
    sessions.forEach(s => {
      if (!s.duration) return;
      const a = Math.max(s.start, from);
      const b = Math.min(s.start + s.duration * 1000, to);
      if (b > a) iv.push([a, b]);
    });
    if (!iv.length) return 0;
    iv.sort((x, y) => x[0] - y[0]);
    let total = 0, a0 = iv[0][0], b0 = iv[0][1];
    for (let i = 1; i < iv.length; i++) {
      if (iv[i][0] <= b0) {
        if (iv[i][1] > b0) b0 = iv[i][1];
      } else {
        total += b0 - a0;
        a0 = iv[i][0];
        b0 = iv[i][1];
      }
    }
    total += b0 - a0;
    return total / 1000;
  }

  function compute(list, from, to) {
    const r = {
      entries: 0, opens: 0, filesOpened: 0, platformSec: 0, contentSec: 0, visitsWithTime: 0, visitSecs: [],
      hours: Array(24).fill(0), days: new Map(), users: new Map(),
      paths: new Map(), uids: new Set()
    };
    const plat = [];
    const cont = [];
    list.forEach(s => (s.kind === 'platform' ? plat : cont).push(s));

    // الفتحات: كل وثيقة جلسة منصة بدأت داخل الفترة، زي الرقم القديم بالظبط
    plat.forEach(s => { if (s.start >= from && s.start < to) r.opens++; });

    const userOf = (uid) => {
      let u = r.users.get(uid);
      if (!u) { u = { entries: 0, platformSec: 0, contentSec: 0, visits: 0, last: 0 }; r.users.set(uid, u); }
      return u;
    };

    sessionize(plat).forEach(v => {
      const u = userOf(v.uid);
      u.last = Math.max(u.last, v.last);
      const sec = unionSec(v.sessions, from, to);
      if (sec > 0) {
        r.platformSec += sec;
        u.platformSec += sec;
        r.visitsWithTime++;
        u.visits++;
        r.visitSecs.push(sec);
        r.uids.add(v.uid);
      }
      // الزيارة تُحسب دخولاً في اليوم الذي بدأت فيه، بشرط أن يكون فيها وقت فعلي
      if (sec > 0 && v.start >= from && v.start < to) {
        r.entries++;
        u.entries++;
        r.hours[cairoHour(v.start)]++;
        const dk = cairoKey(v.start);
        r.days.set(dk, (r.days.get(dk) || 0) + 1);
        r.uids.add(v.uid);
      }
    });

    cont.forEach(s => {
      const u = userOf(s.uid);
      u.last = Math.max(u.last, s.last);
      const sec = secIn(s, from, to);
      if (sec > 0) {
        r.contentSec += sec;
        u.contentSec += sec;
        r.uids.add(s.uid);
      }
      if (s.start >= from && s.start < to) {
        r.filesOpened++;
        r.uids.add(s.uid);
      }
      const p = r.paths.get(s.path) || { opens: 0, sec: 0 };
      if (s.start >= from && s.start < to) p.opens++;
      p.sec += sec;
      r.paths.set(s.path, p);
    });

    return r;
  }

  function kpisOf(a, prev, label) {
    return {
      entries: a.entries,
      visits: a.entries,
      opens: a.opens,
      entryMode: ENTRY_MODE,
      activeStudents: a.uids.size,
      studyMinutes: minutes(a.platformSec),
      contentMinutes: minutes(a.contentSec),
      avgSessionMinutes: avgMinutes(a.platformSec, a.visitsWithTime),
      medianSessionMinutes: a.visitSecs.length ? Math.round((median(a.visitSecs) / 60) * 10) / 10 : 0,
      filesOpened: a.filesOpened,
      entriesDelta: pct(a.entries, prev ? prev.entries : 0),
      previousLabel: label || 'الفترة السابقة'
    };
  }

  // ---------- الواجهات العامة ----------

  // الملخص الرئيسي (العقد الذي تنتظره صفحة الإدارة)
  async function summary(opts) {
    opts = opts || {};
    const { from, to } = resolveRange(opts);
    const prev = previousWindow(from, to);
    const uidSet = uidSetOf(opts.uids);
    const diag = newDiag();

    const fetchFrom = Math.min(from, prev.from);
    const all = (await fetchSessions(fetchFrom, to, diag)).filter(s => !uidSet || uidSet.has(s.uid));
    const A = compute(all, from, to);
    const P = compute(all, prev.from, prev.to);
    const users = await usersMap();

    const kpis = kpisOf(A, P, prev.label);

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
        avgSessionMinutes: avgMinutes(u.platformSec, u.visits),
        lastSeen: u.last
      };
    }).sort((a, b) => b.studyMinutes - a.studyMinutes);

    let returning = 0;
    A.uids.forEach(uid => { if (P.uids.has(uid)) returning++; });

    return {
      range: { from, to },
      previous: prev,
      kpis,
      hours: A.hours.slice(),
      daily,
      topFiles,
      students,
      returningStudents: returning,
      newStudents: A.uids.size - returning,
      previousActive: P.uids.size,
      diagnostics: diag
    };
  }

  // عودة الطلاب:
  // أسبوع: الطلاب الجدد (حسب تاريخ إنشاء الحساب) قبل 7 إلى 14 يوماً، كم منهم عاد خلال آخر 7 أيام.
  // شهر: الجدد قبل 30 إلى 37 يوماً، كم منهم عاد خلال آخر 30 يوماً.
  async function retention(opts) {
    const now = Date.now();
    const uidSet = uidSetOf(opts && opts.uids);
    const users = await usersMap();
    const diag = newDiag();
    const list = (await fetchSessions(now - 38 * DAY, now + HOUR, diag))
      .filter(s => s.kind === 'platform' && (!uidSet || uidSet.has(s.uid)));

    const active = (from, to) => {
      const set = new Set();
      list.forEach(s => { if (s.start >= from && s.start < to) set.add(s.uid); });
      return set;
    };
    const cohortOf = (from, to) => {
      const set = new Set();
      users.forEach((u, uid) => {
        if (u.role !== 'student') return;
        if (uidSet && !uidSet.has(uid)) return;
        if (!u.created) return;
        if (u.created >= from && u.created < to) set.add(uid);
      });
      return set;
    };
    const rate = (cohort, back) => {
      const c = cohort.size;
      let b = 0;
      cohort.forEach(uid => { if (back.has(uid)) b++; });
      return { cohort: c, back: b, rate: c ? Math.round((b / c) * 100) : null, small: c > 0 && c < 10 };
    };

    const weekCohort = cohortOf(now - 14 * DAY, now - 7 * DAY);
    const monthCohort = cohortOf(now - 37 * DAY, now - 30 * DAY);
    return {
      basis: 'createdAt',
      week: rate(weekCohort, active(now - 7 * DAY, now + HOUR)),
      month: rate(monthCohort, active(now - 30 * DAY, now + HOUR))
    };
  }

  // الطلاب غير النشطين خلال آخر N يوماً (7 أو 14 أو 30)
  async function inactive(opts) {
    opts = opts || {};
    const days = Math.min(Math.max(Number(opts.days) || 7, 1), 30);
    const uidSet = uidSetOf(opts.uids);
    const now = Date.now();
    const diag = newDiag();
    const all = await fetchSessions(now - Math.max(INACTIVE_LOOKBACK_DAYS, days) * DAY, now + HOUR, diag);
    const recent = new Set();
    const lastBy = new Map();
    all.forEach(s => {
      if (s.start >= now - days * DAY) recent.add(s.uid);
      lastBy.set(s.uid, Math.max(lastBy.get(s.uid) || 0, s.last));
    });
    const users = await usersMap();
    const list = [];
    let neverSeen = 0;
    users.forEach((u, uid) => {
      if (u.role !== 'student') return;
      if (uidSet && !uidSet.has(uid)) return;
      if (recent.has(uid)) return;
      const last = lastBy.get(uid) || null;
      if (!last) neverSeen++;
      list.push({ uid, name: u.name, lastSeen: last });
    });
    list.sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
    return { days, count: list.length, neverSeen, lookbackDays: INACTIVE_LOOKBACK_DAYS, list };
  }

  // المتصلون الآن (تقريبي: دقة حتى 5 دقائق)
  async function online(opts) {
    const now = Date.now();
    const uidSet = uidSetOf(opts && opts.uids);
    const diag = newDiag();
    const list = await fetchSessions(now - DAY, now + HOUR, diag);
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
      const diag = newDiag();
      const list = (await fetchSessions(from, to, diag)).filter(s => !uidSet || uidSet.has(s.uid));
      out.push({ label: p.label || '', from, to, kpis: kpisOf(compute(list, from, to)) });
    }
    return out;
  }

  // الدروس والفيديوهات الأقل فتحاً (تشمل الصفر)
  async function leastOpened(opts) {
    opts = opts || {};
    const { from, to } = resolveRange(opts);
    const uidSet = uidSetOf(opts.uids);
    const diag = newDiag();
    const list = (await fetchSessions(from, to, diag)).filter(s => !uidSet || uidSet.has(s.uid));
    const A = compute(list, from, to);
    const nodes = await contentNodes();
    const known = new Set(nodes.map(n => n.title));
    const rows = nodes.map(n => {
      const p = A.paths.get(n.title);
      return { title: n.title, opens: p ? p.opens : 0, minutes: p ? minutes(p.sec) : 0 };
    });
    // فتحات لا تطابق أي درس في الشجرة (درس اتغير اسمه أو اتحذف): كانت تختفي
    let uOpens = 0, uSec = 0;
    A.paths.forEach((v, path) => {
      if (known.has(path)) return;
      uOpens += v.opens;
      uSec += v.sec;
    });
    if (uOpens > 0) {
      rows.push({ title: 'دروس مش موجودة في شجرة المحتوى', opens: uOpens, minutes: minutes(uSec), unmatched: true });
    }
    rows.sort((a, b) => (a.opens - b.opens) || String(a.title).localeCompare(String(b.title), 'ar'));
    return rows.slice(0, Number(opts.limit) || 10);
  }

  // مصادر الوصول لزيارات المنصة
  async function sources(opts) {
    const { from, to } = resolveRange(opts || {});
    const uidSet = uidSetOf(opts && opts.uids);
    const diag = newDiag();
    const list = (await fetchSessions(from, to, diag))
      .filter(s => s.kind === 'platform' && (!uidSet || uidSet.has(s.uid)));
    const count = {};
    Object.keys(SOURCE_LABELS).forEach(k => { count[k] = 0; });
    sessionize(list).forEach(v => {
      if (!(v.start >= from && v.start < to)) return;
      const first = v.sessions[0] || {};
      const raw = String(first.path || '').startsWith('app:') ? String(first.path).slice(4) : 'direct';
      const key = Object.prototype.hasOwnProperty.call(SOURCE_LABELS, raw) ? raw : 'link';
      count[key]++;
    });
    return Object.keys(SOURCE_LABELS).map(k => ({ key: k, label: SOURCE_LABELS[k], count: count[k] }));
  }

  const api = Object.freeze({
    version: '1.2',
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
