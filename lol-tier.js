// lol-tier.js — 🏆 이상호 롤 솔랭 티어 · 최근 전적 10판 (작업실 '날짜 미정 일정' 아래 칸, 계정 두 개)
//
// 받는 곳은 두 군데:
//   1) 라이엇 공식 API — RIOT_API_KEY 가 있을 때 먼저 (account-v1 로 puuid → league-v4 티어 · match-v5 전적)
//   2) 딥롤 공개 API   — 열쇠가 없거나 라이엇이 실패했을 때 (공식으로 안내된 API 가 아니라서 언제든 바뀔 수 있다)
//      딥롤 전적은 누가 딥롤에서 '전적 갱신'을 눌러야 새 판이 올라온다. 그 갱신은 딥롤 사이트 안에서만 되게 막혀 있어서(401)
//      우리는 올라온 것만 받고, 딥롤이 마지막으로 갱신한 시각(updatedAt)을 같이 보여 준다.
// 롤체(TFT) 티어 · 최근 10경기 등수는 tactics.tools 프로필 화면이 쓰는 값을 받는다 (아래 '롤체 티어').
// 작업실을 보고 있는 사람이 있을 때만(/api/lol 을 부를 때) 10분에 한 번, 또는 ⟳ 를 누르면(1분에 한 번) 받고, 메모리에만 들고 있는다 (Upstash 안 씀).

// 계정이 바뀌면 여기만 고치면 된다 (딥롤 이상호 페이지: https://www.deeplol.gg/strm/이상호)
const ACCOUNTS = ['이상호93#KR1', '신길동솔킬왕#KR2'].map((id) => {
  const [name, tag] = id.split('#');
  return {
    id, name, tag,
    url: 'https://www.deeplol.gg/summoner/KR/' + encodeURIComponent(name + '-' + tag),
    data: null, // { tier, div, lp, w, l, src, at, games, updatedAt } · 배치 전이면 tier 가 ''
    games: new Map(), // 경기 번호 → 정리한 한 판 (끝난 판은 안 바뀌니 다시 받지 않는다)
    riotPuuid: '', // 라이엇 puuid 는 열쇠마다 달라서 딥롤 것과 섞어 쓰지 않는다
    deeplolPuuid: '',
  };
});
const EVERY_MS = 10 * 60 * 1000;
const RETRY_MS = 2 * 60 * 1000; // 하나라도 실패하면 2분 뒤 다시
const BTN_GAP_MS = 60 * 1000; // ⟳ 버튼은 1분에 한 번
const GAMES = 10;
const DIV = { I: 1, II: 2, III: 3, IV: 4 };

let nextAt = 0;
let lastAt = 0;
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

// ---- 챔피언 이름 · 그림 (라이엇 Data Dragon, 열쇠 필요 없음) ----
let champs = null; // { at, ver, byId: { 번호: { name, img } } }
async function loadChamps() {
  if (champs && Date.now() - champs.at < 24 * 3600 * 1000) return;
  try {
    const dd = 'https://ddragon.leagueoflegends.com/';
    const ver = (await getJson(dd + 'api/versions.json'))[0];
    const j = await getJson(dd + 'cdn/' + ver + '/data/ko_KR/champion.json');
    const byId = {};
    for (const c of Object.values(j.data)) byId[c.key] = { name: c.name, img: dd + 'cdn/' + ver + '/img/champion/' + c.image.full };
    champs = { at: Date.now(), byId };
  } catch (e) { console.error('[lol-tier] 챔피언 목록 실패:', e.message); }
}
// 다른 모듈용: [{ name, img }] (못 받았으면 빈 목록)
async function champList() { await loadChamps(); return champs ? Object.values(champs.byId) : []; }

// ---- 최근 전적 ----
// 한 판: { id, at(시작), sec, queue, champ(번호), k, d, a, cs, pos, win, remake }. 다른 참가자 정보는 남기지 않는다.
const POS = { TOP: '탑', JUNGLE: '정글', MIDDLE: '미드', BOTTOM: '원딜', UTILITY: '서폿', BOT: '원딜', SUPPORTER: '서폿' };
const posName = (p) => POS[String(p || '').toUpperCase()] || '';

