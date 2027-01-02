// segu.js — 🏆 쇠구컵(segucup.com) 일정 · 대진 · 팀 (작업실 쇠구컵 칸, 화면은 public/segu.js)
//
// 쇠구컵 홈페이지가 화면에 쓰는 공개 주소를 그대로 받는다.
//   /api/v1/schedule     일정 · 팀 · 경기 6개 (4팀 더블 엘리미네이션)
//   /api/v1/participants 참가 선수 20명 · 팀별 선수 자리 번호(slots)
// 화면이 물어볼 때만 받고 잠깐 기억한다 (매니저 모두 같이 씀). 실패하면 예전에 받은 것을 보낸다.
// 사진과 신청 글(자유 어필 등)은 가져오지 않는다.

const crypto = require('crypto');
const { champList } = require('./lol-tier');

const API = 'https://segucup.com/api/v1/';
const ME = 'lshooooo';
const CACHE_MS = { schedule: 50 * 1000, participants: 5 * 60 * 1000 };
const RETRY_MS = 30 * 1000; // 실패하면 이만큼 쉬었다 다시
const FORCE_MS = 10 * 1000; // ⟳ 새로고침을 연달아 눌러도 이 안에는 다시 묻지 않는다
const cache = { schedule: null, participants: null }; // { at, data }
const failAt = { schedule: 0, participants: 0 };
const pending = {};

const text = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const list = (v) => (Array.isArray(v) ? v : []);
const whole = (v) => (Number.isInteger(v) ? v : null);
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
const time = (v) => (/^\d{2}:\d{2}$/.test(v || '') ? v : '');
// https://www.sooplive.com/station/아이디 → 아이디
const soopId = (u) => (/\/station\/([a-z0-9_]+)\/?$/i.exec(String(u || '')) || [])[1] || '';

