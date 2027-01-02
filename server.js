const express = require('express');
const path = require('path');
const { runCrawl } = require('./crawler');
const { getState, setState, deleteState, storeError, countSent } = require('./store');
const roulette = require('./roulette');
const watch = require('./watch');
const keepAwake = require('./keepawake');
const auth = require('./auth');
const audit = require('./audit');
const backup = require('./backup');
const push = require('./push');
const asdfc = require('./asdfc');
const sll = require('./sll');
const segu = require('./segu');
const lolTier = require('./lol-tier');
const lolBoard = require('./lol-board');
const lolBet = require('./lol-bet');
const tools = require('./tools');
const donations = require('./donations');
const diary = require('./diary');

const app = express();
const PORT = process.env.PORT || 3000;
const MAX_FILE_BYTES = 5 * 1024 * 1024;      // 파일 1개당 최대 5MB
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;   // 전체 첨부 합계 최대 100MB (Upstash 무료 한도 ~256MB 안쪽)
const MAX_FILE_COUNT = 50;
const CRAWL_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2시간마다 자동 갱신

const DEFAULT_META = {
  streamer: '이상호',
  boardUrl: 'https://www.sooplive.com/station/lshooooo/board',
  crawledAtLabel: '아직 크롤링 전입니다',
};

// 파일 업로드 경로는 base64로 인코딩된 파일이 들어오므로 본문 크기 제한을 넉넉히 둡니다.
// (파일 1개 최대 5MB -> base64로 약 6.7MB. Upstash 무료 플랜의 요청 크기 한도는 10MB)
// 이 파서를 전역 express.json()보다 먼저 등록해야 기본 100kb 제한에 안 걸립니다.
// 화면으로 보낸 크기도 주소마다 센다 (한 시간에 한 번 로그, store.js 의 [bandwidth]). 실제로는 Render 가 압축해서 이보다 작게 나간다.
app.use((req, res, next) => {
  const name = '화면 ' + req.path.split('/').slice(0, 3).join('/');
  res.on('finish', () => { const n = Number(res.getHeader('content-length')); if (n && res.statusCode === 200 && req.method !== 'HEAD') countSent(name, n); });
  next();
});
app.use('/api/files', express.json({ limit: '9mb' }));
app.use(express.json());
// 로그인 확인과 변경 기록은 정적 파일·API 보다 먼저
auth.mount(app);
audit.mount(app);
backup.mount(app);
app.use(express.static(path.join(__dirname, 'public')));