async function riotGames(a) {
  const h = { 'X-Riot-Token': process.env.RIOT_API_KEY }, api = 'https://asia.api.riotgames.com/lol/match/v5/matches/';
  const ids = await getJson(api + 'by-puuid/' + encodeURIComponent(a.riotPuuid) + '/ids?start=0&count=' + GAMES, h);
  return fillGames(a, ids, async (id) => {
    const i = (await getJson(api + id, h)).info;
    const p = i.participants.find((x) => x.puuid === a.riotPuuid);
    return p && {
      id, at: i.gameStartTimestamp || i.gameCreation, sec: i.gameDuration, queue: i.queueId, champ: p.championId,
      k: p.kills, d: p.deaths, a: p.assists, cs: (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0),
      pos: posName(p.teamPosition), win: Boolean(p.win), remake: Boolean(p.gameEndedInEarlySurrender),
    };
  });
}
async function deeplolGames(a) {
  const api = 'https://b2c-api-cdn.deeplol.gg/', who = 'puu_id=' + encodeURIComponent(a.deeplolPuuid) + '&platform_id=KR';
  const j = await getJson(api + 'match/matches?' + who + '&offset=0&count=' + GAMES + '&queue_type=ALL&champion_id=0&only_list=1&last_updated_at=0');
  const ids = (j.match_id_list || []).slice(0, GAMES).map((x) => x.match_id);
  return fillGames(a, ids, async (id) => {
    const m = await getJson(api + 'match/match-cached?match_id=' + id + '&platform_id=KR');
    const b = m.match_basic_dict, p = m.participants_list.find((x) => x.puu_id === a.deeplolPuuid), f = p && p.final_stat_dict;
    return f && {
      id, at: Math.round(b.creation_timestamp * 1000), sec: b.game_duration, queue: b.queue_id, champ: p.champion_id,
      k: f.kills, d: f.deaths, a: f.assists, cs: f.cs, pos: posName(p.position), win: Boolean(p.is_win), remake: Boolean(b.is_remake),
    };
  });
}
// 처음 보는 판만 받는다 (한 번에 세 판씩). 못 받은 판은 빼고 다음에 다시 받는다.
async function fillGames(a, ids, one) {
  const todo = ids.filter((id) => !a.games.has(id));
  await Promise.all([0, 1, 2].map(async () => {
    while (todo.length) {
      const id = todo.shift();
      try { const g = await one(id); if (g) a.games.set(id, g); }
      catch (e) { console.error(`[lol-tier] ${a.id} ${id} 실패: ${e.message}`); }
    }
  }));
  for (const id of a.games.keys()) if (!ids.includes(id)) a.games.delete(id);
  a.partial = ids.some((id) => !a.games.has(id)); // 빠진 판이 있으면 2분 뒤 다시
  return ids.map((id) => a.games.get(id)).filter(Boolean);
}
async function deeplolUpdatedAt(a) {
  const j = await getJson('https://b2c-api-cdn.deeplol.gg/summoner/updated-time?puu_id=' + encodeURIComponent(a.deeplolPuuid) + '&platform_id=KR');
  return (j.updated_timestamp || 0) * 1000;
}

// ---- 롤체 티어 · 최근 10경기 등수 (tactics.tools 프로필 화면이 쓰는 주소) ----
// 롤체지지는 Render 서버에서 부르면 빈 화면(202)만 준다 (자동 접속 거르기로 보임) → 돌아가지 않고 막지 않는 곳에서 받는다.
// 아이디를 눌렀을 때 여는 곳은 롤체지지 그대로.
const TFT = {
  id: '이상호93#KR1',
  url: 'https://lolchess.gg/profile/kr/' + encodeURIComponent('이상호93-KR1'),
  srcUrl: 'https://tactics.tools/player/kr/' + encodeURIComponent('이상호93') + '/KR1',
  set: 190, // 물어볼 세트 (10배로 적는다). 새 세트가 나오면 아래에서 저절로 바뀐다
  // { set, tier, div, lp, plays, avg, games: [{ at, place, queue, lp(점수 변화, 모르면 null) }], prev: { set, tier, div, lp, plays } | null, src, at, updatedAt } · 배치 전이면 tier 가 ''
  data: null,
};
// setsRanks 한 칸: { set: 190, ranked: [시각(초), 'IRON I', 점수, 판수] }  — 세트 번호는 10배로 적혀 있다 (95 = 9.5)
function tftSet(x) {
  const [at, name, lp, plays] = x.ranked || [];
  const [tier, rank] = String(name || '').toUpperCase().split(' ');
  return { set: String(x.set / 10), tier: tier === 'UNRANKED' ? '' : tier, div: DIV[rank] || 0, lp: lp || 0, plays: plays || 0, updatedAt: (at || 0) * 1000 };
}
async function refreshTft() {
  try {
    const [name, tag] = TFT.id.split('#').map(encodeURIComponent);
    const ask = () => getJson('https://ap.tft.tools/player/stats2/kr/' + name + '/' + tag + '/' + TFT.set + '/' + GAMES);
    let j = await ask();
    const sets = j.playerInfo && j.playerInfo.setsRanks; // 어느 세트를 물어도 맨 앞이 지금 세트
    if (!Array.isArray(sets) || !sets.length) throw new Error('티어 칸이 없음');
    if (sets[0].set !== TFT.set) { TFT.set = sets[0].set; j = await ask(); }
    const st = (j.queueSeasonStats || {})[1100] || {}; // 1100 = 랭크
    const first = !TFT.data;
    TFT.data = {
      ...tftSet(sets[0]), avg: st.avgPlace || 0,
      games: (j.matches || []).slice(0, GAMES).map((m) => ({ at: m.dateTime, place: m.info.placement, queue: m.queueId, lp: typeof m.lpDiff === 'number' ? m.lpDiff : null })),
      prev: sets.slice(1).filter((x) => x.ranked).map(tftSet)[0] || null, src: 'tactics.tools', at: Date.now(),
    };
    if (first) console.log('[lol-tier] 롤체 티어 받음 (세트 ' + TFT.data.set + ' · 최근 ' + TFT.data.games.length + '경기)');
    return true;
  } catch (e) { console.error('[lol-tier] 롤체 실패:', e.message); return false; } // 예전에 받은 값은 그대로 둔다
}

