// roulette.js — 후원 룰렛 명단 (soopchat-roulette.exe 를 사이트로 옮긴 것)
//
// SOOP 채팅에 접속해서 별풍선 / 애드벌룬 / 도전미션 / 대결미션 후원을 받을 때마다
// 후원자 닉네임(아이디)별로 누적하고, lazygyu/roulette 이름 입력창에 그대로
// 붙여넣을 수 있는 "닉네임(아이디)*배수,..." 명단을 만든다.
//
// exe 와 다른 점:
//   - 집계/설정은 store(Upstash)에 저장돼서, 서버가 재시작되거나 재배포돼도
//     명단이 그대로 남고 수집 중이었으면 자동으로 다시 접속한다.
//   - 수집 중지/다른 스트리머로 변경이 된다 (exe 는 실행당 한 번만 연결 가능했음).
//   - 수집 중에는 서버가 잠들지 않게 한다 (keepawake.js).
//
// 전자비서 수집: 후원이 들어오고 그 사람이 30초(설정 가능) 안에 채팅을 치면
//   "닉네임(후원유형 개수) : 채팅내용" 으로 모은다 (룰렛 칸 이름·소원 등을 채팅으로 받을 때).
//   같은 사람이 시간 안에 여러 번 후원하면 개수를 합치고, 채팅은 첫 채팅 하나만 쓴다.
//   화면·복사에는 그 후원(종류가 켜져 있고) 개수가 '기준 개수' 이상인 것만 나온다.

const { SoopChat } = require('./soop-chat');
const { mustGetState, setState, listAppend, listAll, listReplace, hashSet, hashDel, hashAll } = require('./store');
const keepAwake = require('./keepawake');

const CATEGORIES = ['별풍선', '애드벌룬', '도전미션', '대결미션'];
const STATE_KEY = 'roulette'; // 예전 형식 (설정 · 명단 · 전자비서를 통째로 한 값) — 옮긴 뒤에는 안 쓴다
const LOG_KEY = 'roulette_log'; // 예전 형식 (후원 기록 통째로)
// 새 형식: 바뀐 것만 보낸다 (예전엔 후원이 올 때마다 명단과 기록 3000줄을 통째로 올렸다)
const SET_KEY = 'rouletteSet'; // 설정 (바뀌었을 때만)
const ENTRIES_HASH = 'rouletteEntries'; // 명단: 아이디 → { ..., o: 처음 후원한 순서 } (바뀐 사람만)
const SEC_LIST = 'rouletteSecLines'; // 전자비서 (새 줄만)
const LOG_LIST = 'rouletteLogLines'; // 후원 기록 (새 줄만)
const MAX_LOG_ROWS = 3000;
const SAVE_DELAY_MS = 1500;

// svc 121(미션 별풍선)의 type 값 — 2026-09-19 실제 방송 로그로 확인됨.
const MISSION_CHALLENGE = 'CHALLENGE_GIFT'; // 도전미션
const MISSION_BATTLE = 'GIFT'; // 대결미션

function defaultEnabled() {
  const m = {};
  CATEGORIES.forEach((c) => { m[c] = true; });
  return m;
}

let state = {
  active: false,
  streamer: 'lshooooo',
  unit: 1,
  bonus: true,
  enabled: defaultEnabled(),
  entries: [], // [{ key, id, name, counts: { 카테고리: 개수 } }]
  secretary: { on: true, windowSec: 30, items: [] }, // 전자비서 수집. items: [{ ts, id, name, category, count, message }]
};
const SEC_MAX_ITEMS = 500;
// 후원은 들어왔는데 아직 채팅을 안 친 사람: 아이디 → { at, name, category, count }
const secPending = new Map();
let log = []; // [[시간, 종류, 아이디, 닉네임, 개수, 미션제목, 미션원본유형]]
let chat = null;
let chatStatus = { state: 'idle', message: '대기 중', title: '' };
let saveTimer = null;
let loading = null;
// 저장소에 이미 있는 것 · 아직 안 보낸 것
let savedSet = ''; // 마지막으로 저장한 설정 (JSON 글자)
const savedEntries = new Map(); // 아이디 → 마지막으로 저장한 값 (JSON 글자)
let secNew = [], secRewrite = false; // 전자비서 새 줄 / 비워서 통째로 바꿔야 함
let logNew = [];
let saving = Promise.resolve();

