// lol-board.js — 🏆 롤 점수판: 스트리머 이름을 넣으면 롤 솔랭 점수와 순위를 방송 화면(OBS 브라우저 소스)에 띄운다
//
//   설정 화면  /lol-board.html            (로그인한 매니저, 명단과 모양은 모두 같이 씀)
//   송출 화면  /lol-overlay.html?k=열쇠   (OBS 는 로그인을 못 하니 이 열쇠로만 열린다. 이름·점수만 준다)
//
// 점수는 딥롤의 스트리머 · 프로 정보에서 받는다 (한 사람에 한 번만 물으면 계정 · 마지막 플레이 시각 · 티어가 다 온다).
// 계정이 여러 개면 점수가 가장 높은 한국 서버 계정을 쓰고, 설정 화면에서 고른 계정이 있으면 그것을 쓴다. RIOT_API_KEY 가 있으면 그 계정의 점수만 라이엇에서 한 번 더 받아 더 빨리 맞춘다.
// 송출 화면이나 설정 화면이 열려 있을 때만 1분에 한 번 받는다. 점수는 메모리에만 두고, 명단 · 모양 · 열쇠만 저장한다.

const crypto = require('crypto');
const { getState, setState } = require('./store');
const auth = require('./auth');
const { fromRiot } = require('./lol-tier');

const KEY = 'lolBoard'; // { names: [{ q: 딥롤에서 찾는 이름, st: 'streamer'|'pro'|'riot', label: 방송에 보일 이름, pid: 고른 계정(없으면 가장 높은 계정) }], opt, key }
const API = 'https://b2c-api-cdn.deeplol.gg/summoner/';
const MAX = 20;
const EVERY_MS = 55 * 1000; // 1분에 한 번 (화면이 20초마다 물으니 55초로 두어야 세 번째 물음에 맞는다)
const BTN_GAP_MS = 20 * 1000;
const OPT = { shape: 'list', bg: 65, size: 100, top: 0 }; // top: 방송에 몇 등까지 보일지 (0 = 모두)
const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const DIV = { I: 1, II: 2, III: 3, IV: 4 };

let S = null;
let loading = null;
const data = new Map(); // id → { acc, tier, div, lp, playedAt, accounts: [계정들], src, at } 또는 { err }
const riot = new Map(); // 롤 아이디 → { name, tag, riotPuuid }
let riotErrAt = 0;
let nextAt = 0;
let lastAt = 0;
let pending = null;

// st 가 'riot' 인 사람: 딥롤에 스트리머로 등록돼 있지 않아 롤 닉네임으로 직접 넣은 것. q 는 '닉네임#태그', pid 는 딥롤 계정 번호 (닉네임을 바꿔도 그대로)
const idOf = (n) => n.st + ':' + n.q;
const line = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
const newKey = () => crypto.randomBytes(12).toString('base64url');
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

function load() {
  if (!loading) {
    loading = (async () => {
      const v = (await getState(KEY, null)) || {};
      S = { names: Array.isArray(v.names) ? v.names : [], opt: { ...OPT, ...v.opt }, key: v.key || newKey() };
      if (!v.key) await setState(KEY, S); // 열쇠는 서버가 다시 켜져도 그대로여야 OBS 주소가 안 바뀐다
    })().catch((e) => { loading = null; throw e; });
  }
  return loading;
}
let queue = Promise.resolve(); // 바꾸는 요청은 한 줄로 세운다
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}
// 저장이 된 다음에만 메모리 값을 바꾼다
async function save(change) {
  const next = { ...S, ...change };
  await setState(KEY, next);
  S = next;
}

