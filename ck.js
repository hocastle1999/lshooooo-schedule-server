// ck.js — 🏆 찌공배 천상계 5파전(서열정리 CK) 풀리그 순위 (OBS 송출 화면 /ck-overlay.html 이 씀)
//
// 매니저가 구글 시트(찌공배 천상계 5파전 · 서열정리 CK 시트, 링크가 있는 사람 보기)의 풀리그 탭에서 승리 팀을 고르면
// 시트 수식이 순위표(풀리그!A19:F23)를 채운다. 여기서는 그 순위표와 팀 구성(팀 구성!B5:G9)을
// 구글 시트 공개 CSV(gviz)로 받아 송출 화면에 넘긴다. 시트를 다시 묻는 건 4초에 한 번까지 (송출 화면은 5초마다 물음).

const SHEET_ID = '1oXRaBy5O69SY0gDgZGNAO6uhoUSrK63V84dFM0efwQs';
const KEEP_MS = 4000;
let cache = null; // { at, data }
let pending = null;

function csvUrl(sheet, range) {
  return 'https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/gviz/tq?tqx=out:csv&sheet=' + encodeURIComponent(sheet) + '&range=' + range;
}
// 따옴표로 감싼 CSV 한 줄씩 → 칸 배열
function parseCsv(text) {
  return String(text || '').split(/\r?\n/).filter(Boolean).map((line) => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
    }
    out.push(cur);
    return out;
  });
}
async function getCsv(sheet, range) {
  const r = await fetch(csvUrl(sheet, range), { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('시트 ' + r.status);
  return parseCsv(await r.text());
}

async function load() {
  const [rank, teams] = await Promise.all([getCsv('풀리그', 'A19:F23'), getCsv('팀 구성', 'B5:G9')]);
  const members = {};
  teams.forEach((t) => { if (t[0]) members[t[0]] = t.slice(1, 6); }); // 팀 이름 → [TOP, JG, MID, AD, SUP]
  const rows = rank.filter((r) => r[0]).map((r) => ({
    team: r[0], games: +r[1] || 0, win: +r[2] || 0, loss: +r[3] || 0, h2h: +r[4] || 0, rank: +r[5] || 0,
    members: members[r[0]] || [],
  })).sort((a, b) => (a.rank - b.rank) || (b.win - a.win));
  const played = rows.reduce((s, r) => s + r.games, 0) / 2; // 경기마다 두 팀
  return { at: Date.now(), played, total: 10, rows };
}

function mount(app) {
  app.get('/api/ck/standings', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (cache && Date.now() - cache.at < KEEP_MS) return res.json(cache.data);
    try {
      if (!pending) pending = load().finally(() => { pending = null; });
      const data = await pending;
      cache = { at: Date.now(), data };
      res.json(data);
    } catch (e) {
      if (cache) return res.json(Object.assign({}, cache.data, { stale: true })); // 시트가 잠깐 안 되면 마지막 순위 그대로
      res.status(502).json({ error: '시트를 읽지 못했어요: ' + e.message });
    }
  });
}

module.exports = { mount };
