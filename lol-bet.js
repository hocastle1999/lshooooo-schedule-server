// lol-bet.js — ⚔️ 솔랭 내기: 두 팀(예: 3 대 3)이 솔랭을 돌린 결과를 표로 방송 화면에 띄운다
//
//   설정 화면  /lol-board.html 의 '솔랭 내기' 탭
//   송출 화면  /lol-overlay.html?k=열쇠&t=bet   (열쇠는 롤 점수판과 같다)
//
// '시작'을 누르면 모두의 점수 · 승 · 패를 적어 두고, 그 뒤 늘어난 만큼을 더해 팀끼리 겨룬다.
// 내기 중에는 화면을 닫아도 서버가 1분에 한 번 새로 받는다. 딥롤이 늦거나 틀리면 손으로 고칠 수 있다(adj).

const crypto = require('crypto');
const { getState, setState } = require('./store');
const board = require('./lol-board');

const KEY = 'lolBet';
const MAX = 10; // 두 팀 합쳐서
const EVERY_MS = 60 * 1000;
const STOP_MS = 24 * 3600 * 1000; // 끝내기를 잊어도 하루가 지나면 멈춘다
const EMPTY = { teams: ['1팀', '2팀'], mode: 'lp', games: 0, goal: 10, status: 'ready', startedAt: 0, endedAt: 0, members: [], opt: { shape: 'side', bg: 65, size: 100, now: true, rec: true, gain: true, wins: true } };
// opt 의 now · rec · gain · wins: 방송에 현재 점수 · 승패 · 오른 점수 · 팀 총 승리 수를 보일지
const SHOW = ['now', 'rec', 'gain', 'wins'];

// mode: 'lp' 오른 점수 합계 · 'win' 이긴 판수 · 'race' 팀이 goal 승에 먼저 도달하면 승리(그 자리에서 끝)
// games: 한 사람이 할 판수 (0 = 제한 없음, 'race' 에서는 쓰지 않는다)
// members: { id, team: 0|1, label, q, st, pid, acc, accounts, now, base, adj: { w, l, lp }, done }
//   now · base: { tier, div, lp, w, l, src, at } — 지금 값과 시작할 때 값
let B = null;
let loading = null;
let timer = null;
let lastAt = 0;

const line = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const int = (v, lo, hi, def) => (v !== '' && v != null && Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : def);

function load() {
  if (!loading) {
    loading = getState(KEY, null).then((v) => { B = { ...EMPTY, ...v, opt: { ...EMPTY.opt, ...(v && v.opt) } }; })
      .catch((e) => { loading = null; throw e; });
  }
  return loading;
}
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}
async function save(change) {
  const next = { ...B, ...change };
  await setState(KEY, next);
  B = next;
}

// ---- 계산 ----
const count = (d) => d.w + d.l;
// 시작한 뒤 늘어난 승 · 패 · 점수 (손으로 고친 것 포함). 배치 전이 끼면 점수는 셀 수 없어 0
function raw(m) {
  if (!m.base || !m.now) return { w: 0, l: 0, lp: 0 };
  const a = board.points(m.base), b = board.points(m.now);
  return { w: Math.max(0, m.now.w - m.base.w), l: Math.max(0, m.now.l - m.base.l), lp: a < 0 || b < 0 ? 0 : b - a };
}
function result(m) {
  const r = raw(m), j = m.adj || { w: 0, l: 0, lp: 0 };
  return { w: Math.max(0, r.w + j.w), l: Math.max(0, r.l + j.l), lp: r.lp + j.lp };
}
// 새로 받은 값을 쓸지: 판수가 줄었거나(늦은 값), 판수는 같은데 받은 곳이 바뀌었으면 지금 값을 그대로 둔다
function accept(now, d) {
  if (count(d) < count(now)) return false;
  return count(d) > count(now) || d.src === now.src;
}
const slim = (d) => ({ tier: d.tier, div: d.div, lp: d.lp, w: d.w || 0, l: d.l || 0, src: d.src, at: d.at });
// 정한 판수를 다 채운 사람은 거기서 멈춘다 (그 뒤에 더 한 판은 세지 않는다)
const filled = (m, games) => { const r = result(m); return games > 0 && r.w + r.l >= games; };
// rule: { mode, games, goal }
function settle(list, rule) {
  const race = rule.mode === 'race';
  const members = list.map((m) => ({ ...m, done: !race && filled(m, rule.games) }));
  const over = race ? [0, 1].some((t) => total(t, members, 'race') >= rule.goal) : members.every((m) => m.done);
  return B.status === 'on' && over ? { members, status: 'done', endedAt: Date.now() } : { members };
}
const total = (t, list = B.members, mode = B.mode) => list.filter((m) => m.team === t).reduce((n, m) => { const r = result(m); return n + (mode === 'lp' ? r.lp : r.w); }, 0);

