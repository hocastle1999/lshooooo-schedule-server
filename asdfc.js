// asdfc.js — FC CREATOR RANK(asdfc.kr) 스트리머 정보 (작업실 숲뿌리그 칸에서 이름을 누르면 뜨는 창)
//
// asdfc.kr 스트리머 창이 쓰는 공개 API(/api/streamers/{아이디})를 그대로 부른다.
// 매니저가 이름을 눌렀을 때만 한 번 받고 30분 동안 기억한다 (매니저 모두 같이 씀) (같은 사람을 여러 번 눌러도 다시 묻지 않음).
// 창에 필요한 것(공식 등급 · 넥슨 순위 · 최근 공식경기 · 스트리머 맞대결 · 선발 11명)만 골라 보낸다.
// NEXON_API_KEY 가 있으면 선발 · 최근 공식경기 · 역대 최고 등급은 넥슨 Open API(nexon.js)에서 받아 data.nexon 에 같이 넣는다.

const nexon = require('./nexon');

const API = 'https://asdfc.kr/api/streamers/';
const CACHE_MS = 30 * 60 * 1000;
const cache = new Map(); // 아이디 → { at, data }
const pending = new Map(); // 아이디 → 받는 중인 Promise (동시에 눌러도 한 번만)

function pickGrade(g) {
  return g && g.known ? { name: g.name, imageUrl: g.imageUrl || '', at: g.observedText || '' } : null;
}

function slim(j, slug) {
  const off = j.official || {};
  const sq = j.squad || {};
  const h2h = j.h2h || {};
  return {
    slug,
    name: j.displayName || slug,
    nickname: j.nickname || '',
    controller: j.controller ? j.controller.label || '' : '',
    channelUrl: j.channel && j.channel.url ? j.channel.url : '',
    pageUrl: 'https://asdfc.kr/?s=' + encodeURIComponent(slug) + '&m=overview',
    grade: pickGrade(j.grade),
    bestGrade: pickGrade(j.bestGrade),
    nexonRank: j.nexonRank || null,
    nexonScore: typeof j.nexonScore === 'number' ? j.nexonScore : null,
    elo: j.elo && j.elo.state === 'ranked' ? { rating: j.elo.rating, rank: j.elo.rank } : null,
    official: {
      summary: off.summary || null,
      total: off.total || 0,
      items: (off.items || []).slice(0, 10).map((m) => ({
        at: m.playedAtText || '',
        result: m.result || '',
        score: m.score || '',
        shootOut: m.shootOut || null,
        forfeit: Boolean(m.forfeit),
        opponent: m.opponent ? m.opponent.name || '' : '',
      })),
    },
    // 등록 스트리머 · 프로끼리 붙은 공식 · 클래식 1:1 (SSR 은 스트리머끼리만, 프로 · 1티어 상대는 SSR 제외)
    h2h: {
      summary: h2h.summary || null,
      total: h2h.total || 0,
      items: (h2h.items || []).slice(0, 10).map((m) => ({
        at: m.playedAtText || '',
        kind: m.matchType === 'classic' ? '클래식' : m.matchType === 'official' ? '공식' : '',
        result: m.result || '',
        score: m.score || '',
        shootOut: m.shootOut || null,
        forfeit: Boolean(m.forfeit),
        opponent: m.opponent ? m.opponent.name || '' : '',
        oppTag: m.opponent && m.opponent.category === 'pro' ? 'PRO' : m.opponent && m.opponent.category === 'tier1' ? '1티어' : '',
        elo: typeof m.eloDelta === 'number' ? m.eloDelta : null,
      })),
    },
    squad: {
      at: sq.playedAtText || '',
      complete: Boolean(sq.isComplete),
      starters: (sq.starters || []).map((p) => ({ name: p.name, season: p.season || '', grade: p.grade || 0, position: p.position || '' })),
    },
    fetchedAt: Date.now(),
  };
}

async function load(slug) {
  const hit = cache.get(slug);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  if (pending.has(slug)) return pending.get(slug);
  const p = (async () => {
    try {
      const res = await fetch(API + encodeURIComponent(slug), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (res.status === 404) throw Object.assign(new Error('asdfc.kr 에 등록되지 않은 스트리머예요'), { status: 404 });
      if (!res.ok) throw new Error('asdfc.kr 응답 ' + res.status);
      const data = slim(await res.json(), slug);
      // 넥슨 Open API 열쇠가 있으면 선발 · 최근 공식경기 · 역대 최고 등급은 넥슨에서 직접 (FC 닉네임은 asdfc.kr 이 알려 줌)
      if (nexon.enabled() && data.nickname) {
        try { data.nexon = await nexon.playerInfo(data.nickname); }
        catch (e) { data.nexon = { error: e.message || '넥슨 API 실패' }; }
      }
      cache.set(slug, { at: Date.now(), data });
      return data;
    } finally {
      pending.delete(slug);
    }
  })();
  pending.set(slug, p);
  return p;
}

function mount(app) {
  app.get('/api/asdfc/:slug', async (req, res) => {
    const slug = String(req.params.slug || '');
    if (!/^[a-z0-9][a-z0-9_-]{1,39}$/i.test(slug)) return res.status(400).json({ error: '아이디가 이상해요' });
    try {
      res.json(await load(slug));
    } catch (e) {
      const old = cache.get(slug); // 실패하면 예전에 받은 것이라도
      if (old) return res.json(Object.assign({}, old.data, { stale: true }));
      res.status(e.status || 502).json({ error: e.message || 'asdfc.kr 에서 정보를 받지 못했어요' });
    }
  });
}

module.exports = { mount };