// SOOP 방송 화면용 Tampermonkey 스크립트 세 가지. 로그인한 매니저가 열면 그 사람 전용 열쇠를 넣어 내려준다.
//   /soop-search.user.js : 🔎 '채팅 참여 인원' 검색칸 (설치 안내 /soop-search.html)
//   /soop-watch.user.js  : ⭐ 주의 시청자 채팅 표시 (설치 안내 /soop-search.html?t=watch)
//   /soop-kick.user.js   : 👮 강퇴한 매니저 자동 확인 (설치 안내 /soop-search.html?t=kick)
// 주소가 .user.js 로 끝나서 Tampermonkey 가 설치 화면을 띄운다.
const SOOP_SCRIPT_LABEL = { 'soop-search.user.js': 'SOOP 검색칸 설치', 'soop-watch.user.js': 'SOOP 주의 시청자 표시 설치', 'soop-kick.user.js': 'SOOP 강퇴한 매니저 확인 설치' };
app.get(['/soop-search.user.js', '/soop-watch.user.js', '/soop-kick.user.js'], (req, res) => {
  const file = req.path.slice(1);
  const tpl = require('fs').readFileSync(path.join(__dirname, file), 'utf8');
  const host = req.get('host');
  const origin = (req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http') + '://' + host;
  const name = auth.who(req);
  const token = auth.enabled() ? auth.soopToken(name || '매니저') : '';
  const out = tpl
    .replace(/__ORIGIN__/g, origin)
    .replace(/__HOST__/g, host.split(':')[0])
    .replace(/__TOKEN__/g, token)
    .replace(/__NAME__/g, (name || '매니저').replace(/[\r\n]/g, ''));
  // 사람이 설치 버튼을 누른 것만 변경 기록에 (Tampermonkey 자동 업데이트(?k=열쇠)는 남기지 않음)
  if (name && !req.query.k) audit.record(name, SOOP_SCRIPT_LABEL[file], '열쇠 1년').catch(() => {});
  res.set('Cache-Control', 'no-store');
  res.type('text/javascript; charset=utf-8').send(out);
});

keepAwake.mount(app);
roulette.mount(app);
donations.mount(app); // 📒 후원 장부: 수집을 안 켜도 방송 중 후원을 항상 적어 둔다
watch.mount(app);
diary.mount(app); // 📒 방송 일지 · 타임라인
push.mount(app); // 🔔 방송 알림 (웹 푸시)
asdfc.mount(app); // ⚽ 숲뿌리그 선수 정보 (asdfc.kr 스쿼드 · 공식경기)
sll.mount(app); // 🎮 SLL 대회 정보 (SOOP e스포츠 GGGL)
segu.mount(app); // 🏆 쇠구컵 일정 · 대진 · 팀 (segucup.com)
lolTier.mount(app); // 🏆 이상호 롤 티어 · 최근 전적
lolBoard.mount(app); // 🏆 롤 점수판 (스트리머 점수 · 순위를 방송 화면에)
lolBet.mount(app); // ⚔️ 솔랭 내기 (팀 대 팀 결과표를 방송 화면에)
tools.mount(app); // 🧰 편의 도구: 같이 보는 채팅 투표

// 지금 돌고 있는 버전 (배포 확인용, /deploy-site 가 씀). Render 가 배포한 커밋을 RENDER_GIT_COMMIT 으로 넣어준다.
const STARTED_AT = Date.now();
app.get('/api/version', (req, res) => res.json({ commit: process.env.RENDER_GIT_COMMIT || '', startedAt: STARTED_AT }));

// 방송 참여 중 매니저만 따로 (작업실 화면이 5초마다 부른다). toolsRev 가 바뀌면 화면이 /api/tools 를 다시 받는다.
app.get('/api/managers', (req, res) => res.json({ ...watch.managers(), toolsRev: tools.rev() }));

app.get('/api/state', async (req, res) => {
  try { await sendState(res); }
  catch (e) { res.status(503).json({ error: '저장소를 읽지 못했어요: ' + e.message, storeError: storeError() || e.message }); }
});
async function sendState(res) {
  const sanctionRules = await loadSanctionRules(); // 메모장에서 옮겨오는 일이 있어서 memos 보다 먼저
  const [events, notices, unscheduled, memos, meta, files] = await Promise.all([
    getState('events', {}),
    getState('notices', []),
    getState('unscheduled', []),
    loadMemos(),
    getState('meta', DEFAULT_META),
    getState('files', []),
  ]);
  // files에는 이름/크기/날짜 같은 목록 정보만 있고, 파일 내용 자체는 따로 저장되어 있습니다
  // (20초마다 이 API를 부르기 때문에 파일 내용을 같이 보내면 안 됩니다).
  const patchNotes = await getState('patchNotes', { text: DEFAULT_PATCH_NOTES, updatedAt: 0 });
  const leagueScores = await getState('leagueScores', {});
  res.json({ events, notices, unscheduled, memos, meta, files, sanctionRules, patchNotes, leagueScores, managers: watch.managers(), storeError: storeError() });
}

// ---- 메모장 (여러 페이지) ----
// memos = [{ id, title, text }]  — 탭으로 나뉜 메모 페이지들.
// 예전 단일 메모('memo')가 있으면 첫 로딩 때 '매크로' 페이지로 옮겨줍니다.
const MAX_MEMO_PAGES = 12;
const MAX_MEMO_CHARS = 100000;
function newMemoId() { return 'm' + Date.now() + '-' + Math.random().toString(36).slice(2, 7); }
// 📝 메모장 같이 쓰기
// - 메모는 서버 메모리에도 들고 있는다 (2초마다 '바뀌었나?' 묻는 데 Redis 를 쓰지 않게). 백업 되돌리기 때 비운다.
// - 메모를 바꾸는 요청은 한 줄로 세워 차례로 처리한다 (동시에 저장하면 서로 덮어써서 방금 쓴 글이 사라지던 문제).
// - 저장할 때 '내가 고치기 시작한 원래 글(base)'을 같이 보내면, 그 사이 다른 사람이 고친 내용과 합친다 (mergeText).
let memoCache = null;
let memoQueue = Promise.resolve();
function memoLock(fn) { const p = memoQueue.then(fn, fn); memoQueue = p.catch(() => {}); return p; }
async function saveMemos(memos) { await setState('memos', memos); memoCache = memos; } // 저장이 된 뒤에만 메모리 값을 바꾼다
// 바뀐 곳 한 군데: a 의 [start, end) 를 ins 로 바꾸면 b
function diffRegion(a, b) {
  let p = 0; const n = Math.min(a.length, b.length);
  while (p < n && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  let q = 0;
  while (q < n - p && a.charCodeAt(a.length - 1 - q) === b.charCodeAt(b.length - 1 - q)) q++;
  return { start: p, end: a.length - q, ins: b.slice(p, b.length - q) };
}
// base 에서 mine(내 글)과 theirs(그 사이 서버에 저장된 글)로 갈라진 것을 합친다. 고친 곳이 겹치면 둘 다 남긴다 (지워지는 것보단 낫게).
function mergeText(base, mine, theirs) {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const m = diffRegion(base, mine), t = diffRegion(base, theirs);
  if (m.end <= t.start && !(m.start === t.start && m.end === t.end)) return base.slice(0, m.start) + m.ins + base.slice(m.end, t.start) + t.ins + base.slice(t.end);
  if (t.end <= m.start) return base.slice(0, t.start) + t.ins + base.slice(t.end, m.start) + m.ins + base.slice(m.end);
  const u0 = Math.min(m.start, t.start), u1 = Math.max(m.end, t.end);
  const mu = mine.slice(u0, mine.length - (base.length - u1)), tu = theirs.slice(u0, theirs.length - (base.length - u1));
  return base.slice(0, u0) + (mu === tu ? tu : tu + mu) + base.slice(u1);
}
// 지금 그 페이지에 글을 쓰는 사람 (페이지 id → { 이름: 마지막으로 친 때 })
const memoTyping = {};
function markTyping(id, name) { if (!name) return; (memoTyping[id] = memoTyping[id] || {})[name] = Date.now(); }
function typingOthers(id, me) {
  const m = memoTyping[id] || {}, now = Date.now();
  return Object.keys(m).filter((n) => n !== me && now - m[n] < 6000);
}
async function loadMemos() {
  if (memoCache) return memoCache;
  let memos = await getState('memos', null);
  if (Array.isArray(memos) && memos.length) return (memoCache = memos);
  const legacy = await getState('memo', '');
  memos = [
    { id: newMemoId(), title: '일정', text: '' },
    { id: newMemoId(), title: 'CK', text: '' },
    { id: newMemoId(), title: '매크로', text: typeof legacy === 'string' ? legacy : '' },
    { id: newMemoId(), title: '기타', text: '' },
  ];
  try { await saveMemos(memos); }
  catch (e) { console.error('[memo] 기본 메모장 저장 안 함:', e.message); } // 저장소를 못 읽은 때 — 다음에 다시 읽는다
  return memos;
}
// ---- 제재 기준 ----
// 제목 옆 '📋 제재 기준' 버튼으로 보는 글. 처음에는 메모장의 '제재 기준' 페이지를 그대로 옮겨온다.
async function loadSanctionRules() {
  const saved = await getState('sanctionRules', null);
  if (saved && typeof saved.text === 'string') return saved;
  const memos = await loadMemos();
  const page = memos.find((m) => /제재\s*기준/.test(m.title));
  const rules = { text: page ? page.text : '', updatedAt: Date.now() };
  try { await setState('sanctionRules', rules); }
  catch (e) { console.error('[sanction-rules] 저장 안 함:', e.message); return rules; } // 저장소를 못 읽은 때
  if (page && memos.length > 1) await memoLock(() => saveMemos(memos.filter((m) => m !== page)));
  return rules;
}

// ---- 패치 노트 ----
// 제목 옆 '📰 패치 노트' 버튼으로 보는 글. 처음엔 기본 내용으로 시작하고, 매니저가 고칠 수 있다.
const DEFAULT_PATCH_NOTES = [
  '📢 이상호 매니저 작업실 업데이트',
  '',
  '[1월 1일]',
  '- 🏆 롤 점수판 추가 (아래 링크 줄): 스트리머 이름을 넣으면 롤 솔랭 점수와 순위를 방송 화면에 띄워요 (1분마다 자동 · 계정 고르기 · 몇 등까지 보일지 정하기)',
  '- ⚔️ 솔랭 내기 탭: 두 팀(예: 3 대 3)의 승 · 패 · 점수를 시작을 누른 때부터 세어 표로 띄워요 (오른 점수 합계 · 이긴 판수 · 먼저 몇 승)',
  '- 🔎 시청자 검색 페이지 이름을 채팅 관리로 바꾸고 제재 기록 탭 추가: 강퇴 · 채금된 시청자의 그날 채팅과 앞뒤 채팅을 저절로 남겨요',
  '- 💬 채팅 저장을 2만 줄에서 30만 줄로 늘렸어요',
  '- 📅 달력 접기 (PC · 폰), ⚙ 설정 창 옮기기 · 크기 조절 (PC), 바로가기에 FC INFO 추가',
  '- 🔞 19세 방송 중 표시 추가, 폰에서 날짜 미정 일정의 추가 버튼이 칸 밖으로 나가던 문제 수정',
  '',
  '[12월 28일]',
  "- ⚙ 설정 버튼 추가 ('함께 편집 가능' 자리): 작업실에 보일 칸 · 위쪽 버튼 · 화면 효과(겨울 디자인 · 눈)를 골라서 켜고 끄기. 이 브라우저에만 적용되고, 숨겨도 내용은 지워지지 않아요",
  '- 📒 방송 일지 칸 추가 (달력 아래): 방송 시작 · 종료, 제목 변경, 최고 시청자, 🔥 채팅이 갑자기 많아진 때를 저절로 적어요',
  '- 📒 📌 지금 표시를 누르면 방송이 켜진 뒤 지난 시간(예: 3:24:10)이 적혀요. 내용을 적어 두면 나중에 다시보기에서 찾기 쉬워요',
  '- 🎰 후원 룰렛에 후원 장부 탭 추가: 수집을 켜지 않아도 방송 중 후원을 저절로 적어요 (최근 30일 · 최대 2만 줄)',
  '- 🎰 후원 장부에서 방송이나 시간을 골라 합계와 후원자를 보고, 그 후원으로 룰렛 명단 만들기 · CSV 받기',
  '- 🏆 티어 · 최근 전적 칸을 롤 / FC온라인 탭으로 나눴어요. FC온라인: 이상호 등급 · 선발 11명 · 최근 공식경기 · 스트리머 맞대결',
  '- 🚫 금지 단어: 채팅이나 ↕ 앞뒤를 누르면 그때 채팅방에서 오간 앞뒤 채팅이 보여요',
  '- 🚫 금지 단어: 강퇴·채금 기록 추가. 금지 단어를 친 시청자가 24시간 안에 강퇴나 채금이 되면 그 채팅과 걸린 단어를 저절로 남겨요 (채팅 기록이 2만 줄을 넘어 지워져도 남아요)',
  '- 📋 시청자 이름 옆 아이콘으로 닉네임(아이디) 한 번에 복사 (시청자 검색 · 주의 시청자 · 금지 단어)',
  '',
  '[12월 27일]',
  '- 🧰 편의 도구 칸 추가 (롤 티어 · 최근 전적 아래, ⧉ 띄워 보기 가능): 🧮 계산기 · 🗳️ 투표 · 🪜 사다리',
  '- 🗳️ 투표: 시청자가 채팅에 번호만 치면 저절로 세요 (한 아이디당 한 표, 다시 치면 나중 것으로 바뀜 · 항목 2~9개 · 제한 시간 · 매니저 모두 같이 보기)',
  '- 🪜 사다리: 이름과 결과를 적고 시작한 뒤 캐릭터를 누르면 내려가요 (2~20명 · 전체 결과 보기 · 결과 복사)',
  '- ⛶ 투표 · 사다리를 전체 화면으로 크게 보기 (Esc로 나가기)',
  '- 🏆 롤 티어 칸에 롤체 티어 추가: 티어 · 점수 · 평균 등수 · 최근 10경기 등수와 점수 변화 (롤은 협곡 지도, 롤체는 펭귄 그림으로 구별)',
  '- 🎰 룰렛 돌리기: 게임판 전체 화면 버튼 추가, 명단이 비어 있어도 게임판이 보여요',
  '- 🎮 SLL 칸은 대회가 끝나서 뺐어요',
  '',
  '[12월 24일]',
  '- 🎰 후원 룰렛의 룰렛 돌리기에 구슬 레이스 추가: ❄️ 눈꽃 핀볼 · 🌀 바람개비 언덕 · 🏺 항아리 계곡 (돌림판도 그대로 있어요)',
  '- 🎰 당첨 규칙 고르기: 🥇 먼저 도착하면 당첨 / 🐢 마지막에 도착하면 당첨. 확률은 돌림판과 똑같이 *숫자만큼이에요',
  '- 🎰 구슬 레이스 1 · 2 · 4배속 (굴러가는 중에도 바꿀 수 있어요)',
  '',
  '[12월 23일]',
  '- 🏆 롤 티어 · 최근 전적 칸 추가 (날짜 미정 일정 아래): 이상호93 · 신길동솔킬왕 두 계정의 티어 마크 · 점수 · 이번 시즌 승패',
  '- 🏆 최근 10판의 챔피언 · 승패 · KDA · CS · 시각 (처음엔 5판, 더 보기로 펼치기). 아이디를 누르면 딥롤 전적이 열려요',
  '- 🏆 10분마다 저절로 새로 받고, ⟳ 새로고침으로 바로 받기 (1분에 한 번). 방금 끝난 판이 없으면 딥롤에서 전적 갱신을 누른 뒤 ⟳ 를 눌러 주세요',
  '- 🏆 ⧉ 띄워 보기로 메모장처럼 따로 띄우기 (위쪽 띠로 옮기기 · ◢ 모서리로 크기 조절, 메모장과 같이 띄울 수 있어요)',
  '- 🔗 바로가기에서 딥롤 링크 빼기 (롤 티어 칸에서 바로 열려요)',
  '',
  '[12월 18일]',
  '- 🔌 SOOP 채팅 참여 인원 검색칸: 결과 줄 오른쪽 닉 · ID 버튼으로 닉네임 · 아이디 복사 (SOOP 메뉴는 안 떠요)',
  '- 🔌 SOOP 검색칸: 어두운 모드에서도 글자가 잘 보여요 (Tampermonkey 대시보드에서 업데이트 확인 후 방송 화면 새로고침)',
  "- ⭐ 주의 시청자: 줄에서 '저장 채팅 N줄' 표시 빼기 (💬 로 채팅 보기는 그대로)",
  '- 🔌 SOOP 채팅 참여 인원 창: 닉네임 · 아이디에 커서를 올리면 줄이 깜빡이던 문제 수정 (🤖 매크로 표시는 그대로, 이유 · 문구는 작업실 매니저 줄에서 보기)',
  '',
  '[12월 11일]',
  '- 🏆 찌공배 천상계 5파전 칸 (SLL 칸 아래 · 대회 정보 · 참가 선수 · 팀 · 경기 탭)',
  '- 🏆 찌공배 팀 · 경기 탭은 📊 서열정리 시트(구글 시트)를 15초마다 읽어 저절로 채워져요 (팀 · 풀리그 순위 · 경기 결과 · 결승 Bo3 · 우승 · MOM, 시트에서 고치면 여기에도 반영)',
  '- 🏆 찌공배 제목 줄 오른쪽 📊 서열정리 시트 버튼 (팀 구성 · 풀리그 승리 팀 입력)',
  '',
  '[12월 9일]',
  '- 🎮 SLL 칸 (숲뿌리그 칸 아래 · SOOP e스포츠 대회 페이지의 일정 · 대진 · 점수 · 참가팀을 3분마다 자동으로 받아요 · 이상호 팀은 초록, 맨 위에 다음 경기 · 추첨이 끝나면 팀 이름이, 경기가 끝나면 점수가 저절로 들어와요)',
  '- 🎮 SLL 참가팀 탭: 선수마다 딥롤에 등록된 프로 · 스트리머 이름(예: DDahyuk · 프로)과 솔랭 티어 · LP, 롤 아이디를 누르면 딥롤 전적 페이지',
  '',
  '[12월 7일]',
  '- ⚽ 숲뿌리그: 리그 결과 이미지의 공식 점수가 기본으로 들어가 있어요 (매니저가 넣은 스코어가 있으면 그게 먼저 · 순위 탭이 공식 승점표와 같게)',
  '- 🔤 글자 변환 창을 띄운 채로 메모장 쓰기',
  '',
  '[12월 5일]',
  '- ⚽ 숲뿌리그 2-3 TIER 칸 (12/6~9 조별예선 일차별 매치업 · 조 편성 · 순위 탭 · 경기 칸을 눌러 스코어를 넣으면 승·패와 조 순위(승 3 · 무 1 · 패 0)가 바로 바뀌어요)',
  '- ⚽ 선수 이름을 누르면 FC온라인 정보 창 (공식 등급 · 넥슨 순위 · 맞대결 랭킹(SSR) · 선발 11명 · 최근 공식경기 10판 · FC CREATOR RANK(asdfc.kr)와 넥슨 Open API 기록, 출처는 이름 옆 !)',
  '',
  '[12월 1일]',
  '- 🤖 매크로 돌리는 매니저 표시 (최근 채팅에서 채팅 공지 매크로·같은 문구 반복·명령어 자동 답변을 찾아 작업실 "방송 참여 중 매니저" 줄과 SOOP 채팅 참여 인원 창에 🤖 매크로 · 마우스를 올리면 이유·시각·문구 · 매크로를 끄면 15분 뒤 표시가 사라져요)',
  '',
  '[11월 30일]',
  '- 🔌 SOOP 채팅 참여 인원 검색칸 (닉네임·아이디로 찾고 누르면 SOOP 메뉴에서 바로 강퇴·채금 · 크롬 Tampermonkey로 각자 설치 · 시청자 검색 탭 "검색칸 설치하기")',
  '- ⭐ SOOP 채팅창 주의 시청자 표시 (주의 시청자가 채팅하면 그 줄에 노란 띠·⭐·메모 · 주의 시청자 탭 "주의 시청자 표시 설치하기")',
  '',
  '[11월 29일]',
  '- 📝 메모장: 가끔 맨 위로 튀던 문제, 치던 글자(예: "클로드"가 "클로"로)가 빠지던 문제 수정',
  '- 📝 ⧉ 띄워 보기 창 위치·크기 조절 (창 오른쪽 위 ⤡ 위치·크기로 켜고 끄기 · 위쪽 띠 끌어 옮기기 · ◢ 모서리로 크기 · 기본 위치로)',
  '- 🏆 대진 상세를 띄운 채로 메모장 쓰기 (대진 창은 메모장 옆으로 비켜요)',
  '- ⭐ 주의 시청자: 이름 옆에 가장 최근 제재(강퇴·채금)를 날짜·시각과 함께 표시',
  '- 📅 달력: 여러 날 일정 (일정 창의 "끝나는 날"로 기간 정하기 · 달력에 주황 띠로 이어서 표시 · 어느 날에서든 수정·삭제)',
  '- 🎨 달력: 일정 색 고르기 (일정 창에서 기본·빨강·파랑)',
  '',
  '[11월 28일]',
  '- 🔎 시청자 검색(참여자 검색 → 이름 변경): 지금 참여 중 + 들어왔다 나간·강퇴된 시청자 + 최근 7일 채팅 친 시청자까지, 입장·퇴장 시각과 채팅 수',
  '- ⭐ 주의 시청자: 참여 중/나감/강퇴 표시, 입장·퇴장·강퇴 알림, 채팅 1000줄 따로 저장, 브라우저 알림 켜기/끄기',
  '',
  '[11월 27일]',
  '- 📝 후원 룰렛: 전자비서 수집 (후원 후 30초 안에 친 첫 채팅을 "닉네임(종류 개수) : 채팅"으로 모으기)',
  '- 🏆 멸망전 대진표 (날짜 미정 일정 아래, 5분마다 자동 갱신 · 단계·조 선택)',
  '- 🏆 대진표: 경기 누르면 대진 상세(팀원·포지션) · 카드 접기 · 경기 시간에만 자동 갱신',
  '- 🎰 후원 룰렛: 1 명단 · 2 돌리기 · 3 전자비서 탭 · 후원 현황 접기 · 종류별/총 후원 개수',
  '- 📢 최근 방송 공지: 공지마다 더 보기/접기로 전체 내용 · ⟳ 새로고침은 제목 옆',
  '- 📢 공지 날짜는 올린 시각으로 · 원문 보기는 그 게시물로 바로 이동',
  '- 📰 패치 노트: 최근 2개만 보이고 나머지는 더 보기',
  '- 📰 그날 처음 접속하거나 새 버전으로 새로고침하면 패치 노트가 자동으로 떠요',
  '- 📰 패치 노트 창 오른쪽 위 ✕로 닫기',
  '- 📝 메모장: 폰은 화면 안에서 접기/펼치기',
  '- 📱 폰에서 달력 접기 (접어도 아래 이 달 일정 목록은 보여요)',
  '- 📝 메모장은 원래 자리(오른쪽 칸)에서 보거나 ⧉ 띄워 보기로 겹쳐 볼 수 있어요 (↙ 원래 자리로 돌아가기)',
  '',
  '[11월 23일]',
  '- 🔔 방송 알림 (패치 노트 옆, 기기마다 켜기 · 아이폰은 홈 화면에 추가 후)',
  '- 🚫 금지 단어 · 💬 시청자별 최근 채팅 (참여자 검색 페이지)',
  '- 🔄 업데이트되면 "새 버전이 있어요" 안내 · 홈 화면 앱은 오른쪽 아래 ⟳ 새로고침',
  '- 🏠 홈 화면 앱에서 룰렛·참여자 검색 → 오른쪽 아래 🏠로 작업실 돌아가기',
  '- 📱 폰에서 달력: 칸에는 일정 점, 달력 아래에 이 달 일정 목록',
  '',
  '[11월 14일]',
  '- 📰 패치 노트 (제재 기준 옆, 매니저가 수정 가능)',
  '- 📢 최근 방송 공지 접기/펼치기 (제목 누르기, 내 브라우저에 기억)',
  '- 🔤 글자 변환 (메모장 옆, 𝗚𝗘𝗡 같은 꾸민 글자 30가지 · 복사 · ☆ 즐겨찾기)',
  '',
  '[11월 12일]',
  '- 🔒 매니저 로그인 (이름 + 비밀번호, 30일 유지)',
  '- 📝 변경 기록 · 💾 매일 자동 백업 + 되돌리기 (작업실 아래 카드, 눌러서 펼치기)',
  '- 🔎 참여자 검색 · ⭐ 주의 시청자 (채팅하면 알림)',
  '- 🗓 달력 일정 메모가 제목 아래에 표시',
  '- 롤 월즈 경기 중 점수가 밀려 보이던 문제, 공지가 비던 문제 수정',
  '- 트래키파이 약관에 맞춰 제재 이력·순위·달력 방송 여부 기능 정리',
  '',
  '※ 열어 둔 화면은 새로고침(F5) 해주세요',
].join('\n');

// 매니저가 이미 저장한 패치 노트가 있으면 기본 내용이 안 보이므로, 새 날짜 묶음을 한 번만 맨 위에 끼워 넣는다.
// (한 번 넣은 묶음은 patchNotesAdded에 적어 두어, 매니저가 지워도 다시 넣지 않는다)
async function addPatchNoteSections() {
  const saved = await getState('patchNotes', null);
  const added = await getState('patchNotesAdded', []);
  if (!saved || typeof saved.text !== 'string') return;
  const lines = DEFAULT_PATCH_NOTES.split('\n');
  const sections = []; // [{ head, body }] 기본 내용의 날짜 묶음
  for (let i = 0; i < lines.length; i++) {
    if (!/^\[.+\]$/.test(lines[i])) continue;
    let j = i + 1;
    while (j < lines.length && lines[j] !== '') j++;
    sections.push({ head: lines[i], body: lines.slice(i, j).join('\n') });
  }
  const fresh = sections.filter((s) => !added.includes(s.head) && !saved.text.includes(s.head));
  const seen = sections.map((s) => s.head);
  const t = saved.text.split('\n');
  let changed = false;
  if (fresh.length) {
    const at = t.length > 1 && t[1] === '' ? 2 : 0; // 첫 줄 제목 아래
    t.splice(at, 0, ...fresh.map((s) => s.body + '\n').join('\n').split('\n'));
    changed = true;
    console.log('[patch-notes] 추가:', fresh.map((s) => s.head).join(', '));
  }

  // 이미 들어간 날짜 묶음에 나중에 줄이 더 생기면, 그 줄만 묶음 끝에 한 번 끼워 넣는다.
  // (넣은 줄은 patchNotesAddedLines에 적어 두어, 매니저가 지워도 다시 넣지 않는다.
  //  처음 한 번은 이 기능 전에 이미 있던 줄들을 '넣은 것'으로 쳐서 지운 줄이 되살아나지 않게 한다)
  const allLines = sections.flatMap((s) => s.body.split('\n').slice(1));
  let addedLines = await getState('patchNotesAddedLines', null);
  if (!Array.isArray(addedLines)) addedLines = allLines.filter((l) => !PATCH_LINES_AFTER_LINE_TRACKING.includes(l));
  for (const s of sections) {
    if (fresh.includes(s)) continue;
    const hi = t.indexOf(s.head);
    if (hi < 0) continue; // 매니저가 묶음째 지운 경우
    let end = hi + 1;
    while (end < t.length && t[end] !== '' && !/^\[.+\]$/.test(t[end])) end++;
    const missing = s.body.split('\n').slice(1).filter((l) => !addedLines.includes(l) && !t.includes(l));
    if (missing.length) { t.splice(end, 0, ...missing); changed = true; console.log('[patch-notes] 줄 추가:', s.head, missing.length + '줄'); }
  }
  if (changed) await setState('patchNotes', { text: t.join('\n'), updatedAt: Date.now() });
  if (allLines.some((l) => !addedLines.includes(l))) await setState('patchNotesAddedLines', [...new Set([...addedLines, ...allLines])]);
  if (seen.some((h) => !added.includes(h))) await setState('patchNotesAdded', [...new Set([...added, ...seen])]);
}
// 줄 단위로 챙기기 시작한 뒤에 새로 생긴 줄 (이 줄들만 처음 한 번 끼워 넣는다)
const PATCH_LINES_AFTER_LINE_TRACKING = [
  '- 🔤 글자 변환 (메모장 옆, 𝗚𝗘𝗡 같은 꾸민 글자 30가지 · 복사 · ☆ 즐겨찾기)',
];

app.post('/api/patch-notes', async (req, res) => {
  const { text } = req.body || {};
  if (typeof text !== 'string') return res.status(400).json({ error: '내용이 필요합니다' });
  if (text.length > MAX_MEMO_CHARS) return res.status(413).json({ error: '내용이 너무 깁니다' });
  const notes = { text, updatedAt: Date.now() };
  await setState('patchNotes', notes);
  res.json({ ok: true, patchNotes: notes });
});

app.post('/api/sanction-rules', async (req, res) => {
  const { text } = req.body || {};
  if (typeof text !== 'string') return res.status(400).json({ error: '내용이 필요합니다' });
  if (text.length > MAX_MEMO_CHARS) return res.status(413).json({ error: '내용이 너무 깁니다' });
  const rules = { text, updatedAt: Date.now() };
  await setState('sanctionRules', rules);
  res.json({ ok: true, sanctionRules: rules });
});

// ---- ⚽ 숲뿌리그 스코어 ----
// 작업실 숲뿌리그 칸에서 매니저가 넣는 경기 결과. leagueScores = { '2026-12-06|이상호|마빡': [2, 1] }
// 열쇠는 '경기 날짜|왼쪽 선수|오른쪽 선수'. a·b 를 비우면(null) 그 경기 스코어를 지운다.
// 조별: '날짜|왼쪽|오른쪽' · 토너먼트: 'ko|r16-1(…qf-1, sf-1, final)|왼쪽|오른쪽' (선수가 바뀌면 다른 열쇠라 예전 점수가 안 붙음)
const LEAGUE_KEY_RE = /^(\d{4}-\d{2}-\d{2}|ko\|(r16-[1-8]|qf-[1-4]|sf-[12]|final))\|[^|]{1,20}\|[^|]{1,20}$/;
app.post('/api/league-score', async (req, res) => {
  const { key, a, b, pa, pb, sets } = req.body || {};
  if (typeof key !== 'string' || !LEAGUE_KEY_RE.test(key)) return res.status(400).json({ error: '경기를 찾지 못했어요' });
  const scores = (await getState('leagueScores', {})) || {};
  if (a === null && b === null) { delete scores[key]; delete scores[key + '|sets']; }
  else {
    const ok = (n) => Number.isInteger(n) && n >= 0 && n <= 99;
    if (!ok(a) || !ok(b)) return res.status(400).json({ error: '스코어는 0~99 숫자로 넣어주세요' });
    scores[key] = [a, b];
    // 토너먼트에서 비기면 승부차기 점수도 (같으면 안 됨)
    if (key.startsWith('ko|') && a === b && pa != null && pb != null) {
      if (!ok(pa) || !ok(pb) || pa === pb) return res.status(400).json({ error: '승부차기 점수는 서로 다른 0~99 숫자로 넣어주세요' });
      scores[key] = [a, b, pa, pb];
    }
    // 토너먼트 다전제: 경기별 스코어 "3:2 · 2:1 · 3:3(4:3)"
    if (key.startsWith('ko|')) {
      if (typeof sets === 'string' && /^\d{1,2}:\d{1,2}(\(\d{1,2}:\d{1,2}\))?( · \d{1,2}:\d{1,2}(\(\d{1,2}:\d{1,2}\))?){0,6}$/.test(sets)) scores[key + '|sets'] = sets;
      else delete scores[key + '|sets'];
    }
  }
  await setState('leagueScores', scores);
  res.json({ ok: true, leagueScores: scores });
});

function cleanTitle(t) { return String(t == null ? '' : t).trim().slice(0, 20); }

app.post('/api/memos', (req, res) => memoLock(async () => {
  const title = cleanTitle((req.body || {}).title);
  if (!title) return res.status(400).json({ error: '페이지 이름을 입력해주세요' });
  const memos = await loadMemos();
  if (memos.length >= MAX_MEMO_PAGES) return res.status(400).json({ error: '페이지는 최대 ' + MAX_MEMO_PAGES + '개까지 만들 수 있어요' });
  const page = { id: newMemoId(), title, text: '', rev: 0 };
  memos.push(page);
  await saveMemos(memos);
  res.json({ ok: true, memos, id: page.id });
}));

// 페이지(탭) 순서 바꾸기. ids 에 없는 페이지(그 사이 다른 사람이 추가한 것 등)는 뒤에 그대로 둔다.
app.post('/api/memo-order', (req, res) => memoLock(async () => {
  const ids = Array.isArray((req.body || {}).ids) ? req.body.ids.map(String) : null;
  if (!ids) return res.status(400).json({ error: '순서 정보가 필요합니다' });
  const memos = await loadMemos();
  const rank = (m) => { const i = ids.indexOf(m.id); return i < 0 ? ids.length : i; };
  const next = memos.map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i).map((x) => x.m);
  await saveMemos(next);
  res.json({ ok: true, memos: next });
}));

// 같이 쓰기: 메모장을 보고 있는 화면이 2초마다 묻는다. rev(고친 횟수)가 같으면 글은 안 보낸다.
// typing=1 이면 이 사람이 지금 치고 있다고 표시. writers = 지금 같이 쓰고 있는 다른 사람 이름.
app.get('/api/memo/:id', async (req, res) => {
  const memos = await loadMemos();
  const page = memos.find((m) => m.id === req.params.id);
  if (!page) return res.status(404).json({ error: '해당 페이지를 찾을 수 없습니다' });
  const me = auth.who(req);
  if (req.query.typing === '1') markTyping(page.id, me);
  const rev = page.rev || 0, writers = typingOthers(page.id, me);
  if (String(rev) === String(req.query.rev)) return res.json({ same: true, rev, writers });
  res.json({ rev, text: page.text, writers });
});

// 한 페이지의 내용 또는 이름만 수정 (다른 사람이 쓰는 다른 페이지는 건드리지 않음)
// text 와 함께 base(고치기 시작한 원래 글)를 보내면 그 사이 다른 사람이 고친 내용과 합쳐서 저장하고,
// 합친 결과가 보낸 글과 다르면 text 로 돌려준다 (같으면 rev 만).
app.post('/api/memos/:id', (req, res) => memoLock(async () => {
  const { id } = req.params;
  const { text, title, base } = req.body || {};
  const memos = await loadMemos();
  const page = memos.find((m) => m.id === id);
  if (!page) return res.status(404).json({ error: '해당 페이지를 찾을 수 없습니다' });
  let merged = null;
  if (typeof text === 'string') {
    const next = typeof base === 'string' && base !== page.text ? mergeText(base, text, page.text) : text;
    if (next.length > MAX_MEMO_CHARS) return res.status(413).json({ error: '메모가 너무 깁니다' });
    if (next !== page.text) { page.text = next; page.rev = (page.rev || 0) + 1; }
    if (next !== text) merged = next;
    markTyping(page.id, auth.who(req));
  }
  if (title !== undefined) {
    const t = cleanTitle(title);
    if (!t) return res.status(400).json({ error: '페이지 이름을 입력해주세요' });
    page.title = t;
  }
  await saveMemos(memos);
  if (typeof text === 'string' && title === undefined) return res.json(merged === null ? { ok: true, rev: page.rev || 0 } : { ok: true, rev: page.rev || 0, text: merged });
  res.json({ ok: true, memos });
}));

app.delete('/api/memos/:id', (req, res) => memoLock(async () => {
  const { id } = req.params;
  const memos = await loadMemos();
  if (memos.length <= 1) return res.status(400).json({ error: '마지막 페이지는 삭제할 수 없어요' });
  const next = memos.filter((m) => m.id !== id);
  await saveMemos(next);
  res.json({ ok: true, memos: next });
}));

// 날짜가 아직 정해지지 않은 일정(TBD) 목록
app.post('/api/unscheduled', async (req, res) => {
  const { id, title, memo } = req.body || {};
  if (!title || !String(title).trim()) {
    return res.status(400).json({ error: 'title은 필수입니다' });
  }
  const list = await getState('unscheduled', []);
  if (id) {
    let found = false;
    const updated = list.map((item) => {
      if (item.id === id) { found = true; return { ...item, title: title.trim(), memo: (memo || '').trim() }; }
      return item;
    });
    if (!found) return res.status(404).json({ error: '해당 항목을 찾을 수 없습니다' });
    await setState('unscheduled', updated);
    return res.json({ ok: true, unscheduled: updated });
  }
  const newId = 'u' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  list.push({ id: newId, title: title.trim(), memo: (memo || '').trim(), createdAt: Date.now() });
  await setState('unscheduled', list);
  res.json({ ok: true, unscheduled: list });
});

app.delete('/api/unscheduled/:id', async (req, res) => {
  const { id } = req.params;
  const list = await getState('unscheduled', []);
  const next = list.filter((item) => item.id !== id);
  await setState('unscheduled', next);
  res.json({ ok: true, unscheduled: next });
});

// 날짜 미정 항목에 날짜를 정해서 캘린더 일정으로 옮기기
app.post('/api/unscheduled/:id/schedule', async (req, res) => {
  const { id } = req.params;
  const { dateKey, time } = req.body || {};
  if (!dateKey) return res.status(400).json({ error: 'dateKey는 필수입니다' });
  const list = await getState('unscheduled', []);
  const item = list.find((x) => x.id === id);
  if (!item) return res.status(404).json({ error: '해당 항목을 찾을 수 없습니다' });

  const events = await getState('events', {});
  if (!events[dateKey]) events[dateKey] = [];
  const newId = 'ev' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  events[dateKey].push({ id: newId, time: time || '', title: item.title, memo: item.memo || '' });
  events[dateKey].sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
  await setState('events', events);

  const next = list.filter((x) => x.id !== id);
  await setState('unscheduled', next);

  res.json({ ok: true, events, unscheduled: next });
});

// 여러 날 일정: 시작 날짜(dateKey) 칸에 끝나는 날(end)을 붙여 한 개로 저장한다. 화면이 시작~끝 날짜 칸마다 펼쳐 보여준다.
const EVENT_MAX_DAYS = 62;
function eventEnd(dateKey, end) {
  if (!end || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end <= dateKey) return ''; // 하루짜리
  const days = (Date.parse(end + 'T00:00:00Z') - Date.parse(dateKey + 'T00:00:00Z')) / 86400000;
  if (!(days > 0)) return '';
  if (days >= EVENT_MAX_DAYS) throw new Error(`여러 날 일정은 ${EVENT_MAX_DAYS}일까지 정할 수 있어요`);
  return end;
}

app.post('/api/events', async (req, res) => {
  const { dateKey, id, time, title, memo } = req.body || {};
  if (!dateKey || !title || !String(title).trim()) {
    return res.status(400).json({ error: 'dateKey, title은 필수입니다' });
  }
  let end;
  try { end = eventEnd(dateKey, req.body.end); } catch (e) { return res.status(400).json({ error: e.message }); }
  const events = await getState('events', {});
  if (!events[dateKey]) events[dateKey] = [];
  // 일정 색: 기본(초록, 여러 날 일정은 주황) · 빨강 · 파랑
  const color = ['red', 'blue'].includes(req.body.color) ? req.body.color : '';
  const fields = (e) => {
    const out = { ...e, time: time || '', title: title.trim(), memo: (memo || '').trim() };
    if (end) out.end = end; else delete out.end;
    if (color) out.color = color; else delete out.color;
    return out;
  };
  if (id) {
    let found = false;
    events[dateKey] = events[dateKey].map((e) => {
      if (e.id === id) { found = true; return fields(e); }
      return e;
    });
    if (!found) return res.status(404).json({ error: '해당 일정을 찾을 수 없습니다' });
  } else {
    const newId = 'ev' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    events[dateKey].push(fields({ id: newId }));
  }
  events[dateKey].sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
  await setState('events', events);
  res.json({ ok: true, events });
});

app.delete('/api/events/:dateKey/:id', async (req, res) => {
  const { dateKey, id } = req.params;
  const events = await getState('events', {});
  if (events[dateKey]) {
    events[dateKey] = events[dateKey].filter((e) => e.id !== id);
    if (!events[dateKey].length) delete events[dateKey];
  }
  await setState('events', events);
  res.json({ ok: true, events });
});

// ---- 첨부 파일 ----
const FILE_ID_RE = /^f[A-Za-z0-9-]+$/;

app.post('/api/files', async (req, res) => {
  try {
    const { name, type, data } = req.body || {};
    if (!name || typeof data !== 'string' || !data) {
      return res.status(400).json({ error: '파일 이름과 내용이 필요합니다' });
    }
    const buf = Buffer.from(data, 'base64');
    if (buf.length === 0) return res.status(400).json({ error: '빈 파일은 올릴 수 없습니다' });
    if (buf.length > MAX_FILE_BYTES) {
      return res.status(413).json({ error: '파일이 너무 큽니다 (최대 5MB)' });
    }
    const list = await getState('files', []);
    if (list.length >= MAX_FILE_COUNT) {
      return res.status(400).json({ error: '첨부 파일은 최대 ' + MAX_FILE_COUNT + '개까지 올릴 수 있어요. 안 쓰는 파일을 먼저 삭제해주세요.' });
    }
    const total = list.reduce((sum, f) => sum + (f.size || 0), 0);
    if (total + buf.length > MAX_TOTAL_BYTES) {
      return res.status(400).json({ error: '저장 공간이 부족합니다. 안 쓰는 파일을 먼저 삭제해주세요.' });
    }
    const id = 'f' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    await setState('file_' + id, { data });
    const meta = {
      id,
      name: String(name).slice(0, 200),
      type: String(type || 'application/octet-stream').slice(0, 100),
      size: buf.length,
      uploadedAt: Date.now(),
    };
    list.push(meta);
    await setState('files', list);
    res.json({ ok: true, files: list });
  } catch (e) {
    console.error('[files] 업로드 실패:', e.message);
    res.status(500).json({ error: '업로드에 실패했습니다: ' + e.message });
  }
});

app.get('/api/files/:id', async (req, res) => {
  const { id } = req.params;
  if (!FILE_ID_RE.test(id)) return res.status(400).json({ error: '잘못된 파일 id' });
  const list = await getState('files', []);
  const meta = list.find((f) => f.id === id);
  if (!meta) return res.status(404).json({ error: '파일을 찾을 수 없습니다' });
  const stored = await getState('file_' + id, null);
  if (!stored || !stored.data) return res.status(404).json({ error: '파일 내용을 찾을 수 없습니다' });
  const buf = Buffer.from(stored.data, 'base64');
  res.setHeader('Content-Type', meta.type || 'application/octet-stream');
  res.setHeader('Content-Length', buf.length);
  res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(meta.name));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buf);
});