function slimSchedule(j) {
  if (!Array.isArray(j.events)) throw new Error('쇠구컵 일정 모양이 바뀌었어요');
  return {
    events: j.events.map((e) => ({ name: text(e.name, 60), date: day(e.date), time: time(e.time), note: text(e.note, 120) })),
    teams: list(j.teams).map((t) => ({ seat: whole(t.seat), name: text(t.name, 40) })),
    matches: list(j.matches).map((m) => ({
      no: whole(m.no), round: text(m.round, 40), group: text(m.group, 20), bo: whole(m.bestOf) || 1, date: day(m.date), time: time(m.time),
      sides: [0, 1].map((i) => list(m.sides)[i] || {}).map((s) => ({ seat: whole(s.seat), from: s.from ? { no: whole(s.from.match), win: s.from.result === 'win' } : null, score: whole(s.score) })),
      winner: whole(m.winner), place: whole(m.loserPlace),
    })),
  };
}
// 전적 주소 → { url, name }. fow.lol/find/kr/이름-태그 면 롤 아이디(이름#태그)도 꺼낸다
function record(v) {
  const url = text(v, 400);
  if (!/^https:\/\/[^\s"'<>]+$/.test(url)) return null;
  const m = /^https:\/\/(?:www\.)?fow\.lol\/find\/kr\/([^/?#]+)/.exec(url);
  let name = '';
  try { if (m) name = text(decodeURIComponent(m[1].replace(/\+/g, ' ')).replace(/-([^-]+)$/, '#$1'), 40); } catch { /* 깨진 주소면 이름 없이 */ }
  return { url, name };
}
// 답변 칸은 번호로 온다: fields 의 이름('티어' · '주챔' …)으로 번호를 찾는다
function slimPeople(j) {
  if (!Array.isArray(j.participants)) throw new Error('쇠구컵 참가자 모양이 바뀌었어요');
  const key = (name) => (list(j.fields).find((f) => f.name === name) || {}).id;
  const tier = key('티어'), champ = key('주챔'), games = key('랭겜 판수'), rec = key('전적 사이트');
  return {
    players: j.participants.map((p) => ({ slot: whole(p.slot), lane: text(p.lane, 10), name: text(p.name, 40), id: soopId(p.stationUrl), tier: text((p.answers || {})[tier], 20), champs: text((p.answers || {})[champ], 200), games: text((p.answers || {})[games], 40), rec: record((p.answers || {})[rec]) })),
    teams: list(j.teams).map((t) => ({ seat: whole(t.seat), mgr: text((t.manager || {}).name, 40), mgrId: soopId((t.manager || {}).stationUrl), coaches: list(t.coaches).map((c) => text(c.name, 40)).filter(Boolean), slots: list(t.slots).filter(Number.isInteger) })),
  };
}
// 모스트 챔피언 3개: 쇠구컵 홈페이지처럼 신청 때 적은 주 챔피언의 앞에서부터 셋 (모르는 이름은 건너뜀). 그림은 라이엇 Data Dragon
const bare = (s) => s.replace(/[^가-힣A-Za-z0-9]/g, '');
async function addPicks(d) {
  const by = new Map((await champList()).map((c) => [bare(c.name), c]));
  for (const p of d.players) {
    const names = p.champs.split(/[,/·]/).map((s) => s.trim()).filter(Boolean);
    p.picks = (by.size ? names.map((n) => by.get(bare(n))).filter(Boolean) : names.map((n) => ({ name: n, img: '' }))).slice(0, 3).map((c) => ({ name: c.name, img: c.img }));
  }
  return d;
}
const SLIM = { schedule: slimSchedule, participants: (j) => addPicks(slimPeople(j)) };

// 기억해 둔 것이 오래됐으면 새로 받는다. 실패하면 예전 것 (한 번도 못 받았으면 오류)
function load(what, force) {
  const c = cache[what];
  if (c && Date.now() - c.at < (force ? FORCE_MS : CACHE_MS[what])) return Promise.resolve(c);
  if (Date.now() - failAt[what] < (force ? FORCE_MS : RETRY_MS)) return c ? Promise.resolve(c) : Promise.reject(new Error('쇠구컵 홈페이지가 대답하지 않아요'));
  if (!pending[what]) {
    pending[what] = (async () => {
      try {
        const res = await fetch(API + what, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error('쇠구컵 홈페이지 응답 ' + res.status);
        cache[what] = { at: Date.now(), data: await SLIM[what](await res.json()) };
        failAt[what] = 0;
        return cache[what];
      } catch (e) {
        if (!failAt[what]) console.error(`[segu] ${what} 받기 실패:`, e.message);
        failAt[what] = Date.now();
        if (cache[what]) return cache[what];
        throw e;
      } finally { delete pending[what]; }
    })();
  }
  return pending[what];
}

async function view(force) {
  // 참가자를 못 받아도 일정 · 대진은 보여 준다
  const [s, p] = await Promise.all([load('schedule', force), load('participants', force).catch(() => null)]);
  const people = p ? p.data : { players: [], teams: [] };
  const teams = s.data.teams.map((t) => {
    const x = people.teams.find((y) => y.seat === t.seat) || { mgr: '', mgrId: '', coaches: [], slots: [] };
    return { ...t, ...x, mine: x.mgrId === ME || t.name === '팀 이상호' };
  });
  const data = { events: s.data.events, matches: s.data.matches, teams, players: people.players };
  return { ...data, v: crypto.createHash('md5').update(JSON.stringify(data)).digest('hex').slice(0, 10), at: s.at, stale: failAt.schedule > 0 };
}

function mount(app) {
  app.get('/api/segu', async (req, res) => {
    try {
      const d = await view(req.query.force === '1');
      res.json(req.query.v === d.v ? { same: true, at: d.at, stale: d.stale } : d);
    } catch (e) { res.status(502).json({ error: e.message || '쇠구컵 정보를 받지 못했어요' }); }
  });
}

module.exports = { mount };
