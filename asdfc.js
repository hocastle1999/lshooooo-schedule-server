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

const FORCE_GAP_MS = 60 * 1000; // ⟳ 새로고침은 1분에 한 번
async function load(slug, force) {
  const hit = cache.get(slug);
  if (hit && force && !pending.has(slug) && Date.now() - hit.at < FORCE_GAP_MS) throw Object.assign(new Error('방금 받았어요. ' + Math.ceil((FORCE_GAP_MS - (Date.now() - hit.at)) / 1000) + '초 뒤에 다시 눌러 주세요'), { status: 429 });
  if (hit && !force && Date.now() - hit.at < CACHE_MS) return hit.data;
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

// ---- 숲뿌리그 경기별 리뷰 (asdfc.kr 데일리 리포트 /reports/YYYY-MM-DD) ----
// 리포트 날짜 D 는 'D-1 07:00 ~ D 07:00' 기사 → 전날 경기의 "숲뿌리그 N일차 경기별 리뷰" 가 들어 있다.
// <section><h3>MATCH3 · A조 · 이상호 3 : 1 으네</h3><p>골 기록 글</p></section> 를 읽는다.
// 지난 날짜 리포트는 바뀌지 않으니 한 번 받으면 계속 기억, 오늘 것(과 아직 없는 것)만 30분마다 다시.
const RV_FROM = '2026-12-07', RV_TO = '2026-12-13'; // 숲뿌리그 12/6~12/11 경기 다음 날 리포트들
const RV_RETRY_MS = 30 * 60 * 1000;
const rvCache = new Map(); // 리포트 날짜 → { at, final, day: { n, title, url, matches } | null }
let rvBusy = null;
function kstToday() { return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); }
function addDay(d, k) { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10); }
function strip(h) { return String(h).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim(); }
function parseReport(html, url) {
  const t = html.match(/숲뿌리그\s*(\d+)일차 경기별 리뷰[^<]*/);
  if (!t) return null;
  const matches = [];
  const re = /<h3[^>]*>([\s\S]*?)<\/h3>\s*<p[^>]*>([\s\S]*?)<\/p>/g;
  let m;
  while ((m = re.exec(html))) {
    const h0 = strip(m[1]), upset = /이변$/.test(h0), h = h0.replace(/\s*이변$/, '');
    const x = h.match(/^MATCH\s*(\d+)\s*·\s*([A-H])조\s*·\s*(.+?)\s+(\d+)\s*:\s*(\d+)\s+(.+)$/);
    if (x) matches.push({ no: +x[1], g: x[2], a: x[3], sa: +x[4], sb: +x[5], b: x[6], upset, text: strip(m[2]) });
  }
  const lead = html.slice(t.index).match(/<p[^>]*>([\s\S]*?)<\/p>/); // 제목 아래 요약 (몇 경기 몇 골)
  return matches.length ? { n: +t[1], title: strip(t[0]), lead: lead ? strip(lead[1]) : '', url, matches } : null;
}
async function loadReviews() {
  const today = kstToday(), jobs = [];
  for (let d = RV_FROM; d <= RV_TO && d <= today; d = addDay(d, 1)) {
    const hit = rvCache.get(d);
    if (hit && (hit.final || Date.now() - hit.at < RV_RETRY_MS)) continue;
    jobs.push(d);
  }
  for (const d of jobs) {
    const url = 'https://asdfc.kr/reports/' + d;
    try {
      const res = await fetch(url, { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(15000) });
      const day = res.ok ? parseReport(await res.text(), url) : null;
      rvCache.set(d, { at: Date.now(), final: Boolean(day) && d < today, day });
    } catch (e) {
      const old = rvCache.get(d);
      rvCache.set(d, { at: Date.now(), final: false, day: old ? old.day : null });
    }
  }
  const days = {};
  for (const v of rvCache.values()) if (v.day) days[v.day.n] = v.day;
  return days;
}