// ---- 계산 (aggregator.go 와 동일) ----

function totalOf(entry, enabled) {
  let sum = 0;
  for (const [cat, v] of Object.entries(entry.counts)) if (enabled[cat]) sum += v;
  return sum;
}

// 기준 개수(unit)로 나눈 몫이 기본 배수. bonus 면 기본 배수 10마다 +1 (ManPinball 방식).
// 예: 기준 10개, 250개 → 25 + 2 = 27. 기준에 못 미치면 0(명단 제외).
function multiplierOf(count, unit, bonus) {
  unit = Math.max(1, unit | 0);
  let base = Math.floor(count / unit);
  if (base < 1) return 0;
  if (bonus) base += Math.floor(base / 10);
  return base;
}

// lazygyu/roulette 가 구분자로 쓰는 쉼표/줄바꿈이 이름에 섞이지 않게 한다.
function sanitize(s) {
  return String(s || '').replace(/[,\r\n]/g, ' ').trim();
}

function formatName(e) {
  if (!e.id || e.id === e.name) return sanitize(e.name);
  return sanitize(e.name) + '(' + sanitize(e.id) + ')';
}

function rouletteText() {
  return state.entries
    .map((e) => ({ e, m: multiplierOf(totalOf(e, state.enabled), state.unit, state.bonus) }))
    .filter((x) => x.m >= 1)
    .map((x) => formatName(x.e) + '*' + x.m)
    .join(',');
}

// 지금 설정(기준 개수 · 보너스 · 체크박스)으로 합계와 배수를 붙인다
function viewOf(entries) {
  return entries.map((e, order) => {
    const total = totalOf(e, state.enabled);
    return { id: e.id, name: e.name, counts: e.counts, total, multiplier: multiplierOf(total, state.unit, state.bonus), lastAt: e.lastAt || 0, order };
  });
}

function snapshot() {
  return {
    active: state.active,
    streamer: state.streamer,
    unit: state.unit,
    bonus: state.bonus,
    enabled: state.enabled,
    categories: CATEGORIES,
    status: state.active ? chatStatus : { state: 'idle', message: '수집 중지됨', title: '' },
    // order: 처음 후원한 순서. lastAt 이 없는 예전 기록은 최신순 정렬에서 이 순서로 대신한다.
    entries: viewOf(state.entries),
    rouletteText: rouletteText(),
    logCount: log.length,
    secretary: secretaryView(),
  };
}

// ---- 전자비서 수집 ----
function secLine(it) {
  return String(it.name || it.id).replace(/[\r\n]/g, ' ') + '(' + it.category + ' ' + it.count + ') : ' + String(it.message).replace(/[\r\n]+/g, ' ');
}
function secretaryView() {
  const sec = state.secretary;
  const unit = Math.max(1, state.unit | 0);
  const shown = sec.items.filter((it) => state.enabled[it.category] !== false && it.count >= unit);
  return {
    on: sec.on, windowSec: sec.windowSec, unit,
    total: sec.items.length, hidden: sec.items.length - shown.length,
    items: shown.slice().reverse(), // 최신이 위
    text: shown.map((it, i) => (i + 1) + '. ' + secLine(it)).join('\n'), // 복사용: 들어온 순서대로 "1. 닉네임(별풍선 200) : 채팅"
    waiting: secPending.size,
  };
}
function secOnDonation(category, id, name, count) {
  const sec = state.secretary;
  if (!sec.on || !id) return;
  const now = Date.now();
  const p = secPending.get(id);
  // 시간 안에 같은 종류로 또 후원하면 개수를 합친다 (다른 종류면 새로 시작)
  if (p && p.category === category && now - p.at <= sec.windowSec * 1000) { p.count += count; p.at = now; p.name = name; }
  else secPending.set(id, { at: now, name, category, count });
}
function secOnChat(c) {
  const sec = state.secretary;
  if (!sec.on || !c.userId) return;
  const p = secPending.get(c.userId);
  if (!p) return;
  secPending.delete(c.userId);
  if (Date.now() - p.at > sec.windowSec * 1000) return;
  const message = String(c.message || '').trim().slice(0, 200);
  if (!message) return;
  const item = { ts: Date.now(), id: c.userId, name: c.nickname || p.name, category: p.category, count: p.count, message };
  sec.items.push(item); secNew.push(item);
  if (sec.items.length > SEC_MAX_ITEMS) sec.items = sec.items.slice(-SEC_MAX_ITEMS);
  console.log(`[roulette] [전자비서] ${secLine(sec.items[sec.items.length - 1])}`);
  scheduleSave();
}
// 오래된 대기는 정리
setInterval(() => {
  const cut = Date.now() - (state.secretary.windowSec || 30) * 1000;
  for (const [k, p] of secPending) if (p.at < cut) secPending.delete(k);
}, 30 * 1000).unref();

