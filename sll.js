// sll.js — 🎮 SLL(SOOP 롤 리그) 대회 정보 (작업실 SLL 칸)
//
// SOOP e스포츠(GGGL) 대회 페이지(esports.sooplive.com/gggl/tournament/all/{번호})가 쓰는 공개 API를 그대로 부른다.
//   info(대회) · participation/list(참가팀) · match/stage(8강 · 4강/결승) · match/group(조) · match/round-match(경기 · 점수)
// 화면이 물어볼 때만 받고 3분 동안 기억한다 (매니저 모두 같이 씀). 실패하면 예전에 받은 것을 보낸다.
// 다음 대회가 열리면 SLL_IDX 만 바꾸면 된다.

const SLL_IDX = Number(process.env.SLL_IDX) || 3109; // 2026 SLL WINTER (시험할 때는 SLL_IDX=2052 같은 지난 대회로)
const ME = 'lshooooo';
const API = 'https://ggglapi.sooplive.com/api/v1/gggl/';
const CACHE_MS = 3 * 60 * 1000;
let cache = null; // { at, data }
let pending = null;

async function call(path, body) {
  const res = await fetch(API + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || j.result !== 1) throw new Error('SOOP 대회 API 응답 ' + res.status + (j && j.message ? ' · ' + j.message : ''));
  return j;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 참가팀: 팀 이름 · 추천(UP) · 선수(포지션 · 팀장 · 롤 닉네임)
function slimTeam(t) {
  const role = {}, game = {};
  (t.answer || []).forEach((a) => {
    if (a.questionType === 'ROLE') role[a.userId] = a.answerContent || '';
    if (a.questionType === 'MEMBER_GAME_ACCOUNT_INFO') game[a.userId] = a.answerContent || '';
  });
  const order = ['탑', '정글', '미드', '원딜', '서폿'];
  const members = (t.members || []).filter((m) => m.userId).map((m) => ({
    id: m.userId, nick: m.userNick || m.userId, role: role[m.userId] || '', game: game[m.userId] || '',
    leader: m.gradeType === 'TEAM_LEADER',
  })).sort((a, b) => (order.indexOf(a.role) + 1 || 9) - (order.indexOf(b.role) + 1 || 9));
  return {
    idx: t.idx, title: t.teamTitle || '', status: t.status || '', ups: t.thumbsUpCnt || 0,
    confirmed: t.status === 'CONFIRM' || t.status === 'CONFIRMED',
    mine: members.some((m) => m.id === ME), members,
  };
}

// 경기 한 판: 날짜 · BoN · 끝남 · 설명(승자 결승전 등) · 두 팀(이름 · 점수 · 승패)
function slimMatch(m, myTeamIdx) {
  const teams = (m.matchTeamList || []).sort((a, b) => a.sort - b.sort).map((t) => ({
    title: t.teamTitle || '', score: typeof t.score === 'number' ? t.score : null,
    win: t.status === 1, lose: t.status === 2,
    mine: t.teamIdx === myTeamIdx || (t.members || []).some((x) => x.userId === ME),
  }));
  return { date: m.matchDate || '', bo: m.totalMatchCnt || 0, finish: Boolean(m.finishYn), bye: Boolean(m.byeYn), etc: m.etcInfo || '', teams };
}

async function fetchAll() {
  const info = (await call('info', { idx: SLL_IDX })).data[0] || {};
  await sleep(200);
  const pl = await call('participation/list', { pageNo: 1, perPageNo: 40, ggglIdx: SLL_IDX, teamType: 'TEAM', entryMode: false });
  const teams = ((pl.data && pl.data[0] && pl.data[0].teams) || []).map(slimTeam);
  const myTeam = teams.filter((t) => t.mine)[0];
  const myIdx = myTeam ? myTeam.idx : -1;
  const stages = [];
  for (const s of (await call('match/stage', { ggglIdx: SLL_IDX })).data || []) {
    await sleep(200);
    const groups = [];
    for (const g of (await call('match/group', { stageIdx: s.idx })).data || []) {
      await sleep(200);
      const rounds = ((await call('match/round-match', { stageIdx: s.idx, groupIdx: g.idx, ggglIdx: SLL_IDX })).data || [])
        .filter((r) => r.matchList && r.matchList.length)
        .sort((a, b) => a.progressSort - b.progressSort)
        // 양수 = 1R · 2R …, 음수 = 패자조 (더블 엘리미네이션)
        .map((r) => ({ label: r.exposeSort < 0 ? '패자 ' + -r.exposeSort + 'R' : r.exposeSort + 'R', matches: r.matchList.map((m) => slimMatch(m, myIdx)) }));
      groups.push({ title: g.groupTitle || '', rounds });
    }
    stages.push({ title: s.stageTitle || '', type: s.stageType || '', groups });
  }
  return {
    idx: SLL_IDX,
    url: 'https://esports.sooplive.com/gggl/tournament/all/' + SLL_IDX,
    title: info.title || 'SLL', game: info.cateName || '',
    start: info.startDate || '', end: info.endDate || '',
    partStart: info.partStartDate || '', partEnd: info.partEndDate || '',
    teams, stages, fetchedAt: Date.now(),
  };
}

async function load() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  if (pending) return pending;
  pending = fetchAll().then((data) => { cache = { at: Date.now(), data }; return data; }).finally(() => { pending = null; });
  return pending;
}

function mount(app) {
  app.get('/api/sll', async (req, res) => {
    try {
      res.json(await load());
    } catch (e) {
      if (cache) return res.json(Object.assign({}, cache.data, { stale: true }));
      res.status(502).json({ error: e.message || 'SOOP 대회 정보를 받지 못했어요' });
    }
  });
}

module.exports = { mount };