// ---- 점수 받기 ----
async function readAll(list) {
  const got = new Map(), todo = list.slice();
  let err = '';
  await Promise.all([0, 1, 2].map(async () => {
    while (todo.length) {
      const m = todo.shift();
      try { got.set(m.id, slim(await board.readAccount({ q: m.acc, pid: m.pid }))); } catch (e) { err = e.message; }
    }
  }));
  if (err) console.error(`[lol-bet] ${list.length - got.size}명 점수 받기 실패: ${err}`);
  return got;
}
async function poll() {
  const at = B.startedAt;
  lastAt = Date.now();
  const got = await readAll(B.members.filter((m) => !m.done));
  await serial(async () => {
    if (B.status !== 'on' || B.startedAt !== at) return; // 받는 사이에 끝났거나 새로 시작했으면 버린다
    let changed = false;
    const members = B.members.map((m) => {
      const d = got.get(m.id);
      if (!d || m.done || !accept(m.now, d)) return m;
      if (d.lp !== m.now.lp || d.tier !== m.now.tier || d.div !== m.now.div || count(d) !== count(m.now)) changed = true;
      return { ...m, now: d };
    });
    const old = Date.now() - at > STOP_MS;
    if (changed || old) await save({ ...settle(members, B), ...(old ? { status: 'done', endedAt: Date.now() } : {}) });
    else B = { ...B, members }; // 안 바뀌었으면 확인한 시각만 메모리에 (저장은 아끼기)
  });
}
function arm() {
  clearTimeout(timer);
  if (!B || B.status !== 'on') return;
  timer = setTimeout(() => { poll().catch((e) => console.error('[lol-bet]', e.message)).then(arm); }, EVERY_MS);
  timer.unref();
}

// ---- 화면 ----
function view() {
  const sum = [total(0), total(1)];
  return board.stamp({
    opt: B.opt, status: B.status, mode: B.mode, games: B.mode === 'race' ? 0 : B.games, goal: B.goal,
    teams: [0, 1].map((t) => ({
      name: B.teams[t], total: sum[t], wins: total(t, B.members, 'win'),
      end: B.status !== 'done' ? '' : sum[0] === sum[1] ? 'draw' : sum[t] > sum[1 - t] ? 'win' : 'lose',
      rows: B.members.filter((m) => m.team === t).map((m) => ({ name: m.label, tier: m.now.tier, div: m.now.div, lp: m.now.lp, done: Boolean(m.done), r: result(m) })),
    })),
  });
}
async function adminView(extra) {
  const v = view();
  return {
    now: Date.now(), key: await board.key(), max: MAX, lastAt, startedAt: B.startedAt, endedAt: B.endedAt,
    opt: B.opt, status: B.status, mode: B.mode, games: B.games, goal: B.goal,
    teams: v.teams.map(({ name, total: n, end }) => ({ name, total: n, end })),
    members: B.members.map(({ id, team, label, q, st, pid, acc, accounts, now, done, ...m }) => ({ id, team, label, q, st, pid, acc, accounts, now, done: Boolean(done), r: result({ now, ...m }) })),
    ...extra,
  };
}

