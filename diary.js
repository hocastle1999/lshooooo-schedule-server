// diary.js — 📒 방송 일지 · 타임라인
//
// 방송마다 시작 · 종료 시각, 제목 변경, 최고 시청자 수, 채팅이 폭발한 순간을 자동으로 남기고,
// 매니저가 '📌 지금 표시'로 적은 순간을 '방송이 켜진 뒤 지난 시간'(3:24:10)으로 보여 준다.
//
// - 방송이 켜진 시각은 SOOP 방송 정보(BTIME)로 계산해서, 서버가 늦게 알아채도 다시보기 시각과 맞는다.
// - 채팅 수는 watch.js 가 저장하는 채팅 기록에서 1분마다 다시 센다 (그래서 재시작해도 이어진다).
// - 저장: 방송 하나 = 해시 diaryCasts 의 한 칸(몇 KB, 5분마다), 표시 하나 = 해시 diaryMarks 의 한 칸(바로).
//   따로 둔 이유: 배포할 때 예전 · 새 서버가 잠깐 같이 떠도 매니저가 적은 표시를 서로 덮어쓰지 않는다.

const { hashAll, hashSet, hashDel } = require('./store');
const watch = require('./watch');
const donations = require('./donations');
const auth = require('./auth');

const CASTS = 'diaryCasts', MARKS = 'diaryMarks';
const MAX_CASTS = 60, MAX_MARKS = 300, MAX_SPIKES = 60, TEXT_MAX = 120;
const MIN = 60 * 1000, BUCKET = 5; // 그래프 한 칸 = 5분
const SPIKE_MIN = 40, SPIKE_X = 2.5, SPIKE_GAP = 10, BASE_MIN = 30; // 1분에 40개 이상 + 앞 30분 평소의 2.5배, 10분 안에서는 가장 큰 것 하나
const STATION = 'https://chapi.sooplive.co.kr/api/lshooooo/station';
const INST = Math.random().toString(36).slice(2, 6);

let casts = new Map(); // 방송 번호 → { bno, title, start, end, seen, titles:[[ts,제목]], peak:[수,ts], g:[[채팅,시청자]], spikes:[{ts,n,x,w}], don }
let marks = new Map(); // id → { id, bno, ts, text, by }
let loaded = null, saving = Promise.resolve(), rev = 0, lastMin = -1, lastSave = 0;
const dirty = new Set();
const revOf = () => INST + rev;

const list = () => [...casts.values()].sort((a, b) => a.start - b.start);
const liveCast = () => { const c = list().pop(); return c && !c.end ? c : null; };

// ---- 읽기 · 저장 ----

// 후원 합계는 장부에서 센다. 장부에서 지워진 지난 방송(30일)은 저장해 둔 합계를 쓴다
function donOf(c, now) { const t = donations.totalsOf(c.start, c.end || now); return t && Object.keys(t).length ? t : c.don; }