// ---- 딥롤 ----
async function ask(path, params) {
  const res = await fetch(API + path + '?' + new URLSearchParams(params), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw Object.assign(new Error('딥롤 응답 ' + res.status), { code: res.status });
  return res.json();
}
const info = (q, st) => ask('strm_pro_info', { name: q, status: st });

// 딥롤이 준 계정들: 한국 서버 것만 (없으면 다른 서버). 점수가 높은 순, 같으면 최근에 플레이한 순
function sorted(list) {
  const all = Array.isArray(list) ? list : [];
  const kr = all.filter((a) => a.platform_id === 'KR');
  return (kr.length ? kr : all).slice().sort((a, b) => points(parseTier(b)) - points(parseTier(a)) || (Number(b.last_game_date) || 0) - (Number(a.last_game_date) || 0));
}
// 보여 줄 계정: 고른 계정(pid), 없거나 딥롤에서 사라졌으면 가장 높은 계정
const pick = (list, pid) => { const l = sorted(list); return l.find((a) => pid && a.puu_id === pid) || l[0] || null; };
const accName = (a) => a.riot_id + '#' + String(a.riot_tag || '').toUpperCase();
const playedAt = (a) => (Number(a.last_game_date) || 0) * 1000;
function parseTier(a) {
  const [t, d] = String(a.tier || '').toUpperCase().split(' ');
  if (!TIERS.includes(t)) return { tier: '', div: 0, lp: 0 }; // 배치 전
  return { tier: t, div: TIERS.indexOf(t) >= 7 ? 0 : DIV[d] || 0, lp: Number(a.lp) || 0 };
}
async function read(j, pid) {
  const a = pick(j.account_list, pid);
  if (!a) return { err: '딥롤에 등록된 롤 계정이 없어요', at: Date.now() };
  const d = {
    acc: accName(a), ...parseTier(a), playedAt: playedAt(a), src: '딥롤', at: Date.now(),
    accounts: sorted(j.account_list).map((x) => ({ pid: x.puu_id, acc: accName(x), ...parseTier(x), playedAt: playedAt(x) })),
  };
  return a.platform_id === 'KR' ? withRiot(d, a.riot_id, a.riot_tag) : d;
}
// RIOT_API_KEY 가 있으면 점수만 라이엇 것으로 바꾼다
async function withRiot(d, name, tag) {
  if (!process.env.RIOT_API_KEY) return d;
  if (!riot.has(d.acc)) riot.set(d.acc, { name, tag, riotPuuid: '' });
  try {
    const r = await fromRiot(riot.get(d.acc));
    Object.assign(d, { tier: r.tier, div: TIERS.indexOf(r.tier) >= 7 ? 0 : r.div || 0, lp: r.lp || 0, w: r.w || 0, l: r.l || 0, src: '라이엇' });
  } catch (e) { // 딥롤 점수를 그대로 쓴다
    if (Date.now() - riotErrAt > 3600 * 1000) { riotErrAt = Date.now(); console.error('[lol-board] 라이엇 점수 실패(딥롤 점수로 보여 줌):', e.message); }
  }
  return d;
}
// 명단의 한 사람 점수
async function readOne(n) {
  if (n.st === 'riot') return readAccount(n);
  const j = await info(n.q, n.st);
  if (!j.name) throw new Error('딥롤에서 이름이 안 나옴');
  return read(j, n.pid);
}

// ---- 롤 닉네임으로 직접 넣기 (딥롤에 스트리머로 등록돼 있지 않은 사람) ----
function splitRiot(s) {
  const t = line(s, 60).replace(/＃/g, '#'), i = t.lastIndexOf('#');
  return i < 0 ? [t, ''] : [t.slice(0, i).trim(), t.slice(i + 1).trim()];
}
async function readAccount(n) {
  const r = await ask('summoner-realtime', { platform_id: 'KR', summoner_id: '', puu_id: n.pid });
  if (!r || !r.season_tier_info_dict) throw new Error('딥롤에 티어 칸이 없음');
  const s = r.season_tier_info_dict.ranked_solo_5x5 || {};
  const t = String(s.tier || '').toUpperCase(), ok = TIERS.includes(t);
  const d = { acc: n.q, tier: ok ? t : '', div: ok && TIERS.indexOf(t) < 7 ? Number(s.division) || 0 : 0, lp: ok ? Number(s.league_points) || 0 : 0, w: Number(s.wins) || 0, l: Number(s.losses) || 0, manual: true, src: '딥롤', at: Date.now() };
  return withRiot(d, ...splitRiot(n.q));
}
// 닉네임#태그 → 딥롤 계정 번호 (없으면 '')
async function accountId(name, tag) {
  try {
    const j = await ask('summoner', { riot_id_name: encodeURIComponent(name), riot_id_tag_line: tag, platform_id: 'KR' }); // 딥롤 화면처럼 이름은 두 번 인코딩
    return (j.summoner_basic_info_dict || {}).puu_id || '';
  } catch (e) { if (e.code === 404) return ''; throw e; }
}
// 태그 없이 닉네임만 넣었을 때: 같은 닉네임 계정들
async function sameNames(name) {
  const j = await ask('list', { platform_id: 'KR', riot_id_name: name });
  return (j.lists || []).filter((x) => norm(x.riot_id_name) === norm(name) && x.riot_id_tag_line)
    .map((x) => ({ riot: x.riot_id_name + '#' + x.riot_id_tag_line, ...parseTier(x), who: x.name || '' }));
}
// 이름 하나 찾기 → { entry, d } 또는 { cands: [{ q, st, name }] }
// 프로는 화면 이름과 찾는 이름(url_name)이 다를 수 있다 (서도일 → Doil, Cpt Jack → Cpt_Jack). 점수는 찾는 이름으로만 열리니 q 에는 그것을 둔다.
async function find(text) {
  for (const t of new Set([text, text.replace(/\s+/g, '')])) { // '괴물 쥐' 처럼 띄어 써도 찾게
    for (const st of ['streamer', 'pro']) {
      const j = await info(t, st);
      if (j.name) return { entry: { q: st === 'pro' ? t : j.name, st, label: j.name }, d: await read(j) };
    }
  }
  if (norm(text).length < 2) return { cands: [] };
  const r = await ask('pro-search-auto-complete', { search_string: text, riot_id_tag_line: '' });
  const cands = ['streamer', 'pro'].flatMap((st) => (r[st] || []).map((x) => ({ q: st === 'pro' && x.url_name && x.url_name !== '-' ? x.url_name : x.player_name, st, name: x.player_name }))).filter((c) => c.q && c.name);
  const same = cands.find((c) => norm(c.name) === norm(text)); // 띄어쓰기 · 대소문자만 다르면 바로 넣는다
  if (same) return byId(same, same.name);
  // 한글 이름으로 프로 한 명만 나오면 그 사람 (클리드 → Clid). 방송에는 친 이름을 그대로 보여 준다
  if (cands.length === 1 && cands[0].st === 'pro' && /[가-힣]/.test(text) && !/[가-힣]/.test(cands[0].name)) return byId(cands[0], line(text, 20));
  return { cands: cands.slice(0, 6) };
}
async function byId(c, label) {
  const j = await info(c.q, c.st);
  if (!j.name) return { cands: [] };
  return { entry: { q: c.q, st: c.st, label: label || j.name }, d: await read(j) };
}

// ---- 이름 넣기 (점수 순위 · 솔랭 내기 lol-bet.js 가 같이 쓴다) ----
// b: { text: '클리드, 이상호' } 또는 비슷한 이름에서 고른 것 { q, st, label }. have: 이미 있는 사람들 [{ st, q, acc }]
async function searchNames(b, have, max) {
  const picked = b.q ? { q: line(b.q, 40), st: b.st === 'pro' ? 'pro' : 'streamer' } : null;
  const texts = picked ? [picked.q] : [...new Set(String(b.text || '').split(/[,，\n\r/]+/).map((x) => line(x, 40)).filter(Boolean))];
  if (!texts.length) throw bad('스트리머 이름을 넣어 주세요');
  if (have.length + texts.length > max) throw bad(`한 번에 ${max}명까지 띄울 수 있어요 (지금 ${have.length}명)`);
  const all = have.slice(), found = [], dup = [], missing = [], failed = [];
  for (const t of texts) {
    try {
      const r = picked ? await byId(picked, line(b.label, 20)) : await find(t);
      if (!r.entry) { missing.push({ text: t, cands: r.cands }); continue; }
      // 같은 사람을 다른 이름으로 넣은 것도 거른다 (서도일 · Doil)
      if (all.some((n) => (n.st === r.entry.st && norm(n.q) === norm(r.entry.q)) || (r.d.acc && n.acc === r.d.acc))) { dup.push(r.entry.label); continue; }
      all.push({ st: r.entry.st, q: r.entry.q, acc: r.d.acc }); found.push(r);
    } catch (e) { failed.push(t); console.error('[lol-board] 이름 찾기 실패:', e.message); }
  }
  return { found, dup, missing, failed };
}
// 롤 닉네임으로 직접: b = { label, riot }. 같은 닉네임이 여러 개면 { accounts }, 찾으면 { entry, d }
async function searchAccount(b, have) {
  const label = line(b.label, 20);
  let [name, tag] = splitRiot(b.riot);
  if (!label) throw bad('스트리머 이름을 넣어 주세요');
  if (!name) throw bad('롤 닉네임을 넣어 주세요');
  let pid = '', d;
  try {
    if (!tag) {
      const list = await sameNames(name);
      if (list.length > 1) return { accounts: list.slice(0, 12) };
      if (list.length) [name, tag] = splitRiot(list[0].riot);
    }
    if (tag) pid = await accountId(name, tag);
    if (!pid) throw bad(tag ? `${name}#${tag} 계정을 찾지 못했어요. 닉네임과 태그를 확인해 주세요` : `${name} 계정을 찾지 못했어요. 닉네임#태그까지 넣어 주세요`, 404);
    d = await readAccount({ q: name + '#' + tag.toUpperCase(), pid });
  } catch (e) {
    if (e.status) throw e;
    console.error('[lol-board] 계정 찾기 실패:', e.message);
    throw bad('딥롤이 대답하지 않아요. 잠시 뒤 다시 눌러 주세요', 502);
  }
  const dup = have.find((n) => norm(n.acc) === norm(d.acc));
  if (dup) throw bad(`이미 명단에 있는 계정이에요 (${dup.label})`, 409);
  return { entry: { q: d.acc, st: 'riot', label, pid }, d };
}

// ---- 점수 새로 받기 (두 명씩) ----
function refresh() {
  if (pending) return pending;
  lastAt = Date.now();
  nextAt = lastAt + EVERY_MS;
  pending = (async () => {
    const todo = S.names.slice();
    let fail = 0, msg = '';
    await Promise.all([0, 1].map(async () => {
      while (todo.length) {
        const n = todo.shift();
        try {
          data.set(idOf(n), await readOne(n));
        } catch (e) {
          fail++; msg = e.message;
          if (!data.has(idOf(n))) data.set(idOf(n), { err: '점수를 받지 못했어요. 곧 다시 받아요', at: Date.now() }); // 받은 적이 있으면 마지막 점수를 그대로 둔다
        }
      }
    }));
    if (fail) console.error(`[lol-board] ${fail}명 점수 받기 실패: ${msg}`);
  })().finally(() => { pending = null; });
  return pending;
}
// 화면이 부를 때마다: 오래됐으면 뒤에서 새로 받는다
function touch() {
  if (S.names.length && Date.now() >= nextAt) refresh().catch(() => {});
}

// ---- 순위 ----
// 마스터부터는 단계 없이 점수로만 겨루니 마스터 · 그랜드마스터 · 챌린저는 점수 순
function points(d) {
  const i = TIERS.indexOf(d.tier);
  return i < 0 ? -1 : i >= 7 ? 2800 + d.lp : i * 400 + (4 - (d.div || 4)) * 100 + d.lp;
}
function rows() {
  const list = S.names.map((n, i) => ({ n, i, d: data.get(idOf(n)) || null }));
  list.forEach((x) => { x.p = x.d && !x.d.err ? points(x.d) : -2; });
  list.sort((a, b) => b.p - a.p || a.i - b.i);
  list.forEach((x, i) => { x.rank = x.p < 0 ? 0 : i && list[i - 1].p === x.p ? list[i - 1].rank : i + 1; }); // 같은 점수는 같은 순위
  return list;
}
// 송출 화면에는 이름 · 점수 · 순위만 (롤 아이디는 주지 않는다)
function overlayView() {
  const v = {
    ready: S.names.every((n) => data.has(idOf(n))),
    opt: S.opt,
    // 같은 점수로 마지막 등수가 여러 명이면 모두 보인다. 배치 전(순위 없음)은 등수를 정하면 빠진다
    rows: rows().filter((x) => x.p > -2 && (!S.opt.top || (x.rank && x.rank <= S.opt.top))).map(({ n, d, rank }) => ({ id: crypto.createHash('md5').update(idOf(n)).digest('hex').slice(0, 10), name: n.label, rank, tier: d.tier, div: d.div, lp: d.lp })),
  };
  return stamp(v);
}
// 송출 화면이 바뀐 것만 받게 내용 번호(v)와, 배포되면 새로 열게 버전(app)을 붙인다
function stamp(v) {
  v.v = crypto.createHash('md5').update(JSON.stringify(v)).digest('hex').slice(0, 10);
  v.app = process.env.RENDER_GIT_COMMIT || '';
  return v;
}
// 송출 화면 요청인지 확인: 로그인했거나 주소의 열쇠가 맞아야 한다
async function checkKey(req) {
  await load();
  if (auth.enabled() && !auth.who(req) && String(req.query.k || '') !== S.key) throw bad('주소가 바뀌었어요', 403);
}
function adminView(extra) {
  return {
    now: Date.now(), busy: Boolean(pending), max: MAX, opt: S.opt, key: S.key,
    rows: rows().map(({ n, d, rank }) => ({ id: idOf(n), label: n.label, q: n.q, pro: n.st === 'pro', pid: n.st === 'riot' ? '' : n.pid || '', rank, d })),
    ...extra,
  };
}

function mount(app) {
  const run = (fn) => async (req, res) => {
    try { await load(); res.set('Cache-Control', 'no-store').json(await fn(req, req.body || {})); }
    catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  };
  const change = (fn) => run((req, b) => serial(() => fn(req, b)));

  // 송출 화면용: 로그인 대신 열쇠 (auth.js 의 OPEN_PATHS). 안 바뀌었으면 { same: true }
  app.get('/api/lol-board/view', run(async (req) => {
    await checkKey(req);
    touch();
    const v = overlayView();
    return req.query.v === v.v ? { same: true, app: v.app } : v;
  }));

  app.get('/api/lol-board', run(async () => { touch(); return adminView(); }));

  // 이름 넣기: { text: '클리드, 이상호' } 또는 비슷한 이름에서 고른 것 { q, st, label }
  app.post('/api/lol-board/names', change(async (req, b) => {
    const r = await searchNames(b, S.names.map((n) => ({ st: n.st, q: n.q, acc: (data.get(idOf(n)) || {}).acc })), MAX);
    const { dup, missing, failed } = r, added = r.found.map((x) => x.entry.label);
    if (added.length) {
      await save({ names: S.names.concat(r.found.map((x) => x.entry)) });
      for (const x of r.found) data.set(idOf(x.entry), x.d);
    }
    return adminView({ added, dup, missing, failed });
  }));
  // 직접 넣기: { label: 스트리머 이름, riot: '닉네임#태그' }. 태그가 없고 같은 닉네임이 여러 명이면 { accounts } 로 고르게 한다
  app.post('/api/lol-board/account', change(async (req, b) => {
    if (S.names.length >= MAX) throw bad(`${MAX}명까지 띄울 수 있어요`);
    const r = await searchAccount(b, S.names.map((n) => ({ label: n.label, acc: (data.get(idOf(n)) || {}).acc })));
    if (r.accounts) return adminView({ accounts: r.accounts });
    const { entry, d } = r;
    await save({ names: S.names.concat(entry) });
    data.set(idOf(entry), d);
    return adminView({ added: [entry.label] });
  }));
  app.post('/api/lol-board/label', change(async (req, b) => {
    const label = line(b.label, 20);
    if (!label) throw bad('방송에 보일 이름을 넣어 주세요');
    if (!S.names.some((n) => idOf(n) === b.id)) throw bad('명단에 없는 이름이에요', 404);
    await save({ names: S.names.map((n) => (idOf(n) === b.id ? { ...n, label } : n)) });
    return adminView();
  }));
  // 계정 고르기: { id, pid }. pid 가 비면 다시 '가장 높은 계정'
  app.post('/api/lol-board/pick', change(async (req, b) => {
    const n = S.names.find((x) => idOf(x) === b.id);
    if (!n || n.st === 'riot') throw bad('명단에 없는 이름이에요', 404);
    const entry = { q: n.q, st: n.st, label: n.label }, pid = line(b.pid, 100);
    if (pid) entry.pid = pid;
    let d;
    try { d = await readOne(entry); } catch (e) { throw bad('딥롤이 대답하지 않아요. 잠시 뒤 다시 골라 주세요', 502); }
    if (pid && !(d.accounts || []).some((a) => a.pid === pid)) throw bad('이 스트리머의 계정이 아니에요');
    await save({ names: S.names.map((x) => (idOf(x) === b.id ? entry : x)) });
    data.set(b.id, d);
    return adminView();
  }));
  app.delete('/api/lol-board/names', change(async (req) => {
    const id = String(req.query.id || '');
    await save({ names: S.names.filter((n) => idOf(n) !== id) });
    data.delete(id);
    return adminView();
  }));
  app.post('/api/lol-board/opt', change(async (req, b) => {
    const num = (v, lo, hi, def) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : def);
    await save({ opt: {
      shape: b.shape === undefined ? S.opt.shape : b.shape === 'bar' ? 'bar' : 'list',
      bg: num(b.bg, 0, 100, S.opt.bg), size: num(b.size, 60, 250, S.opt.size), top: num(b.top, 0, MAX, S.opt.top),
    } });
    return adminView();
  }));
  app.post('/api/lol-board/key', change(async () => { await save({ key: newKey() }); return adminView(); }));
  app.post('/api/lol-board/refresh', run(async () => {
    const wait = lastAt + BTN_GAP_MS - Date.now();
    if (!pending && wait > 0) throw bad(`방금 새로 받았어요. ${Math.ceil(wait / 1000)}초 뒤에 다시 눌러 주세요.`, 429);
    await refresh();
    return adminView();
  }));
}

module.exports = { mount, searchNames, searchAccount, readAccount, points, stamp, checkKey, key: async () => { await load(); return S.key; }, _points: points, _pick: pick };