// ---- 저장 ----

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(saveNow, SAVE_DELAY_MS);
}

function saveNow() { // 저장이 겹치지 않게 한 줄로
  clearTimeout(saveTimer);
  saveTimer = null;
  saving = saving.then(saveChanged).catch((e) => {
    console.error('[roulette] 저장 실패 (30초 뒤 다시):', e.message);
    if (!saveTimer) saveTimer = setTimeout(saveNow, 30 * 1000);
  });
  return saving;
}
function settingsOf() {
  const { active, streamer, unit, bonus, enabled, secretary } = state;
  return { active, streamer, unit, bonus, enabled, secretary: { on: secretary.on, windowSec: secretary.windowSec } };
}
async function saveChanged() {
  const set = settingsOf(), sig = JSON.stringify(set);
  if (sig !== savedSet) { await setState(SET_KEY, set); savedSet = sig; }
  // 명단: 달라진 사람만 넣고, 리셋으로 없어진 사람만 지운다
  const put = {}, sigs = new Map(), keys = new Set();
  state.entries.forEach((e, o) => {
    keys.add(e.key);
    const s = JSON.stringify({ ...e, o });
    if (savedEntries.get(e.key) !== s) { put[e.key] = JSON.parse(s); sigs.set(e.key, s); }
  });
  const gone = [...savedEntries.keys()].filter((k) => !keys.has(k));
  await hashSet(ENTRIES_HASH, put);
  for (const [k, s] of sigs) savedEntries.set(k, s);
  await hashDel(ENTRIES_HASH, gone);
  for (const k of gone) savedEntries.delete(k);
  // 전자비서
  if (secRewrite) {
    const all = state.secretary.items.slice(-SEC_MAX_ITEMS);
    secRewrite = false; secNew = [];
    try { await listReplace(SEC_LIST, all); } catch (e) { secRewrite = true; throw e; }
  } else if (secNew.length) {
    const rows = secNew; secNew = [];
    try { await listAppend(SEC_LIST, rows, SEC_MAX_ITEMS); } catch (e) { secNew = rows.concat(secNew); throw e; }
  }
  // 후원 기록
  if (logNew.length) {
    const rows = logNew; logNew = [];
    try { await listAppend(LOG_LIST, rows, MAX_LOG_ROWS); } catch (e) { logNew = rows.concat(logNew); throw e; }
  }
}