const isCast = (c) => c && c.bno && c.start > 0;
function clean(c) {
  return { bno: String(c.bno), title: c.title || '', start: c.start, end: c.end || 0, seen: c.seen || c.start, titles: Array.isArray(c.titles) ? c.titles : [], peak: Array.isArray(c.peak) ? c.peak : [0, 0],
    g: Array.isArray(c.g) ? c.g : [], spikes: Array.isArray(c.spikes) ? c.spikes : [], don: c.don || null };
}
function putSpike(arr, s) {
  const near = arr.findIndex((x) => Math.abs(x.ts - s.ts) < SPIKE_GAP * MIN);
  if (near < 0) arr.push(s);
  else if (s.n > arr[near].n) arr[near] = s;
  else return false;
  arr.sort((a, b) => a.ts - b.ts);
  if (arr.length > MAX_SPIKES) arr.splice(arr.indexOf(arr.reduce((m, x) => (x.x < m.x ? x : m))), 1);
  return true;
}
// 같은 방송을 두 서버(또는 저장된 것과 메모리)가 따로 적은 것을 합친다. a 가 지금 것
function join(a, b) {
  a.start = Math.min(a.start, b.start);
  a.seen = Math.max(a.seen, b.seen);
  if (b.peak[0] > a.peak[0]) a.peak = b.peak;
  for (let i = 0; i < b.g.length; i++) { const x = a.g[i] || [0, 0], y = b.g[i] || [0, 0]; a.g[i] = [Math.max(x[0], y[0]), Math.max(x[1], y[1])]; }
  for (const s of b.spikes) putSpike(a.spikes, s);
  a.titles = a.titles.concat(b.titles).sort((x, y) => x[0] - y[0]).filter((t, i, all) => !i || t[1] !== all[i - 1][1]);
  return a;
}
async function read() {
  const c = await hashAll(CASTS), m = await hashAll(MARKS);
  for (const v of Object.values(c)) {
    if (!isCast(v)) continue;
    const saved = clean(v), now = casts.get(saved.bno);
    if (now) join(now, saved); else casts.set(saved.bno, saved);
  }
  marks = new Map(Object.values(m).filter((x) => x && x.id && x.bno).map((x) => [x.id, x]));
  closeOld(); rev++;
}
function ready() {
  if (!loaded) { loaded = read(); loaded.catch(() => { loaded = null; }); }
  return loaded;
}
// 저장 · 표시 바꾸기는 한 줄로 세워서, 다시 읽는 중에 끼어들지 않게 한다
function queue(fn) { const p = saving.then(fn); saving = p.catch(() => {}); return p; }
function save() {
  return queue(async () => {
    if (!dirty.size) return;
    await ready(); // 저장된 것과 합친 뒤에만 쓴다 (못 읽었는데 덮어쓰지 않게)
    const part = [...dirty]; dirty.clear();
    const now = Date.now(), obj = {};
    for (const b of part) { const c = casts.get(b); if (c) { c.don = donOf(c, now); obj[b] = c; } }
    try { if (Object.keys(obj).length) await hashSet(CASTS, obj); lastSave = now; }
    catch (e) { part.forEach((b) => dirty.add(b)); throw e; }
    await prune();
  }).catch((e) => console.error('[diary] 저장 실패 (1분 뒤 다시):', e.message));
}
async function prune() {
  const old = list().slice(0, -MAX_CASTS).map((c) => c.bno);
  if (!old.length) return;
  const gone = [...marks.values()].filter((m) => old.includes(m.bno)).map((m) => m.id);
  await hashDel(CASTS, old); if (gone.length) await hashDel(MARKS, gone);
  old.forEach((b) => casts.delete(b)); gone.forEach((id) => marks.delete(id)); rev++;
}
// 끝난 걸 못 본 방송 (서버가 꺼진 사이): 마지막으로 본 시각에 끝난 것으로
function closeOld() {
  const all = list();
  all.forEach((c, i) => { if (!c.end && i < all.length - 1) { c.end = Math.max(c.seen, c.start); dirty.add(c.bno); } });
}

// ---- 자동 기록 ----

async function onStatus(s) {
  const now = Date.now();
  if ((s.state === 'live' || s.state === 'restricted') && s.bno) {
    const on = liveCast();
    if (s.state === 'restricted' && on && on.bno === String(s.bno)) return; // 19세 방송: 1분마다 다시 오는 알림. 일지는 그대로 이어진다
    const bno = String(s.bno), title = s.title || '';
    await ready().catch(() => {}); // 저장소가 막혀 있어도 새로 적기 시작하고, 읽히면 그때 합친다
    let c = casts.get(bno);
    if (!c) { casts.set(bno, c = clean({ bno, title, start: s.startedAt || now, seen: now })); lastMin = -1; }
    c.end = 0; c.seen = now;
    if (!c.titles.length) c.titles.push([now - c.start < 5 * MIN ? c.start : now, title]);
    dirty.add(bno); rev++;
    closeOld(); onTitle(title);
    save(); countViewers();
  } else if (s.state === 'offline') {
    await ready().catch(() => {});
    const c = liveCast();
    if (!c) return;
    if (now - c.seen < 5 * MIN) { c.seen = now; tick(now); c.end = now; } else c.end = c.seen;
    report(c, c.end, '방송 끝');
    dirty.add(c.bno); rev++; save();
  }
}
function onTitle(title) {
  const c = liveCast();
  if (!c || !title) return;
  const last = c.titles[c.titles.length - 1];
  if (last && last[1] === title) return;
  c.titles.push([Date.now(), title]); c.titles = c.titles.slice(-100); c.title = title;
  dirty.add(c.bno); rev++; save();
}