app.delete('/api/files/:id', async (req, res) => {
  const { id } = req.params;
  if (!FILE_ID_RE.test(id)) return res.status(400).json({ error: '잘못된 파일 id' });
  const list = await getState('files', []);
  const next = list.filter((f) => f.id !== id);
  await setState('files', next);
  await deleteState('file_' + id);
  res.json({ ok: true, files: next });
});

let crawling = false;

async function doCrawl(reason) {
  if (crawling) return { skipped: true };
  crawling = true;
  try {
    let result;
    try {
      const r = await runCrawl();
      // 0개를 가져오면(게시판이 덜 그려진 경우 등) 기존 공지를 지우지 않고 그대로 둔다
      if (!r.notices.length) throw new Error('공지를 0개 가져와서 기존 공지를 그대로 둡니다');
      await setState('notices', r.notices);
      await setState('meta', r.meta);
      console.log(`[crawler] (${reason}) 공지 ${r.notices.length}개 갱신 - ${r.meta.crawledAtLabel}`);
      result = { ok: true, count: r.notices.length, meta: r.meta };
    } catch (e) {
      console.error(`[crawler] (${reason}) 실패:`, e.message);
      result = { ok: false, error: e.message };
    }
    return result;
  } finally {
    crawling = false;
  }
}

app.post('/api/refresh', async (req, res) => {
  if (crawling) return res.status(429).json({ error: '이미 크롤링 중입니다. 잠시 후 다시 시도해주세요.' });
  const result = await doCrawl('수동 새로고침');
  if (result.ok) res.json(result);
  else res.status(500).json(result);
});

