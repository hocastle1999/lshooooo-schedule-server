// lol-tier.js — 🏆 이상호 롤 솔랭 티어 (작업실 제목 아래, 계정 두 개)
//
// 받는 곳은 두 군데:
//   1) 라이엇 공식 API — RIOT_API_KEY 가 있을 때 먼저 (account-v1 로 puuid → league-v4 로 티어)
//   2) 딥롤 공개 API   — 열쇠가 없거나 라이엇이 실패했을 때 (공식으로 안내된 API 가 아니라서 언제든 바뀔 수 있다)
// 작업실을 보고 있는 사람이 있을 때만(/api/state 가 부를 때) 10분에 한 번 받고, 메모리에만 들고 있는다 (Upstash 안 씀).

// 계정이 바뀌면 여기만 고치면 된다 (딥롤 이상호 페이지: https://www.deeplol.gg/strm/이상호)
const ACCOUNTS = ['이상호93#KR1', '신길동솔킬왕#KR2'].map((id) => {
  const [name, tag] = id.split('#');
  return {
    id, name, tag,
    url: 'https://www.deeplol.gg/summoner/KR/' + encodeURIComponent(name + '-' + tag),
    data: null, // { tier, div, lp, w, l, src, at } · 배치 전이면 tier 가 ''
    riotPuuid: '', // 라이엇 puuid 는 열쇠마다 달라서 딥롤 것과 섞어 쓰지 않는다
    deeplolPuuid: '',
  };
});
const EVERY_MS = 10 * 60 * 1000;
const RETRY_MS = 2 * 60 * 1000; // 하나라도 실패하면 2분 뒤 다시
const DIV = { I: 1, II: 2, III: 3, IV: 4 };

let nextAt = 0;
let pending = null;

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('응답 ' + res.status);
  return res.json();
}

async function fromRiot(a) {
  const h = { 'X-Riot-Token': process.env.RIOT_API_KEY };
  if (!a.riotPuuid) {
    const j = await getJson('https://asia.api.riotgames.com/riot/account/v1/accounts/by-riot-id/' + encodeURIComponent(a.name) + '/' + encodeURIComponent(a.tag), h);
    a.riotPuuid = j.puuid;
  }
  const list = await getJson('https://kr.api.riotgames.com/lol/league/v4/entries/by-puuid/' + encodeURIComponent(a.riotPuuid), h);
  const s = list.find((x) => x.queueType === 'RANKED_SOLO_5x5');
  if (!s) return { tier: '' };
  return { tier: s.tier, div: DIV[s.rank] || 0, lp: s.leaguePoints || 0, w: s.wins || 0, l: s.losses || 0 };
}

async function fromDeeplol(a) {
  const api = 'https://b2c-api-cdn.deeplol.gg/summoner/';
  if (!a.deeplolPuuid) {
    // 딥롤 화면처럼 이름은 두 번 인코딩해서 보낸다
    const j = await getJson(api + 'summoner?riot_id_name=' + encodeURIComponent(encodeURIComponent(a.name)) + '&riot_id_tag_line=' + encodeURIComponent(a.tag) + '&platform_id=KR');
    const b = j && j.summoner_basic_info_dict;
    if (!b || !b.puu_id) throw new Error('계정을 찾지 못함');
    a.deeplolPuuid = b.puu_id;
  }
  const r = await getJson(api + 'summoner-realtime?platform_id=KR&summoner_id=&puu_id=' + encodeURIComponent(a.deeplolPuuid));
  if (!r || !r.season_tier_info_dict) throw new Error('티어 칸이 없음');
  const s = r.season_tier_info_dict.ranked_solo_5x5;
  if (!s || !s.tier) return { tier: '' };
  return { tier: String(s.tier).toUpperCase(), div: s.division || 0, lp: s.league_points || 0, w: s.wins || 0, l: s.losses || 0 };
}

async function refreshOne(a) {
  const from = [['딥롤', fromDeeplol]];
  if (process.env.RIOT_API_KEY) from.unshift(['라이엇', fromRiot]);
  for (const [src, fn] of from) {
    try { a.data = { ...(await fn(a)), src, at: Date.now() }; return true; }
    catch (e) { console.error(`[lol-tier] ${a.id} ${src} 실패: ${e.message}`); }
  }
  return false; // 둘 다 실패: 예전에 받은 값은 그대로 둔다
}
async function refresh() {
  let ok = true;
  for (const a of ACCOUNTS) if (!(await refreshOne(a))) ok = false;
  nextAt = Date.now() + (ok ? EVERY_MS : RETRY_MS);
}

// 지금 아는 값을 바로 돌려주고, 오래됐으면 뒤에서 새로 받는다 (화면이 기다리지 않게)
function get() {
  if (!pending && Date.now() >= nextAt) pending = refresh().finally(() => { pending = null; });
  return ACCOUNTS.map(({ id, url, data }) => ({ id, url, data }));
}

module.exports = { get, refresh };
