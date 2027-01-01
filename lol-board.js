// lol-board.js — 🏆 롤 점수판: 스트리머 이름을 넣으면 롤 솔랭 점수와 순위를 방송 화면(OBS 브라우저 소스)에 띄운다
//
//   설정 화면  /lol-board.html            (로그인한 매니저, 명단과 모양은 모두 같이 씀)
//   송출 화면  /lol-overlay.html?k=열쇠   (OBS 는 로그인을 못 하니 이 열쇠로만 열린다. 이름·점수만 준다)
//
// 점수는 딥롤의 스트리머 · 프로 정보에서 받는다 (한 사람에 한 번만 물으면 계정 · 마지막 플레이 시각 · 티어가 다 온다).
// 계정이 여러 개면 가장 최근에 플레이한 한국 서버 계정을 쓴다. RIOT_API_KEY 가 있으면 그 계정의 점수만 라이엇에서 한 번 더 받아 더 빨리 맞춘다.
// 송출 화면이나 설정 화면이 열려 있을 때만 2분에 한 번 받는다. 점수는 메모리에만 두고, 명단 · 모양 · 열쇠만 저장한다.

const crypto = require('crypto');
const { getState, setState } = require('./store');
const auth = require('./auth');
const { fromRiot } = require('./lol-tier');

const KEY = 'lolBoard'; // { names: [{ q: 딥롤에서 찾는 이름, st: 'streamer'|'pro', label: 방송에 보일 이름 }], opt, key }
const API = 'https://b2c-api-cdn.deeplol.gg/summoner/';
const MAX = 20;
const EVERY_MS = 2 * 60 * 1000;
const BTN_GAP_MS = 20 * 1000;
const OPT = { title: '롤 점수 순위', shape: 'list', bg: 65, size: 100 };
const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const DIV = { I: 1, II: 2, III: 3, IV: 4 };

let S = null;
let loading = null;
const data = new Map(); // id → { acc, tier, div, lp, playedAt, accounts, src, at } 또는 { err }
const riot = new Map(); // 롤 아이디 → { name, tag, riotPuuid }
let riotErrAt = 0;
let nextAt = 0;
let lastAt = 0;
let pending = null;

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
  if (!res.ok) throw new Error('딥롤 응답 ' + res.status);
  return res.json();
}
const info = (q, st) => ask('strm_pro_info', { name: q, status: st });

