// sll.js — 🎮 SLL(SOOP 롤 리그) 대회 정보 (작업실 SLL 칸)
//
// SOOP e스포츠(GGGL) 대회 페이지(esports.sooplive.com/gggl/tournament/all/{번호})가 쓰는 공개 API를 그대로 부른다.
//   info(대회) · participation/list(참가팀) · match/stage(8강 · 4강/결승) · match/group(조) · match/round-match(경기 · 점수)
// 화면이 물어볼 때만 받고 3분 동안 기억한다 (매니저 모두 같이 씀). 실패하면 예전에 받은 것을 보낸다.
// 다음 대회가 열리면 SLL_IDX 만 바꾸면 된다.
//
// 참가 선수가 적은 롤 아이디(이름#태그)는 딥롤(deeplol.gg) 공개 API로 솔랭 티어와 딥롤이 아는 프로 · 스트리머 이름을 찾는다.
//   summoner/summoner(아이디 → puu_id · 프로/스트리머) → summoner/summoner-realtime(솔랭 티어)
// 한 사람씩 0.8초 간격으로 천천히 찾고, 찾은 것은 저장소(sllLol)에 기록해 두고 다시 묻지 않는다
// (SLL 칸을 지울 때까지 · 서버를 다시 켜도 그대로). 딥롤 실패만 30분 뒤 다시 찾는다. 화면은 3분마다 다시 받으면서 채워진다.

const { getState, setState } = require('./store');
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

// ---- 딥롤 ----
const DL_API = 'https://b2c-api-cdn.deeplol.gg/summoner/';
const DL_FAIL_MS = 30 * 60 * 1000;
const LOL_KEY = 'sllLol'; // 저장소: { '이름#태그'(소문자): { at, data } } — 찾은 것(없음 포함)만, 실패는 저장 안 함
const lolCache = new Map(); // '이름#태그'(소문자) → { at, data }
let lolLoaded = null;
function lolLoad() {
  if (!lolLoaded) lolLoaded = getState(LOL_KEY, {}).then((o) => {
    for (const k of Object.keys(o || {})) if (!lolCache.has(k)) lolCache.set(k, o[k]);
  }).catch((e) => console.error('[sll] 딥롤 기록 불러오기 실패:', e.message));
  return lolLoaded;
}
async function lolSave() {
  const o = {};
  for (const [k, v] of lolCache) if (!v.data.error) o[k] = v;
  try { await setState(LOL_KEY, o); } catch (e) { console.error('[sll] 딥롤 기록 저장 실패:', e.message); }
}
// 한 번 찾은 것은 계속 쓴다 (실패만 30분 뒤 다시)
function lolFresh(hit) { return Boolean(hit) && (!hit.data.error || Date.now() - hit.at < DL_FAIL_MS); }
const lolQueue = [];
let lolBusy = false;

