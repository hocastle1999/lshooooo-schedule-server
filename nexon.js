// nexon.js — 넥슨 Open API (FC온라인): 선발 11명 · 최근 공식경기 · 역대 최고 등급
//
// 숲뿌리그 칸 선수 창에서 asdfc.kr 정보(지금 등급 · 넥슨 순위 · SSR)와 함께 쓴다 (asdfc.js 가 부른다).
// Render 환경변수 NEXON_API_KEY 에 넥슨 Open API 열쇠가 있어야 켜진다. 없으면 asdfc.kr 정보만 쓴다.
//   /fconline/v1/id?nickname=          → ouid (FC 닉네임은 asdfc.kr 이 알려 준다)
//   /fconline/v1/user/maxdivision      → 역대 최고 등급 (공식경기 matchtype 50)
//   /fconline/v1/user/match            → 최근 공식경기 matchId 10개
//   /fconline/v1/match-detail          → 경기마다 결과 · 스코어 · 상대 · 선수(spId · 포지션 · 강화)
// 선수 이름 · 시즌 · 포지션 · 등급 이름은 열쇠 없이 받는 메타데이터(static)로 바꾼다 (하루 한 번 새로 받음).
// 넥슨 데이터는 매시 정각에 두 시간 전까지의 경기가 올라온다. 받은 것은 30분 기억 (30일 안에 새로 받아야 한다는 조건도 지킴).
// 개발 단계 열쇠는 초당 5건 · 하루 1,000건이라 요청 사이를 250ms 띄운다. 선수 한 명 처음 열 때 13건쯤.

const API = 'https://open.api.nexon.com';
const META_MS = 24 * 3600 * 1000;
const OFFICIAL = 50; // 공식경기
const SUB = 28; // 후보 자리

const key = () => process.env.NEXON_API_KEY || '';
const enabled = () => Boolean(key());

// ---- 요청 줄 세우기 (초당 4건 이하) ----
let chain = Promise.resolve();
function queued(fn) {
  const run = chain.then(() => new Promise((r) => setTimeout(r, 250))).then(fn);
  chain = run.catch(() => {});
  return run;
}
async function get(path) {
  return queued(async () => {
    const res = await fetch(API + path, { headers: { 'x-nxopen-api-key': key(), Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      let msg = '';
      try { msg = ((await res.json()).error || {}).message || ''; } catch (e) {}
      throw Object.assign(new Error('넥슨 API ' + res.status + (msg ? ' ' + msg : '')), { status: res.status });
    }
    return res.json();
  });
}

// ---- 메타데이터 (열쇠 필요 없음) ----
const meta = { at: 0, spid: null, cls: null, pos: null, div: null, loading: null };
async function loadMeta() {
  if (meta.spid && Date.now() - meta.at < META_MS) return meta;
  if (meta.loading) return meta.loading;
  meta.loading = (async () => {
    try {
      const j = async (f) => (await fetch(API + '/static/fconline/meta/' + f + '.json', { signal: AbortSignal.timeout(30000) })).json();
      const [spid, cls, pos, div] = await Promise.all([j('spid'), j('class'), j('spposition'), j('division')]);
      meta.spid = new Map(spid.map((x) => [x.id, x.name]));
      // "26 TOTS (26 Team Of The Season)" → "26 TOTS"
      meta.cls = new Map(cls.map((x) => [x.class, String(x.className || '').replace(/\s*\(.*\)\s*$/, '').trim()]));
      meta.pos = new Map(pos.map((x) => [x.spposition, x.desc]));
      meta.div = new Map(div.map((x) => [x.divisionId, x.divisionName]));
      meta.at = Date.now();
      return meta;
    } finally {
      meta.loading = null;
    }
  })();
  return meta.loading;
}

// 넥슨 시각은 UTC ("2026-12-03T15:16:21") → 한국 시간 "2026.12.04 00:16"
function timeText(s) {
  const t = Date.parse(String(s || '').replace(/Z?$/, 'Z'));
  if (isNaN(t)) return '';
  return new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 16).replace(/-/g, '.').replace('T', ' ');
}

function squadOf(info, m) {
  return (info.player || [])
    .filter((p) => p.spPosition !== SUB)
    .map((p) => ({
      name: m.spid.get(p.spId) || String(p.spId),
      season: m.cls.get(Math.floor(p.spId / 1000000)) || '',
      grade: p.spGrade || 0,
      position: m.pos.get(p.spPosition) || '',
      posId: p.spPosition,
    }))
    .sort((a, b) => b.posId - a.posId); // 앞쪽(공격) 먼저, GK(0) 마지막
}

// FC 닉네임 → { nickname, bestGrade, squad, official }
async function playerInfo(nickname) {
  if (!enabled()) return null;
  const m = await loadMeta();
  const { ouid } = await get('/fconline/v1/id?nickname=' + encodeURIComponent(nickname));
  const [maxdiv, ids] = await Promise.all([
    get('/fconline/v1/user/maxdivision?ouid=' + ouid).catch(() => []),
    get('/fconline/v1/user/match?ouid=' + ouid + '&matchtype=' + OFFICIAL + '&offset=0&limit=10'),
  ]);
  const best = (maxdiv || []).find((x) => x.matchType === OFFICIAL);
  const items = [];
  let squad = null;
  for (const id of ids || []) {
    let d;
    try { d = await get('/fconline/v1/match-detail?matchid=' + id); } catch (e) { continue; }
    const me = (d.matchInfo || []).find((x) => x.ouid === ouid);
    const op = (d.matchInfo || []).find((x) => x.ouid !== ouid);
    if (!me) continue;
    const my = me.shoot || {}, their = (op && op.shoot) || {};
    const so = my.shootOutScore || their.shootOutScore ? [my.shootOutScore || 0, their.shootOutScore || 0] : null;
    const r = (me.matchDetail || {}).matchResult;
    items.push({
      at: timeText(d.matchDate),
      result: r === '승' ? 'win' : r === '패' ? 'loss' : r === '무' ? 'draw' : '',
      score: (my.goalTotalDisplay != null ? my.goalTotalDisplay : my.goalTotal || 0) + ':' + (their.goalTotalDisplay != null ? their.goalTotalDisplay : their.goalTotal || 0),
      shootOut: so,
      forfeit: Boolean((me.matchDetail || {}).matchEndType),
      opponent: op ? op.nickname || '' : '',
    });
    if (!squad && (me.player || []).length) squad = { at: timeText(d.matchDate), complete: true, starters: squadOf(me, m) };
  }
  return {
    nickname,
    bestGrade: best ? { name: m.div.get(best.division) || String(best.division), at: timeText(best.achievementDate) } : null,
    squad,
    official: { items },
  };
}

module.exports = { enabled, playerInfo };