const median = (a) => { const s = a.slice().sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
// 그 1분에 가장 많이 나온 말 (ㅋㅋㅋㅋㅋ 처럼 늘려 쓴 건 줄여서 센다)
function topWord(rows) {
  const n = new Map();
  for (const r of rows) { const w = String(r[3]).trim().replace(/(.)\1{2,}/g, '$1$1$1'); if (w && w.length <= 20) n.set(w, (n.get(w) || 0) + 1); }
  let best = ['', 2];
  for (const e of n) if (e[1] > best[1]) best = e;
  return best[0];
}
// 1분마다: 채팅 수를 세고 폭발한 순간을 찾는다
function tick(now = Date.now()) {
  const c = liveCast();
  if (!c) return;
  c.seen = now;
  const from = Math.max(c.start, now - (BASE_MIN + 10) * MIN), per = new Map();
  for (const r of watch.chatSince(from)) { const m = Math.floor((r[0] - c.start) / MIN); if (!per.has(m)) per.set(m, []); per.get(m).push(r); }
  const count = (m) => (per.has(m) ? per.get(m).length : 0);
  const cur = Math.floor((now - c.start) / MIN);
  for (let b = Math.ceil((from - c.start) / MIN / BUCKET); b * BUCKET <= cur; b++) {
    let n = 0; for (let k = 0; k < BUCKET; k++) n += count(b * BUCKET + k);
    while (c.g.length <= b) c.g.push([0, 0]);
    c.g[b][0] = Math.max(c.g[b][0], n);
  }
  for (let m = Math.max(lastMin + 1, cur - 5, 0); m < cur; m++) { // 다 지난 1분만 본다
    lastMin = m;
    const base = []; for (let k = Math.max(0, m - BASE_MIN); k < m; k++) if (count(k)) base.push(count(k));
    if (base.length < 10 || count(m) < SPIKE_MIN) continue;
    const x = count(m) / Math.max(1, median(base));
    if (x >= SPIKE_X && putSpike(c.spikes, { ts: c.start + m * MIN, n: count(m), x: Math.round(x * 10) / 10, w: topWord(per.get(m)) })) rev++;
  }
  dirty.add(c.bno);
  if (now - lastReport >= 60 * MIN) report(c, now, '방송 중');
  if (now - lastSave >= BUCKET * MIN - 1000) { rev++; save(); }
}
// 하루 채팅을 모두 저장할 수 있는지 따져 보려고, 방송 중 1시간마다와 끝날 때 채팅 양을 서버 기록에 남긴다
let lastReport = Date.now();
function report(c, now, why) {
  lastReport = now;
  const n = c.g.reduce((a, x) => a + x[0], 0), rows = watch.chatSince(c.start), info = watch.chatInfoRaw();
  const avg = rows.length ? Buffer.byteLength(JSON.stringify(rows)) / rows.length : 0;
  const top = Math.max(0, ...c.g.map((x) => x[0])) / BUCKET;
  console.log(`[채팅 양] ${why} · 방송 ${((now - c.start) / 3600000).toFixed(1)}시간 · 채팅 ${n}줄 · 한 줄 평균 ${avg.toFixed(0)}바이트 · 모두 저장하면 약 ${(n * avg / 1048576).toFixed(2)}MB · 가장 많을 때 1분 ${top.toFixed(0)}줄 · 남아 있는 ${info.stored}줄(최대 ${info.max})은 최근 ${((now - info.since) / 3600000).toFixed(1)}시간치`);
}
// 2분마다: SOOP 방송국 정보의 지금 시청자 수
async function countViewers() {
  const c = liveCast();
  if (!c) return;
  try {
    const res = await fetch(STATION, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    const b = res.ok ? (await res.json()).broad : null;
    if (b && String(b.broad_no) === c.bno) addViewers(Number(b.current_sum_viewer));
  } catch (e) { /* 한 번 놓쳐도 2분 뒤에 다시 */ }
}
function addViewers(n, now = Date.now()) {
  const c = liveCast();
  if (!c || !(n > 0)) return;
  const b = Math.floor((now - c.start) / MIN / BUCKET);
  while (c.g.length <= b) c.g.push([0, 0]);
  c.g[b][1] = Math.max(c.g[b][1], n);
  if (n > c.peak[0]) c.peak = [n, now];
}

// ---- 화면 ----

const marksOf = (bno) => [...marks.values()].filter((m) => m.bno === bno).sort((a, b) => a.ts - b.ts);
function view(bno) {
  const all = list().reverse(), c = casts.get(String(bno || '')) || all[0] || null, live = liveCast();
  return {
    rev: revOf(), now: Date.now(), live: live && (watch.isLive() || watch.isRestricted()) ? live.bno : '',
    casts: all.map((x) => ({ bno: x.bno, title: x.title, start: x.start, end: x.end })),
    cast: c && { ...c, step: BUCKET * MIN, don: donOf(c, Date.now()), marks: marksOf(c.bno) },
  };
}
const textOf = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX);
// 화면에서 고친 시각(방송이 켜진 뒤 지난 초) → 실제 시각
function timeOf(c, sec) {
  const n = Number(sec), ts = c.start + Math.round(n * 1000);
  return sec !== null && sec !== '' && Number.isFinite(n) && n >= 0 && ts <= (c.end || Date.now()) + MIN ? ts : 0;
}

function mount(app) {
  app.use('/api/diary', (req, res, next) => ready().then(() => next(), (e) => res.status(503).json({ error: '저장소를 읽지 못했어요: ' + e.message })));
  app.get('/api/diary', (req, res) => {
    const c = casts.get(String(req.query.bno || ''));
    if (req.query.rev && req.query.rev === revOf() && (c || !req.query.bno)) return res.json({ same: true, now: Date.now() });
    res.json(view(req.query.bno));
  });
  const fail = (res, e) => res.status(503).json({ error: '저장하지 못했어요: ' + e.message });
  // 표시 추가: at(지난 초)이 없으면 지금
  app.post('/api/diary/marks', async (req, res) => {
    const b = req.body || {}, now = Date.now();
    const c = b.bno ? casts.get(String(b.bno)) : liveCast();
    if (!c) return res.status(400).json({ error: '지금은 방송 중이 아니에요' });
    const has = b.at !== undefined && b.at !== null;
    if (!has && c.end) return res.status(400).json({ error: '끝난 방송은 시각을 적어 주세요' });
    const ts = has ? timeOf(c, b.at) : now;
    if (!ts) return res.status(400).json({ error: '방송 시간 안의 시각을 적어 주세요 (예: 3:24:10)' });
    if (marksOf(c.bno).length >= MAX_MARKS) return res.status(400).json({ error: `한 방송에 ${MAX_MARKS}개까지 표시할 수 있어요` });
    const m = { id: now.toString(36) + Math.random().toString(36).slice(2, 6), bno: c.bno, ts, text: textOf(b.text), by: auth.who(req) || '' };
    try { await queue(async () => { await hashSet(MARKS, { [m.id]: m }); marks.set(m.id, m); rev++; }); } catch (e) { return fail(res, e); }
    res.json({ id: m.id, ...view(c.bno) });
  });
  app.post('/api/diary/marks/:id', async (req, res) => {
    const m = marks.get(req.params.id), b = req.body || {}, c = m && casts.get(m.bno);
    if (!c) return res.status(404).json({ error: '다른 매니저가 지운 표시예요' });
    const ts = b.at === undefined ? m.ts : timeOf(c, b.at);
    if (!ts) return res.status(400).json({ error: '방송 시간 안의 시각을 적어 주세요 (예: 3:24:10)' });
    const next = { ...m, ts, text: textOf(b.text) };
    try { await queue(async () => { await hashSet(MARKS, { [m.id]: next }); marks.set(m.id, next); rev++; }); } catch (e) { return fail(res, e); }
    res.json(view(m.bno));
  });
  app.delete('/api/diary/marks/:id', async (req, res) => {
    const m = marks.get(req.params.id);
    if (m) try { await queue(async () => { await hashDel(MARKS, [m.id]); marks.delete(m.id); rev++; }); } catch (e) { return fail(res, e); }
    res.json(view(m ? m.bno : ''));
  });
}

// 서버가 켜질 때: 못 읽으면 1분마다 다시. 2분 뒤에는 예전 서버가 마지막에 적은 것까지 한 번 더 합친다
async function resume() {
  try { await ready(); setTimeout(() => queue(read).catch((e) => console.error('[diary] 다시 읽기 실패:', e.message)), 2 * MIN).unref(); }
  catch (e) { console.error('[diary] 복구 실패 (1분 뒤 다시):', e.message); setTimeout(resume, MIN).unref(); }
}

watch.onStatusLine((s) => { onStatus(s).catch((e) => console.error('[diary] 방송 상태 기록 실패:', e.message)); });
watch.onTitleLine(onTitle);
watch.onExit(() => { const c = liveCast(); if (c) dirty.add(c.bno); return save(); });
setInterval(() => { try { tick(); } catch (e) { console.error('[diary] 채팅 세기 실패:', e.message); } }, MIN).unref();
setInterval(countViewers, 2 * MIN).unref();

module.exports = { mount, resume, _onStatus: onStatus, _onTitle: onTitle, _tick: tick, _addViewers: addViewers, _save: save, _merge: () => queue(read), _reset: () => { lastMin = -1; } };