async function refreshOne(a) {
  const from = [['딥롤', fromDeeplol, deeplolGames]];
  if (process.env.RIOT_API_KEY) from.unshift(['라이엇', fromRiot, riotGames]);
  const old = a.data || {};
  for (const [src, tier, games] of from) {
    try {
      const d = { ...(await tier(a)), src, at: Date.now(), games: old.games || null, updatedAt: 0 };
      // 전적이나 갱신 시각만 실패하면 티어는 살리고 전적은 예전 것을 둔다
      try { d.games = await games(a); } catch (e) { d.gamesFail = true; console.error(`[lol-tier] ${a.id} ${src} 전적 실패: ${e.message}`); }
      if (src === '딥롤') { try { d.updatedAt = await deeplolUpdatedAt(a); } catch (e) { /* 없어도 됨 */ } }
      a.data = d;
      return !d.gamesFail && !a.partial;
    } catch (e) { console.error(`[lol-tier] ${a.id} ${src} 실패: ${e.message}`); }
  }
  return false; // 둘 다 실패: 예전에 받은 값은 그대로 둔다
}
function refresh() {
  if (!pending) {
    lastAt = Date.now();
    pending = Promise.all([loadChamps(), refreshTft(), ...ACCOUNTS.map(refreshOne)])
      .then((r) => { nextAt = Date.now() + (r.slice(1).every(Boolean) ? EVERY_MS : RETRY_MS); })
      .finally(() => { pending = null; });
  }
  return pending;
}

function view() {
  const by = (champs && champs.byId) || {};
  return {
    busy: Boolean(pending),
    tft: { id: TFT.id, url: TFT.url, srcUrl: TFT.srcUrl, data: TFT.data },
    accounts: ACCOUNTS.map(({ id, url, data }) => ({
      id, url,
      data: data && { ...data, games: data.games && data.games.map((g) => ({ ...g, name: (by[g.champ] || {}).name || '', img: (by[g.champ] || {}).img || '' })) },
    })),
  };
}
// 지금 아는 값을 바로 돌려주고, 오래됐으면 뒤에서 새로 받는다 (화면이 기다리지 않게)
function get() {
  if (Date.now() >= nextAt) refresh().catch(() => {});
  return view();
}

function mount(app) {
  app.get('/api/lol', (req, res) => res.json(get()));
  // ⟳: 지금 다시 받기 (매니저 모두 같이 씀, 1분에 한 번)
  app.post('/api/lol/refresh', async (req, res) => {
    const wait = lastAt + BTN_GAP_MS - Date.now();
    if (!pending && wait > 0) return res.status(429).json({ error: '방금 새로 받았어요. ' + Math.ceil(wait / 1000) + '초 뒤에 다시 눌러 주세요.' });
    await refresh().catch(() => {});
    res.json(view());
  });
}

module.exports = { mount, get, refresh, fromRiot, champList };