// 신청서에 잘못 적힌 롤 아이디 바로잡기: '적힌 이름#태그'(소문자) → '진짜 이름#태그' (매니저가 딥롤에서 확인해 준 것)
const LOL_FIX = {
  '도니언#7777': '도니언#kkkk', // 서도일
};
// 신청서의 롤 아이디 칸: "dnxo#kr1,dnxo#kr2" · "냐하하#2698 / 머히냥#222" · "사람 안 믿어KR1" 처럼 여러 개 · 태그 없는 것도 있다
function parseRiotIds(str) {
  return String(str || '').split(/[,/]|\s{2,}/).map((x) => x.trim()).filter(Boolean).map((x) => {
    let m = x.match(/^(.+?)\s*#\s*(.+)$/); // 태그에도 띄어쓰기가 있을 수 있다 (예: 사나이묵직한주먹#산 본)
    if (!m) m = x.match(/^(.+?)\s*(KR\d+)$/i); // '#' 을 빠뜨린 것
    const id = m ? { name: m[1].trim(), tag: m[2].trim().replace(/\s+/g, ' ') } : { name: x, tag: '' };
    const fix = LOL_FIX[lolKey(id)];
    if (!fix) return id;
    const k = fix.indexOf('#');
    return { name: fix.slice(0, k), tag: fix.slice(k + 1) };
  });
}
function lolKey(id) { return (id.name + '#' + id.tag).toLowerCase(); }
function deeplolUrl(id) { return 'https://www.deeplol.gg/summoner/KR/' + encodeURIComponent(id.name + '-' + id.tag); }

async function dlGet(path) {
  const res = await fetch(DL_API + path, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('딥롤 응답 ' + res.status);
  return res.json();
}
async function lookupLol(id) {
  // 딥롤 화면처럼 이름은 두 번 인코딩해서 보낸다
  const j = await dlGet('summoner?riot_id_name=' + encodeURIComponent(encodeURIComponent(id.name)) + '&riot_id_tag_line=' + encodeURIComponent(id.tag) + '&platform_id=KR');
  const b = j && j.summoner_basic_info_dict;
  if (!b || !b.puu_id) return { found: false };
  const ps = b.pro_streamer_info_dict || {};
  const out = {
    found: true,
    name: b.riot_id_name || id.name, tag: b.riot_id_tag_line || id.tag,
    pro: ps.name && ps.name !== '-' ? { name: ps.name, team: ps.pro_team_al && ps.pro_team_al !== '-' ? ps.pro_team_al : '', status: ps.status || '' } : null,
    tier: null,
  };
  await sleep(400);
  const r = await dlGet('summoner-realtime?platform_id=KR&summoner_id=&puu_id=' + encodeURIComponent(b.puu_id));
  const solo = r && r.season_tier_info_dict && r.season_tier_info_dict.ranked_solo_5x5;
  if (solo && solo.tier) out.tier = { tier: solo.tier, div: solo.division || 0, lp: solo.league_points || 0, w: solo.wins || 0, l: solo.losses || 0 };
  return out;
}
async function lolWork() {
  if (lolBusy) return;
  lolBusy = true;
  try {
    while (lolQueue.length) {
      const id = lolQueue.shift();
      const k = lolKey(id), hit = lolCache.get(k);
      if (lolFresh(hit)) continue;
      let data;
      try { data = await lookupLol(id); } catch (e) { data = { error: e.message || '딥롤 실패' }; }
      lolCache.set(k, { at: Date.now(), data });
      if (!data.error) await lolSave();
      await sleep(800);
    }
  } finally { lolBusy = false; }
}
// 참가 선수마다 롤 아이디 목록 + 아는 만큼의 딥롤 정보를 붙이고, 모르는 것은 줄 세워 찾는다
function withLol(data) {
  let queued = false;
  const teams = data.teams.map((t) => Object.assign({}, t, {
    members: t.members.map((m) => Object.assign({}, m, {
      lol: parseRiotIds(m.game).map((id) => {
        if (!id.tag) return { name: id.name, tag: '', url: '' };
        const hit = lolCache.get(lolKey(id));
        const fresh = lolFresh(hit);
        if (!fresh && !lolQueue.some((q) => lolKey(q) === lolKey(id))) { lolQueue.push(id); queued = true; }
        return Object.assign({ name: id.name, tag: id.tag, url: deeplolUrl(id) }, hit ? hit.data : { pending: true });
      }),
    })),
  }));
  if (queued) lolWork().catch(() => {});
  return Object.assign({}, data, { teams });
}

function mount(app) {
  app.get('/api/sll', async (req, res) => {
    try {
      await lolLoad();
      res.json(withLol(await load()));
    } catch (e) {
      if (cache) return res.json(Object.assign({}, withLol(cache.data), { stale: true }));
      res.status(502).json({ error: e.message || 'SOOP 대회 정보를 받지 못했어요' });
    }
  });
}

module.exports = { mount };
