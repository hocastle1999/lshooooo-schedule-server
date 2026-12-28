// donations.js — 📒 후원 장부
//
// 룰렛 수집을 켜지 않아도, 방송이 켜져 있으면 별풍선 / 애드벌룬 / 도전미션 / 대결미션 후원을 항상 적어 둔다.
// (수집을 늦게 켜면 그 전 후원은 되살릴 방법이 없었다)
// 룰렛 페이지의 '후원 장부' 탭에서 시간을 골라 보고, 그 시간 후원으로 룰렛 명단을 만든다.
//
// - 채팅방 연결은 새로 만들지 않고 watch.js 의 연결을 같이 쓴다.
// - 저장은 새 줄만 30초마다 (그리고 서버가 꺼질 때) Redis 목록 끝에 덧붙인다.
// - 배포할 때는 예전 서버와 새 서버가 잠깐 같이 떠 있어서 같은 후원이 두 번 적힐 수 있다.
//   그래서 줄마다 서버 표시를 넣고, 서로 다른 서버가 적은 같은 후원은 하나로 본다.

const { mustGetState, setState, listAppend, listAll } = require('./store');
const watch = require('./watch');
const roulette = require('./roulette');

const LIST = 'donationLines';
const CASTS = 'donationCasts';
const CATS = roulette.CATEGORIES;
const MAX_ROWS = 20000;
const KEEP_MS = 30 * 24 * 3600 * 1000;
const MAX_CASTS = 60;
const SAVE_MS = 30 * 1000;
const SAME_MS = 5000; // 두 서버가 같은 후원을 적은 시각 차이로 볼 최대값
const INST = Math.random().toString(36).slice(2, 6); // 이 서버 표시

let rows = []; // [시각, 종류 번호, 아이디, 닉네임, 개수, 미션 제목, 서버 표시] 오래된 → 최신
let fresh = []; // 아직 저장 안 한 줄
let casts = []; // [{ bno, title, start, end }] 오래된 → 최신, end 0 = 방송 중
let loaded = null, saveTimer = null, saving = Promise.resolve();

// ---- 읽기 · 저장 ----

// 시간 순으로 놓고, 다른 서버가 같은 때 적은 같은 후원은 하나만 남긴다 (한 사람이 연달아 같은 개수를 쏜 건 서버 표시가 같아서 그대로 둔다)
function tidy(list) {
  const cut = Date.now() - KEEP_MS;
  const all = list.filter((r) => Array.isArray(r) && r[0] >= cut && CATS[r[1]]).sort((a, b) => a[0] - b[0]);
  const out = [], recent = new Map(); // 후원 내용 → 아직 짝을 못 찾은 줄들
  for (const r of all) {
    const key = [r[1], r[2], r[4], r[5]].join('|');
    const wait = (recent.get(key) || []).filter((x) => r[0] - x[0] <= SAME_MS);
    const twin = wait.findIndex((x) => x[6] !== r[6]);
    if (twin >= 0) wait.splice(twin, 1); // 짝을 찾았으니 이 줄은 버린다
    else { out.push(r); wait.push(r); }
    recent.set(key, wait);
  }
  return out.slice(-MAX_ROWS);
}

function ready() {
  if (!loaded) {
    loaded = (async () => {
      const c = await mustGetState(CASTS, []), saved = await listAll(LIST);
      const now = casts; // 읽는 사이에 방송이 잡혔으면 합친다
      casts = Array.isArray(c) ? c : [];
      for (const x of now) castUp(x);
      rows = tidy(saved.concat(fresh));
      isReady = true;
    })();
    loaded.catch(() => { loaded = null; }); // 실패하면 다음에 다시 읽는다
  }
  return loaded;
}

function saveSoon(ms = SAVE_MS) { if (!saveTimer) saveTimer = setTimeout(save, ms); }
function save() {
  clearTimeout(saveTimer); saveTimer = null;
  saving = saving.then(async () => {
    if (!fresh.length) return;
    const part = fresh; fresh = [];
    try { await listAppend(LIST, part, MAX_ROWS); }
    catch (e) { fresh = part.concat(fresh); throw e; }
  }).catch((e) => { console.error('[donations] 저장 실패 (1분 뒤 다시):', e.message); saveSoon(60 * 1000); });
  return saving;
}
// 배포 때 예전 서버가 마지막에 적은 줄까지 합치려고, 켜지고 2분 뒤 한 번 더 읽는다
function mergeAgain() {
  saving = saving.then(async () => { const saved = await listAll(LIST); rows = tidy(saved.concat(fresh)); })
    .catch((e) => console.error('[donations] 다시 읽기 실패:', e.message));
  return saving;
}

// ---- 받기 ----

function onPacket(pkt) {
  const d = roulette.parseDonation(pkt);
  if (!d) return;
  const row = [Date.now(), CATS.indexOf(d.category), d.id || d.name, d.name, d.count, String(d.title || '').slice(0, 100), INST];
  rows.push(row); fresh.push(row);
  if (rows.length > MAX_ROWS + 500) rows = rows.slice(-MAX_ROWS);
  saveSoon();
}