function nowLabel() {
  // Render 서버 시간대는 UTC 라서 한국 시간으로 맞춘다.
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

function addLog(category, id, name, count, title, rawType) {
  const row = [nowLabel(), category, id || '', name || '', count, title || '', rawType || ''];
  log.push(row); logNew.push(row);
  if (log.length > MAX_LOG_ROWS) log = log.slice(-MAX_LOG_ROWS);
}

// ---- 후원 처리 ----

function addDonation(category, id, name, count, title, rawType) {
  id = String(id || '').replace(/\(\d+\)$/, ''); // "abc(2)" 다중 접속 표시 제거
  name = String(name || '').trim() || id;
  const key = id || name;
  if (!key) return;
  count = count > 0 ? count : 1;

  let e = state.entries.find((x) => x.key === key);
  if (!e) {
    e = { key, id, name, counts: {} };
    state.entries.push(e);
  }
  e.name = name; // 닉네임이 바뀌었을 수 있으니 최신 값으로
  if (id) e.id = id;
  e.counts[category] = (e.counts[category] || 0) + count;
  e.lastAt = Date.now(); // 최신순 정렬용

  addLog(category, id, name, count, title, rawType);
  secOnDonation(category, id || key, name, count);
  console.log(`[roulette] [${category}] ${name}(${id}) x${count}`);
  scheduleSave();
}

// parts 는 soop-chat.js 의 parsePacket 결과 (헤더 다음 \f 부터 나눈 필드).
// 필드 위치는 halfdogs/soopchat 의 parseBalloon / parseAdballoon 과 같다
// (그쪽은 헤더까지 포함해서 나누므로 인덱스가 1씩 크다).
// 후원이면 { category, id, name, count, title, type }, 아니면 null. 후원 장부(donations.js)도 같이 쓴다.
function parseDonation({ code, parts }) {
  const make = (category, id, name, count, title, type) => {
    id = String(id || '').replace(/\(\d+\)$/, ''); // "abc(2)" 다중 접속 표시 제거
    name = String(name || '').trim() || id;
    return id || name ? { category, id, name, count: count > 0 ? count : 1, title: title || '', type: type || '' } : null;
  };
  if (code === 18) {
    // 별풍선: bjId | userId | nick | count | ...
    const count = parseInt(parts[3], 10);
    return parts[1] && Number.isFinite(count) ? make('별풍선', parts[1], parts[2], count) : null;
  }
  if (code === 87) {
    // 애드벌룬: - | - | userId | nick | ... | count(9)
    const count = parseInt(parts[9], 10);
    return parts[2] && Number.isFinite(count) ? make('애드벌룬', parts[2], parts[3], count) : null;
  }
  if (code !== 121) return null;
  // 미션 별풍선: JSON. 후원이 아닌 알림(CHALLENGE_NOTICE 등)도 오므로 필드를 꼭 확인한다.
  let data;
  try { data = JSON.parse(parts[0]); } catch { return null; }
  if (!data || typeof data !== 'object') return null;
  const count = parseInt(data.gift_count, 10);
  if (!(count > 0)) return null;
  const id = typeof data.user_id === 'string' ? data.user_id : '';
  const nick = typeof data.user_nick === 'string' ? data.user_nick : '';
  if (!id && !nick) return null;
  const type = typeof data.type === 'string' ? data.type : '';
  // 확인되지 않은 새 type 은 일단 대결미션으로 잠정 분류 (로그에 원본 type 이 남는다)
  return make(type.toUpperCase() === MISSION_CHALLENGE ? '도전미션' : '대결미션', id || nick, nick || id, count, data.title, type);
}
function onPacket(pkt) {
  const d = parseDonation(pkt);
  if (!d) return;
  const t = d.type.toUpperCase();
  if (t && t !== MISSION_CHALLENGE && t !== MISSION_BATTLE) console.log(`[roulette] 처음 보는 미션 유형 type=${d.type} → 대결미션으로 분류`);
  addDonation(d.category, d.id, d.name, d.count, d.title, d.type);
}

// ---- 채팅 연결 ----

function startChat() {
  stopChat();
  chatStatus = { state: 'connecting', message: '연결 준비 중', title: '' };
  chat = new SoopChat(state.streamer).start();
  chat.on('status', (s) => {
    chatStatus = { state: s.state, message: s.message, title: s.title || chatStatus.title || '' };
    console.log(`[roulette] ${state.streamer}: ${s.state} - ${s.message}`);
  });
  chat.on('title', (title) => { chatStatus = { ...chatStatus, title }; });
  chat.on('packet', onPacket);
  chat.on('chat', secOnChat);
  keepAwake.acquire('roulette');
}

function stopChat() {
  keepAwake.release('roulette');
  if (chat) {
    chat.removeAllListeners();
    chat.stop();
    chat = null;
  }
}

function cleanSettings(body) {
  const unit = Math.max(1, parseInt(body.unit, 10) || 1);
  const bonus = body.bonus !== false;
  const enabled = {};
  CATEGORIES.forEach((c) => { enabled[c] = !body.enabled || body.enabled[c] !== false; });
  return { unit, bonus, enabled };
}

function useSaved(saved, rows) {
  state = { ...state, ...saved, enabled: { ...defaultEnabled(), ...(saved.enabled || {}) }, secretary: { ...state.secretary, ...(saved.secretary || {}) } };
  if (!Array.isArray(state.secretary.items)) state.secretary.items = [];
  log = rows;
}

function ensureLoaded() {
  if (!loading) {
    loading = (async () => {
      const set = await mustGetState(SET_KEY, null);
      if (set && typeof set === 'object') {
        const [ents, items, lines] = await Promise.all([hashAll(ENTRIES_HASH), listAll(SEC_LIST), listAll(LOG_LIST)]);
        const rows = Object.values(ents).filter((e) => e && e.key).sort((a, b) => (a.o || 0) - (b.o || 0));
        for (const e of rows) savedEntries.set(e.key, JSON.stringify(e));
        useSaved({ ...set, entries: rows.map(({ o, ...e }) => e), secretary: { ...(set.secretary || {}), items } }, lines);
        savedSet = JSON.stringify(set);
        return;
      }
      // 예전 형식을 읽어 새 형식으로 한 번 옮긴다. 옛 값은 되돌릴 일이 있을까 봐 지우지 않고 둔다.
      const saved = await mustGetState(STATE_KEY, null), savedLog = await mustGetState(LOG_KEY, null);
      if (!saved && !savedLog) return; // 처음 쓰는 저장소
      const old = saved && typeof saved === 'object' ? saved : {};
      const entries = Array.isArray(old.entries) ? old.entries : [], rows = Array.isArray(savedLog) ? savedLog.slice(-MAX_LOG_ROWS) : [];
      const items = old.secretary && Array.isArray(old.secretary.items) ? old.secretary.items.slice(-SEC_MAX_ITEMS) : [];
      await hashDel(ENTRIES_HASH, Object.keys(await hashAll(ENTRIES_HASH))); // 옮기다 끊겨서 다시 하는 경우도 있으니 비우고 넣는다
      await hashSet(ENTRIES_HASH, Object.fromEntries(entries.map((e, o) => [e.key, { ...e, o }])));
      await listReplace(SEC_LIST, items);
      await listReplace(LOG_LIST, []);
      await listAppend(LOG_LIST, rows, MAX_LOG_ROWS);
      useSaved({ ...old, entries }, rows);
      entries.forEach((e, o) => savedEntries.set(e.key, JSON.stringify({ ...e, o })));
      const now = settingsOf();
      await setState(SET_KEY, now); // 다 옮긴 뒤에만 적는다 (이게 있으면 옮긴 것)
      savedSet = JSON.stringify(now);
      console.log(`[roulette] 명단 ${entries.length}명 · 전자비서 ${items.length}개 · 기록 ${rows.length}줄을 새 저장 형식으로 옮김`);
    })();
    loading.catch(() => { loading = null; }); // 실패하면 다음 호출 때 다시 읽는다
  }
  return loading;
}

// 서버가 켜질 때 호출: 수집 중이던 상태였으면 다시 접속한다.
async function resume() {
  try { await ensureLoaded(); }
  catch (e) { // 저장소를 못 읽으면 1분마다 다시 (그 사이 화면에서 불러 먼저 읽혔어도 접속은 여기서 한다)
    console.error('[roulette] 복구 실패 (1분 뒤 다시):', e.message);
    setTimeout(resume, 60 * 1000);
    return;
  }
  if (chat) return; // 이미 접속함
  if (state.active) {
    console.log(`[roulette] 이전에 수집 중이던 ${state.streamer} 채팅에 다시 접속합니다.`);
    startChat();
  }
}

// 후원 장부에서 고른 시간의 후원으로 명단을 바꾼다 (전자비서 목록 · 수집 상태는 그대로)
async function setEntries(entries) {
  await ensureLoaded();
  state.entries = entries;
  addLog('장부로 명단 만들기', '', '', entries.length, '', '');
  await saveNow();
  return snapshot();
}

function sendCsv(res, name, rows) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(name));
  res.send('\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'); // BOM: 엑셀에서 한글이 안 깨지게
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function mount(app) {
  // 저장소를 못 읽었으면 빈 명단을 보여주거나 고치지 않게 여기서 막는다
  app.use('/api/roulette', (req, res, next) => ensureLoaded().then(() => next(), (e) => res.status(503).json({ error: '저장소를 읽지 못했어요: ' + e.message })));
  app.get('/api/roulette', async (req, res) => {
    await ensureLoaded();
    res.json(snapshot());
  });

  app.post('/api/roulette/start', async (req, res) => {
    await ensureLoaded();
    const body = req.body || {};
    const streamer = String(body.streamer || '').trim();
    if (!/^[A-Za-z0-9_]{2,40}$/.test(streamer)) {
      return res.status(400).json({ error: '스트리머(BJ) 아이디를 확인해주세요' });
    }
    Object.assign(state, cleanSettings(body), { streamer, active: true });
    startChat();
    await saveNow();
    res.json(snapshot());
  });

  app.post('/api/roulette/stop', async (req, res) => {
    await ensureLoaded();
    state.active = false;
    stopChat();
    chatStatus = { state: 'idle', message: '수집 중지됨', title: '' };
    await saveNow();
    res.json(snapshot());
  });

  // 기준 개수 / 보너스 / 체크박스는 언제든 바꿀 수 있고 바로 다시 계산된다.
  app.post('/api/roulette/filter', async (req, res) => {
    await ensureLoaded();
    Object.assign(state, cleanSettings(req.body || {}));
    scheduleSave();
    res.json(snapshot());
  });

  // 다음 라운드용으로 집계만 지운다 (채팅 연결은 유지).
  app.post('/api/roulette/reset', async (req, res) => {
    await ensureLoaded();
    state.entries = [];
    state.secretary.items = [];
    secRewrite = true;
    secPending.clear();
    addLog('리셋', '', '', 0, '', '');
    await saveNow();
    res.json(snapshot());
  });

  // 전자비서 수집 켜기/끄기, 채팅 기다리는 시간(초)
  app.post('/api/roulette/secretary', async (req, res) => {
    await ensureLoaded();
    const b = req.body || {};
    if (b.on !== undefined) state.secretary.on = Boolean(b.on);
    if (b.windowSec !== undefined) state.secretary.windowSec = Math.min(300, Math.max(5, parseInt(b.windowSec, 10) || 30));
    if (!state.secretary.on) secPending.clear();
    scheduleSave();
    res.json(snapshot());
  });
  // 전자비서 목록만 비우기 (후원 명단은 그대로)
  app.post('/api/roulette/secretary/clear', async (req, res) => {
    await ensureLoaded();
    state.secretary.items = [];
    secRewrite = true;
    secPending.clear();
    await saveNow();
    res.json(snapshot());
  });

  app.get('/api/roulette/log.csv', async (req, res) => {
    await ensureLoaded();
    sendCsv(res, '후원기록.csv', [['시간', '종류', '아이디', '닉네임', '개수', '미션제목', '미션원본유형'], ...log]);
  });
}

module.exports = { CATEGORIES, parseDonation, viewOf, setEntries, sendCsv, saveNow, mount, resume, multiplierOf, onPacket, _state: () => state, _secOnChat: secOnChat, _saveNow: saveNow, _ready: ensureLoaded };
