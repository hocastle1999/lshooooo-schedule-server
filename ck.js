// ck.js — 🏆 찌공배 천상계 5파전(서열정리 CK) 시트 읽기 (작업실 찌공배 칸 팀 · 경기 탭이 씀)
//
// 매니저가 구글 시트(찌공배 천상계 5파전 · 서열정리 CK 시트, 링크가 있는 사람 보기)에서 팀 · 대진 · 승리 팀을 고르면
// 시트 수식이 순위표를 채운다. 여기서는 그 시트를 공개 CSV(export)로 받아 넘긴다:
//   팀 구성!A5:G9 (사다리 순서, 팀 이름 = 정글, TOP~SUP) · 풀리그!A5:E14 (라운드, 경기, 팀 A, 팀 B, 승리 팀)
//   풀리그!A19:F23 (순위표) · 결승!A4:D17 (1·2위, 경기별 진영 · 승리 팀, 세트 스코어, 우승, MOM)
// 시트를 다시 묻는 건 4초에 한 번까지 (작업실은 15초마다 물음).

const SHEET_ID = '1oXRaBy5O69SY0gDgZGNAO6uhoUSrK63V84dFM0efwQs';
const KEEP_MS = 4000;
let cache = null; // { at, data }
let pending = null;

// 탭 번호(gid). export CSV 는 보이는 값 그대로라 gviz 처럼 글자 · 숫자가 섞인 칸이 비는 일이 없다.
const GID = { '팀 구성': 1, '풀리그': 2, '결승': 3 };
function csvUrl(sheet, range) {
  return 'https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/export?format=csv&gid=' + GID[sheet] + '&range=' + range;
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

const cell = (rows, r, c) => ((rows[r] || [])[c] || '').trim();

async function load() {
  const [rank, teams, games, fin] = await Promise.all([
    getCsv('풀리그', 'A19:F23'), getCsv('팀 구성', 'A5:G9'), getCsv('풀리그', 'A5:E14'), getCsv('결승', 'A4:D17'),
  ]);
  const members = {};
  const teamList = [];
  for (let i = 0; i < 5; i++) { // 사다리 순서대로
    const name = cell(teams, i, 1); // A칸 = 사다리 순서(늘 있어서 빈 줄이 빠지지 않음), B칸 = 팀 이름
    if (!name) continue;
    const m = [2, 3, 4, 5, 6].map((c) => cell(teams, i, c)); // [TOP, JG, MID, AD, SUP]
    members[name] = m;
    teamList.push({ order: i + 1, name, members: m });
  }
  const gameList = [];
  for (let i = 0; i < 10; i++) {
    gameList.push({ round: +cell(games, i, 0) || 0, no: +cell(games, i, 1) || i + 1, a: cell(games, i, 2), b: cell(games, i, 3), win: cell(games, i, 4) });
  }
  // 결승!A4:D17 → 줄 0·1 = 1·2위, 줄 4~6 = 1~3경기, 줄 9·10 = 세트 스코어, 줄 12 = 우승, 줄 13 = MOM
  const final = {
    top: [cell(fin, 0, 1), cell(fin, 1, 1)],
    games: [4, 5, 6].map((r) => ({ blue: cell(fin, r, 1), red: cell(fin, r, 2), win: cell(fin, r, 3) })),
    score: [9, 10].map((r) => ({ team: cell(fin, r, 0), n: +cell(fin, r, 1) || 0 })),
    champ: cell(fin, 12, 1), mom: cell(fin, 13, 1),
  };
  const rows = rank.filter((r) => r[0]).map((r) => ({
    team: r[0], games: +r[1] || 0, win: +r[2] || 0, loss: +r[3] || 0, h2h: +r[4] || 0, rank: +r[5] || 0,
    members: members[r[0]] || [],
  })).sort((a, b) => (a.rank - b.rank) || (b.win - a.win));
  const played = rows.reduce((s, r) => s + r.games, 0) / 2; // 경기마다 두 팀
  return { at: Date.now(), played, total: 10, rows, teams: teamList, games: gameList, final };
}

function mount(app) {
  app.get('/api/ck/standings', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    // ?fresh=1 (⟳ 새로 고침 버튼): 기억해 둔 걸 건너뛰고 시트를 바로 다시 읽는다 (1초 안에 또 누르면 방금 읽은 것)
    const keep = req.query.fresh ? 1000 : KEEP_MS;
    if (cache && Date.now() - cache.at < keep) return res.json(cache.data);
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