// 딥롤이 준 계정들 → 가장 최근에 플레이한 계정 (한국 서버 먼저, 없으면 다른 서버)
function pick(list) {
  const all = Array.isArray(list) ? list : [];
  const kr = all.filter((a) => a.platform_id === 'KR');
  return (kr.length ? kr : all).slice().sort((a, b) => (Number(b.last_game_date) || 0) - (Number(a.last_game_date) || 0))[0] || null;
}
function parseTier(a) {
  const [t, d] = String(a.tier || '').toUpperCase().split(' ');
  if (!TIERS.includes(t)) return { tier: '', div: 0, lp: 0 }; // 배치 전
  return { tier: t, div: TIERS.indexOf(t) >= 7 ? 0 : DIV[d] || 0, lp: Number(a.lp) || 0 };
}
async function read(j) {
  const a = pick(j.account_list);
  if (!a) return { err: '딥롤에 등록된 롤 계정이 없어요', at: Date.now() };
  const acc = a.riot_id + '#' + String(a.riot_tag || '').toUpperCase();
  const d = { acc, ...parseTier(a), playedAt: (Number(a.last_game_date) || 0) * 1000, accounts: j.account_list.length, src: '딥롤', at: Date.now() };
  if (process.env.RIOT_API_KEY && a.platform_id === 'KR') {
    if (!riot.has(acc)) riot.set(acc, { name: a.riot_id, tag: a.riot_tag, riotPuuid: '' });
    try {
      const r = await fromRiot(riot.get(acc));
      Object.assign(d, { tier: r.tier, div: TIERS.indexOf(r.tier) >= 7 ? 0 : r.div || 0, lp: r.lp || 0, src: '라이엇' });
    } catch (e) { // 딥롤 점수를 그대로 쓴다
      if (Date.now() - riotErrAt > 3600 * 1000) { riotErrAt = Date.now(); console.error('[lol-board] 라이엇 점수 실패(딥롤 점수로 보여 줌):', e.message); }
    }
  }
  return d;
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
          const j = await info(n.q, n.st);
          if (!j.name) throw new Error('딥롤에서 이름이 안 나옴');
          data.set(idOf(n), await read(j));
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
    rows: rows().filter((x) => x.p > -2).map(({ n, d, rank }) => ({ id: idOf(n), name: n.label, rank, tier: d.tier, div: d.div, lp: d.lp })),
  };
  v.v = crypto.createHash('md5').update(JSON.stringify(v)).digest('hex').slice(0, 10);
  v.app = process.env.RENDER_GIT_COMMIT || '';
  return v;
}
function adminView(extra) {
  return {
    now: Date.now(), busy: Boolean(pending), max: MAX, opt: S.opt, key: S.key,
    rows: rows().map(({ n, d, rank }) => ({ id: idOf(n), label: n.label, q: n.q, pro: n.st === 'pro', rank, d })),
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
    if (auth.enabled() && !auth.who(req) && String(req.query.k || '') !== S.key) throw bad('주소가 바뀌었어요', 403);
    touch();
    const v = overlayView();
    return req.query.v === v.v ? { same: true, app: v.app } : v;
  }));

  app.get('/api/lol-board', run(async () => { touch(); return adminView(); }));

  // 이름 넣기: { text: '클리드, 이상호' } 또는 비슷한 이름에서 고른 것 { q, st, label }
  app.post('/api/lol-board/names', change(async (req, b) => {
    const picked = b.q ? { q: line(b.q, 40), st: b.st === 'pro' ? 'pro' : 'streamer' } : null;
    const texts = picked ? [picked.q] : [...new Set(String(b.text || '').split(/[,，\n\r/]+/).map((x) => line(x, 40)).filter(Boolean))];
    if (!texts.length) throw bad('스트리머 이름을 넣어 주세요');
    if (S.names.length + texts.length > MAX) throw bad(`한 번에 ${MAX}명까지 띄울 수 있어요 (지금 ${S.names.length}명)`);
    const names = S.names.slice(), got = new Map(), added = [], dup = [], missing = [], failed = [];
    for (const t of texts) {
      try {
        const r = picked ? await byId(picked, line(b.label, 20)) : await find(t);
        if (!r.entry) { missing.push({ text: t, cands: r.cands }); continue; }
        const id = idOf(r.entry);
        // 같은 사람을 다른 이름으로 넣은 것도 거른다 (서도일 · Doil)
        const sameOne = (n) => (n.st === r.entry.st && norm(n.q) === norm(r.entry.q)) || (r.d.acc && ((got.get(idOf(n)) || data.get(idOf(n)) || {}).acc === r.d.acc));
        if (names.some(sameOne)) { dup.push(r.entry.label); continue; }
        names.push(r.entry); got.set(id, r.d); added.push(r.entry.label);
      } catch (e) { failed.push(t); console.error('[lol-board] 이름 찾기 실패:', e.message); }
    }
    if (added.length) {
      await save({ names });
      for (const [id, d] of got) data.set(id, d);
    }
    return adminView({ added, dup, missing, failed });
  }));
  app.post('/api/lol-board/label', change(async (req, b) => {
    const label = line(b.label, 20);
    if (!label) throw bad('방송에 보일 이름을 넣어 주세요');
    if (!S.names.some((n) => idOf(n) === b.id)) throw bad('명단에 없는 이름이에요', 404);
    await save({ names: S.names.map((n) => (idOf(n) === b.id ? { ...n, label } : n)) });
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
      title: b.title === undefined ? S.opt.title : line(b.title, 30),
      shape: b.shape === undefined ? S.opt.shape : b.shape === 'bar' ? 'bar' : 'list',
      bg: num(b.bg, 0, 100, S.opt.bg), size: num(b.size, 60, 250, S.opt.size),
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

module.exports = { mount, _points: points, _pick: pick };