// ---- 숲뿌리그 조별 순위 표의 '등급' 칸: 선수마다 asdfc.kr 공식 등급만 (6시간 기억, 0.6초 간격으로 천천히) ----
const GR_KEEP_MS = 6 * 60 * 60 * 1000, GR_FAIL_MS = 30 * 60 * 1000;
const grCache = new Map(); // 아이디 → { at, grade: { name, imageUrl } | null }
const grQueue = [];
let grBusy = false;
function grFresh(hit) { return Boolean(hit) && Date.now() - hit.at < (hit.fail ? GR_FAIL_MS : GR_KEEP_MS); }
async function grWork() {
  if (grBusy) return;
  grBusy = true;
  try {
    while (grQueue.length) {
      const slug = grQueue.shift(), hit = grCache.get(slug);
      if (grFresh(hit)) continue;
      const known = cache.get(slug); // 이름을 눌러 이미 받은 것이 있으면 그걸로
      if (known && Date.now() - known.at < CACHE_MS) { grCache.set(slug, { at: Date.now(), grade: known.data.grade }); continue; }
      try {
        const res = await fetch(API + encodeURIComponent(slug), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
        if (res.status === 404) grCache.set(slug, { at: Date.now(), grade: null });
        else if (!res.ok) throw new Error('asdfc.kr 응답 ' + res.status);
        else grCache.set(slug, { at: Date.now(), grade: pickGrade((await res.json()).grade) });
      } catch (e) {
        grCache.set(slug, { at: Date.now(), fail: true, grade: hit ? hit.grade : null });
      }
      await new Promise((r) => setTimeout(r, 600));
    }
  } finally { grBusy = false; }
}

// ---- 숲뿌리그 토너먼트 결과 (asdfc.kr 메인 화면의 <section class="soop-ko">) ----
// 칸마다 '16강 1' · 선수 이름 · 골 · 이긴 쪽(is-win) · 상태(기록 확인 중 = 주최 측 발표 점수, 집계 중 = 아직)
// 2분 기억, '새로 고침' 버튼은 20초에 한 번까지 바로 다시 받는다.
const KO_KEEP_MS = 2 * 60 * 1000, KO_FORCE_GAP_MS = 20 * 1000;
let koCache = null, koBusy = null;
function koId(head) {
  let m = head.match(/^16강\s*(\d)/); if (m) return 'r16-' + m[1];
  m = head.match(/^8강\s*(\d)/); if (m) return 'qf-' + m[1];
  m = head.match(/^4강\s*(\d)/); if (m) return 'sf-' + m[1];
  return /^결승/.test(head) ? 'final' : '';
}
function parseKo(html) {
  const a = html.indexOf('class="soop-ko"');
  if (a < 0) return null;
  const sec = html.slice(a, html.indexOf('</section>', a));
  const out = {};
  for (const box of sec.split(/class="soop-ko-box(?:\s[^"]*)?"/).slice(1)) { // (soop-ko-box-head 와 헷갈리지 않게)
    const head = strip((box.match(/soop-ko-box-head[^>]*>\s*<span>([\s\S]*?)<\/span>/) || [])[1] || '');
    const id = koId(head);
    if (!id) continue;
    const status = strip((box.match(/class="soop-(?:checking|pending|confirmed|done)[^"]*"[^>]*>([\s\S]*?)<\/span>/) || [])[1] || '');
    const seats = box.split('class="soop-ko-seat').slice(1).map((s) => ({
      name: strip((s.match(/class="soop-name"[^>]*>([\s\S]*?)<\/a>/) || [])[1] || ''),
      goals: (s.match(/class="soop-ko-goals">\s*(\d+)/) || [])[1],
      win: /^[^"]*\bis-win\b/.test(s),
    }));
    if (seats.length < 2) continue;
    const [x, y] = seats;
    out[id] = { a: x.name, b: y.name, sa: x.goals != null ? +x.goals : null, sb: y.goals != null ? +y.goals : null, win: x.win ? 0 : (y.win ? 1 : -1), status };
  }
  return out;
}
async function loadKo(force) {
  if (koCache && Date.now() - koCache.at < (force ? KO_FORCE_GAP_MS : KO_KEEP_MS)) return koCache;
  if (!koBusy) koBusy = (async () => {
    try {
      const res = await fetch('https://asdfc.kr/', { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error('asdfc.kr 응답 ' + res.status);
      const matches = parseKo(await res.text());
      if (!matches) throw new Error('asdfc.kr 토너먼트 칸을 찾지 못했어요');
      koCache = { at: Date.now(), matches };
      return koCache;
    } finally { koBusy = null; }
  })();
  return koBusy;
}

function mount(app) {
  // 숲뿌리그 토너먼트 { at, matches: { 'r16-1': { a, b, sa, sb, win, status } } } · ?force=1 = 새로 고침 버튼
  app.get('/api/league/ko', async (req, res) => {
    try { res.json(await loadKo(req.query.force === '1')); }
    catch (e) {
      if (koCache) return res.json(Object.assign({ stale: true }, koCache));
      res.status(502).json({ error: e.message || 'asdfc.kr 에서 받지 못했어요' });
    }
  });
  // 숲뿌리그 등급 { grades: { 아이디: { name, imageUrl } | null }, pending: 아직 모르는 수 }
  app.get('/api/league/grades', (req, res) => {
    const ids = String(req.query.ids || '').split(',').filter((x) => /^[a-z0-9][a-z0-9_-]{1,39}$/i.test(x)).slice(0, 40);
    const grades = {};
    let pending = 0;
    for (const slug of ids) {
      const hit = grCache.get(slug);
      if (hit) grades[slug] = hit.grade; else pending++;
      if (!grFresh(hit) && !grQueue.includes(slug)) grQueue.push(slug);
    }
    if (grQueue.length) grWork().catch(() => {});
    res.json({ grades, pending });
  });
  // ⚽ 숲뿌리그 경기별 리뷰 { days: { 일차: { n, title, url, matches:[{no,g,a,b,sa,sb,text}] } } }
  app.get('/api/league/reviews', async (req, res) => {
    try {
      if (req.query.force === '1') { const t = rvCache.get(kstToday()); if (t && !t.final && Date.now() - t.at > KO_FORCE_GAP_MS) rvCache.delete(kstToday()); }
      if (!rvBusy) rvBusy = loadReviews().finally(() => { rvBusy = null; });
      res.json({ days: await rvBusy });
    } catch (e) { res.status(502).json({ error: e.message || 'asdfc.kr 리포트를 받지 못했어요' }); }
  });
  app.get('/api/asdfc/:slug', async (req, res) => {
    const slug = String(req.params.slug || '');
    if (!/^[a-z0-9][a-z0-9_-]{1,39}$/i.test(slug)) return res.status(400).json({ error: '아이디가 이상해요' });
    try {
      res.json(await load(slug, req.query.force === '1'));
    } catch (e) {
      if (e.status === 429) return res.status(429).json({ error: e.message });
      const old = cache.get(slug); // 실패하면 예전에 받은 것이라도
      if (old) return res.json(Object.assign({}, old.data, { stale: true }));
      res.status(e.status || 502).json({ error: e.message || 'asdfc.kr 에서 정보를 받지 못했어요' });
    }
  });
}

module.exports = { mount };