function mount(app) {
  const run = (fn) => async (req, res) => {
    try { await load(); res.set('Cache-Control', 'no-store').json(await fn(req, req.body || {})); }
    catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  };
  const change = (fn) => run((req, b) => serial(() => fn(req, b)));
  const ready = () => { if (B.status !== 'ready') throw bad("내기 중에는 명단을 바꿀 수 없어요. '새 내기 준비'를 먼저 눌러 주세요", 409); };
  const one = (id) => { const m = B.members.find((x) => x.id === id); if (!m) throw bad('명단에 없는 사람이에요', 404); return m; };
  const put = (id, c) => B.members.map((m) => (m.id === id ? { ...m, ...c } : m));
  // 찾은 사람 → 내기 명단의 한 사람 (계정은 가장 높은 것으로 정해 두고, 시작 전에 바꿀 수 있다)
  async function member(team, { entry, d }) {
    const accounts = (d.accounts || []).map(({ pid, acc, tier, div, lp }) => ({ pid, acc, tier, div, lp }));
    const pid = entry.pid || (accounts[0] || {}).pid;
    if (!pid) throw bad(`${entry.label}: 딥롤에 등록된 롤 계정이 없어요`);
    const now = slim(entry.st === 'riot' ? d : await board.readAccount({ q: d.acc, pid }));
    return { id: crypto.randomBytes(5).toString('hex'), team, label: entry.label, q: entry.q, st: entry.st, pid, acc: d.acc, accounts, now, base: null, adj: { w: 0, l: 0, lp: 0 }, done: false };
  }
  const have = () => B.members.map(({ st, q, acc, label }) => ({ st, q, acc, label }));

  app.get('/api/lol-bet/view', run(async (req) => {
    await board.checkKey(req);
    const v = view();
    return req.query.v === v.v ? { same: true, app: v.app } : v;
  }));
  app.get('/api/lol-bet', run(() => adminView()));

  app.post('/api/lol-bet/names', change(async (req, b) => {
    ready();
    const team = b.team === 1 ? 1 : 0;
    const r = await board.searchNames(b, have(), MAX);
    const list = [], added = [], failed = r.failed.slice();
    for (const f of r.found) {
      try { list.push(await member(team, f)); added.push(f.entry.label); }
      catch (e) { failed.push(f.entry.label); console.error('[lol-bet] 넣기 실패:', e.message); }
    }
    if (list.length) await save({ members: B.members.concat(list) });
    return adminView({ added, dup: r.dup, missing: r.missing, failed });
  }));
  app.post('/api/lol-bet/account', change(async (req, b) => {
    ready();
    if (B.members.length >= MAX) throw bad(`두 팀 합쳐서 ${MAX}명까지 넣을 수 있어요`);
    const r = await board.searchAccount(b, have());
    if (r.accounts) return adminView({ accounts: r.accounts });
    await save({ members: B.members.concat(await member(b.team === 1 ? 1 : 0, r)) });
    return adminView({ added: [r.entry.label] });
  }));
  app.post('/api/lol-bet/pick', change(async (req, b) => {
    ready();
    const m = one(b.id), a = (m.accounts || []).find((x) => x.pid === b.pid);
    if (!a) throw bad('이 스트리머의 계정이 아니에요');
    let now;
    try { now = slim(await board.readAccount({ q: a.acc, pid: a.pid })); } catch (e) { throw bad('딥롤이 대답하지 않아요. 잠시 뒤 다시 골라 주세요', 502); }
    await save({ members: put(m.id, { pid: a.pid, acc: a.acc, now }) });
    return adminView();
  }));
  app.post('/api/lol-bet/label', change(async (req, b) => {
    const label = line(b.label, 20);
    if (!label) throw bad('방송에 보일 이름을 넣어 주세요');
    await save({ members: put(one(b.id).id, { label }) });
    return adminView();
  }));
  app.delete('/api/lol-bet/names', change(async (req) => {
    ready();
    const m = one(String(req.query.id || ''));
    await save({ members: B.members.filter((x) => x.id !== m.id) });
    return adminView();
  }));
  // 팀 이름 · 승부 기준 · 한 사람 판수 · 모양
  app.post('/api/lol-bet/opt', change(async (req, b) => {
    const games = int(b.games, 0, 999, B.games);
    const mode = ['lp', 'win', 'race'].includes(b.mode) ? b.mode : B.mode;
    let goal = int(b.goal, 1, 999, B.goal);
    // 내기 중에 목표를 바꾸다가 그 자리에서 끝나 버리지 않게
    if (mode === 'race' && B.status === 'on' && (mode !== B.mode || goal !== B.goal)) {
      const top = Math.max(total(0, B.members, 'race'), total(1, B.members, 'race'));
      if (goal <= top && mode === B.mode) throw bad(`이미 ${top}승을 한 팀이 있어요. ${top + 1}승부터 정할 수 있어요`);
      goal = Math.max(goal, top + 1);
    }
    await save({
      teams: [0, 1].map((t) => (Array.isArray(b.teams) && line(b.teams[t], 16)) || B.teams[t]),
      mode, games, goal,
      opt: { shape: b.shape === undefined ? B.opt.shape : b.shape === 'stack' ? 'stack' : 'side', bg: int(b.bg, 0, 100, B.opt.bg), size: int(b.size, 60, 250, B.opt.size), ...Object.fromEntries(SHOW.map((k) => [k, typeof b[k] === 'boolean' ? b[k] : B.opt[k]])) },
      ...(B.status === 'on' && (games !== B.games || mode !== B.mode || goal !== B.goal) ? settle(B.members, { mode, games, goal }) : {}),
    });
    return adminView();
  }));
  app.post('/api/lol-bet/start', change(async () => {
    ready();
    if (![0, 1].every((t) => B.members.some((m) => m.team === t))) throw bad('두 팀에 한 명씩은 넣어 주세요');
    const got = await readAll(B.members);
    const miss = B.members.filter((m) => !got.has(m.id)).map((m) => m.label);
    if (miss.length) throw bad(`${miss.join(', ')} 점수를 받지 못해 시작하지 않았어요. 잠시 뒤 다시 눌러 주세요`, 502);
    lastAt = Date.now();
    await save({ status: 'on', startedAt: Date.now(), endedAt: 0, members: B.members.map((m) => ({ ...m, now: got.get(m.id), base: got.get(m.id), adj: { w: 0, l: 0, lp: 0 }, done: false })) });
    arm();
    return adminView();
  }));
  app.post('/api/lol-bet/end', change(async () => {
    if (B.status !== 'on') throw bad('지금 하는 내기가 없어요', 409);
    const got = await readAll(B.members.filter((m) => !m.done)); // 마지막 점수까지 받고 끝낸다 (못 받으면 지금 값으로)
    lastAt = Date.now();
    const list = B.members.map((m) => { const d = got.get(m.id); return d && accept(m.now, d) ? { ...m, now: d } : m; });
    await save({ ...settle(list, B), status: 'done', endedAt: Date.now() });
    arm();
    return adminView();
  }));
  app.post('/api/lol-bet/reset', change(async () => {
    await save({ status: 'ready', startedAt: 0, endedAt: 0, members: B.members.map((m) => ({ ...m, base: null, adj: { w: 0, l: 0, lp: 0 }, done: false })) });
    arm();
    return adminView();
  }));
  // 결과 손으로 고치기: 보이는 값을 그대로 보내면 차이만 적어 두어, 그 뒤 새 판도 이어서 더해진다
  app.post('/api/lol-bet/fix', change(async (req, b) => {
    if (B.status === 'ready') throw bad('내기를 시작한 뒤에 고칠 수 있어요', 409);
    const m = one(b.id), r = raw(m), cur = result(m);
    const adj = { w: int(b.w, 0, 99, cur.w) - r.w, l: int(b.l, 0, 99, cur.l) - r.l, lp: int(b.lp, -9999, 9999, cur.lp) - r.lp };
    await save(settle(put(m.id, { adj }), B));
    arm();
    return adminView();
  }));
}

async function resume() { await load(); arm(); }

module.exports = { mount, resume, _accept: accept };