process.on('unhandledRejection', (e) => console.error('[server] 처리 안 된 오류 (서버는 계속):', e && e.message ? e.message : e));

app.listen(PORT, () => {
  console.log('==========================================');
  console.log(' 이상호 방송 일정 서버 실행 중');
  console.log(' http://localhost:' + PORT);
  console.log(' 이 창을 닫으면 서버가 멈춥니다. (로컬 실행 시)');
  console.log('==========================================');
  roulette.resume().catch((e) => console.error('[roulette] 복구 실패:', e.message));
  donations.resume();
  diary.resume();
  lolBet.resume().catch((e) => console.error('[lol-bet] 복구 실패:', e.message)); // 내기 중이었으면 이어서
  watch.onExit(roulette.saveNow); // 서버가 꺼질 때 룰렛도 바로 저장
  // 투표는 채팅 기록으로 다시 세므로 채팅 기록을 읽은 다음에
  watch.resume().catch((e) => console.error('[watch] 복구 실패:', e.message)).then(() => tools.resume()).catch((e) => console.error('[tools] 복구 실패:', e.message));
  lolTier.get(); // 첫 화면부터 티어가 보이게 미리 받아 둔다
  backup.start({ onRestore: () => { memoCache = null; watch.reloadWatchlist(); } });
  // 트래키파이 약관(무단 수집·복제 금지)에 맞춰, 예전에 받아 저장해 둔 트래키파이 데이터를 지운다.
  // 롤 월즈가 끝나서 월즈 일정·결과(worlds)도 지운다.
  for (const k of ['sanctions', 'channelCounts', 'userSummaries', 'broadcasts', 'worlds']) deleteState(k).catch(() => {});
  addPatchNoteSections().catch((e) => console.error('[patch-notes] 추가 실패:', e.message));
  doCrawl('시작 시 초기 크롤링');
  setInterval(() => doCrawl('정기 자동 갱신'), CRAWL_INTERVAL_MS);
});
