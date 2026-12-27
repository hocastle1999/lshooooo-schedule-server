// tools.js — 🧰 편의 도구 중 매니저가 같이 쓰는 것: 🗳️ 채팅 투표
// (계산기 · 사다리는 브라우저 안에서만 돌아서 public/tools.js 에 있다)
//
// 화면은 5초마다 부르는 /api/managers 의 toolsRev 가 바뀌었을 때만 /api/tools 를 다시 받는다 (주고받는 양 줄이기).
// 투표는 watch.js 가 받는 채팅을 그대로 센다. 한 사람(아이디)당 한 표, 다시 치면 나중 것으로 바뀐다.
// 투표 중에 서버가 다시 켜지면 저장된 채팅 기록(chatLog)으로 처음부터 다시 센다. 그래서 표는 따로 저장하지 않고 끝날 때 결과만 저장한다.

const { getState, setState } = require('./store');
const auth = require('./auth');
const watch = require('./watch');
const { normId } = require('./soop-chat');

const POLL = 'toolPoll'; // { id, q, opts, startedAt, endsAt, closedAt, counts, by }
const MAX_OPTS = 9; // 채팅에 한 자리 숫자로 치게

let revNo = Date.now(); // 서버가 다시 켜져도 예전 번호와 겹치지 않게
const rev = () => revNo;
const bump = () => { revNo++; };

let queue = Promise.resolve(); // 바꾸는 요청은 한 줄로 세워 차례로 (동시에 저장하면 서로 덮어쓰지 않게)
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}
const newId = (p) => p + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const line = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

// ---- 🗳️ 채팅 투표 ----
let poll = null;
let votes = new Map(); // 아이디 → 몇 번째 항목 (0부터)
let pollTimer = null;

// "1", "1번", "1 번!", "1111" → 0 (첫 항목). 다른 말이 섞인 채팅은 표로 세지 않는다.
function voteOf(message, n) {
  const m = String(message || '').replace(/[\s!~.,?]/g, '').match(/^([1-9])\1*번?$/);
  const k = m ? Number(m[1]) : 0;
  return k >= 1 && k <= n ? k - 1 : -1;
}
const pollOpen = (now) => Boolean(poll && !poll.closedAt && (!poll.endsAt || now < poll.endsAt));
function onChat(c) {
  const ts = c.ts || Date.now();
  if (!pollOpen(ts) || ts < poll.startedAt || !c.userId) return;
  const k = voteOf(c.message, poll.opts.length);
  if (k >= 0) votes.set(normId(c.userId), k);
}
function recount() {
  votes = new Map();
  if (!poll || poll.closedAt) return;
  for (const [ts, userId, , message] of watch.chatSince(poll.startedAt)) onChat({ ts, userId, message });
}
function countVotes() {
  const c = poll.opts.map(() => 0);
  for (const k of votes.values()) c[k]++;
  return c;
}
async function closePoll(at) {
  if (!poll || poll.closedAt) return;
  const done = { ...poll, closedAt: at, counts: countVotes() };
  await setState(POLL, done);
  poll = done; votes = new Map();
  clearTimeout(pollTimer);
  bump();
}
// 제한 시간이 있으면 그때 저절로 끝낸다 (저장에 실패하면 1분 뒤 다시)
function armPoll() {
  clearTimeout(pollTimer);
  if (!poll || poll.closedAt || !poll.endsAt) return;
  pollTimer = setTimeout(() => {
    serial(() => closePoll(poll.endsAt)).catch((e) => {
      console.error('[tools] 투표 끝내기 실패:', e.message);
      pollTimer = setTimeout(armPoll, 60 * 1000);
    });
  }, Math.max(0, poll.endsAt - Date.now()));
}
async function loadPoll() {
  if (poll) return;
  try { await watch.ready(); } catch (e) { return; } // 채팅 기록을 읽기 전에 세면 표가 빠진다 (다음에 다시)
  const p = await getState(POLL, null);
  if (poll || !p || !Array.isArray(p.opts)) return;
  poll = p; recount(); armPoll();
}
function pollView() {
  if (!poll) return null;
  const counts = poll.closedAt ? poll.counts : countVotes();
  return {
    id: poll.id, q: poll.q, opts: poll.opts, by: poll.by, startedAt: poll.startedAt, endsAt: poll.endsAt || 0,
    closedAt: poll.closedAt || 0, counts, total: counts.reduce((a, b) => a + b, 0),
  };
}

async function view() {
  await loadPoll();
  return { now: Date.now(), rev: revNo, poll: pollView(), live: watch.isLive() };
}

function mount(app) {
  watch.onChatLine(onChat);
  // 바꾸는 요청: 차례로 처리하고, 끝나면 바뀐 전체를 돌려준다
  const change = (fn) => async (req, res) => {
    try {
      await serial(() => fn(req, req.body || {}, auth.who(req) || ''));
      bump();
      res.json(await view());
    } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  };
  const read = (fn) => async (req, res) => {
    try { res.json(await fn(req)); } catch (e) { res.status(500).json({ error: e.message }); }
  };

  app.get('/api/tools', read(view));
  app.get('/api/tools/poll', read(async () => { await loadPoll(); return { now: Date.now(), poll: pollView(), live: watch.isLive() }; }));

  app.post('/api/tools/poll', change(async (req, b, who) => {
    await loadPoll();
    if (pollOpen(Date.now())) throw bad('지금 하는 투표를 먼저 끝내 주세요', 409);
    const opts = (Array.isArray(b.opts) ? b.opts : []).map((x) => line(x, 40)).filter(Boolean);
    if (opts.length < 2 || opts.length > MAX_OPTS) throw bad(`항목은 2개부터 ${MAX_OPTS}개까지 넣어 주세요`);
    const min = Number(b.min) || 0;
    if (min < 0 || min > 180) throw bad('제한 시간은 180분까지예요');
    const now = Date.now();
    const p = { id: newId('v'), q: line(b.q, 80), opts, startedAt: now, endsAt: min ? now + min * 60 * 1000 : 0, closedAt: 0, counts: null, by: who };
    await setState(POLL, p);
    poll = p; recount(); armPoll();
  }));
  app.post('/api/tools/poll/stop', change(async () => { await loadPoll(); await closePoll(Date.now()); }));
  app.delete('/api/tools/poll', change(async () => {
    await setState(POLL, null);
    poll = null; votes = new Map(); clearTimeout(pollTimer);
  }));
}

module.exports = { mount, rev, bump, resume: loadPoll, _voteOf: voteOf };