// 방송 하나 적기: 같은 방송 번호면 이어 붙이고, 새 번호면 새로 만든다
function castUp({ bno, title, start }) {
  let c = casts.find((x) => x.bno === bno);
  if (!c) {
    const prev = casts[casts.length - 1];
    if (prev && !prev.end) prev.end = start; // 서버가 꺼진 사이에 끝난 방송
    casts.push(c = { bno, title: title || '', start, end: 0 });
    casts = casts.slice(-MAX_CASTS);
  }
  c.end = 0;
  if (title) c.title = title;
}
const saveCasts = () => ready().then(() => setState(CASTS, casts)).catch((e) => console.error('[donations] 방송 목록 저장 실패:', e.message));
function onStatus(s) {
  const last = casts[casts.length - 1];
  if (s.state === 'restricted' && last && !last.end && last.bno === String(s.bno)) return; // 19세 방송: 끝난 게 아니다
  if ((s.state === 'live' || s.state === 'restricted') && s.bno) { castUp({ bno: String(s.bno), title: s.title, start: s.startedAt || Date.now() }); saveCasts(); }
  else if (s.state === 'offline' && last && !last.end) { last.end = Date.now(); saveCasts(); save(); }
}
function onTitle(title) {
  const last = casts[casts.length - 1];
  if (last && !last.end && title && last.title !== title) { last.title = title; saveCasts(); }
}

// ---- 계산 ----

const inRange = (from, to) => rows.filter((r) => r[0] >= from && r[0] <= to);
// 룰렛 명단과 같은 모양: 처음 후원한 순서, 닉네임은 최신 것
function entriesOf(from, to) {
  const map = new Map();
  for (const [ts, cat, id, name, count] of inRange(from, to)) {
    let e = map.get(id);
    if (!e) map.set(id, e = { key: id, id, name, counts: {} });
    e.name = name;
    e.counts[CATS[cat]] = (e.counts[CATS[cat]] || 0) + count;
    e.lastAt = ts;
  }
  return [...map.values()];
}
// 방송 일지가 쓰는 종류별 합계 { 별풍선: n, … }. 아직 못 읽었거나 30일이 지난 시간이면 null
let isReady = false;
function totalsOf(from, to) {
  if (!isReady || from < Date.now() - KEEP_MS) return null;
  const t = {};
  for (const x of inRange(from, to)) t[CATS[x[1]]] = (t[CATS[x[1]]] || 0) + x[4];
  return t;
}
function rangeOf(q) {
  const from = Number(q.from), to = q.to ? Number(q.to) : Date.now();
  if (!Number.isFinite(from) || !Number.isFinite(to) || from <= 0) return { error: '시작 시각을 골라주세요' };
  if (to <= from) return { error: '끝 시각이 시작 시각보다 뒤여야 해요' };
  return { from, to };
}

function mount(app) {
  app.use('/api/donations', (req, res, next) => ready().then(() => next(), (e) => res.status(503).json({ error: '저장소를 읽지 못했어요: ' + e.message })));
  // 방송 목록 (최신순)
  app.get('/api/donations', (req, res) => {
    const cut = Date.now() - KEEP_MS;
    res.json({ live: watch.isLive(), casts: casts.filter((c) => !c.end || c.end >= cut).slice().reverse(), first: rows.length ? rows[0][0] : 0 });
  });
  app.get('/api/donations/range', (req, res) => {
    const r = rangeOf(req.query);
    if (r.error) return res.status(400).json(r);
    const totals = Object.fromEntries(CATS.map((c) => [c, 0]));
    const list = inRange(r.from, r.to);
    for (const x of list) totals[CATS[x[1]]] += x[4];
    res.json({ ...r, n: list.length, totals, entries: roulette.viewOf(entriesOf(r.from, r.to)) });
  });
  app.get('/api/donations/csv', (req, res) => {
    const r = rangeOf(req.query);
    if (r.error) return res.status(400).json(r);
    const kst = (t) => new Date(t + 9 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    roulette.sendCsv(res, '후원장부.csv', [['시간', '종류', '아이디', '닉네임', '개수', '미션제목'], ...inRange(r.from, r.to).map((x) => [kst(x[0]), CATS[x[1]], x[2], x[3], x[4], x[5]])]);
  });
  // 고른 시간의 후원으로 룰렛 명단을 새로 만든다 (수집은 켜져 있으면 그대로 이어진다)
  app.post('/api/donations/to-roulette', async (req, res) => {
    const r = rangeOf(req.body || {});
    if (r.error) return res.status(400).json(r);
    const entries = entriesOf(r.from, r.to);
    if (!entries.length) return res.status(400).json({ error: '고른 시간에 기록된 후원이 없어요' });
    try { res.json(await roulette.setEntries(entries)); }
    catch (e) { res.status(503).json({ error: e.message }); }
  });
}

// 서버가 켜질 때: 못 읽으면 1분마다 다시 (받은 후원은 그동안 메모리에 모은다)
async function resume() {
  try { await ready(); setTimeout(mergeAgain, 2 * 60 * 1000).unref(); }
  catch (e) { console.error('[donations] 복구 실패 (1분 뒤 다시):', e.message); setTimeout(resume, 60 * 1000).unref(); }
}

watch.onPacketLine(onPacket);
watch.onStatusLine(onStatus);
watch.onTitleLine(onTitle);
watch.onExit(save);

module.exports = { mount, resume, totalsOf, _onPacket: onPacket, _onStatus: onStatus, _onTitle: onTitle, _save: save, _merge: mergeAgain, _tidy: tidy, _ready: ready };
