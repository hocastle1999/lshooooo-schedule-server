// watch.js — 지금 방송에 들어와 있는 참여자 확인
//   - 참여자 중 최근 제재 이력이 많은 사람 (제재 이력 참여자 페이지)
//   - 참여자 중 매니저 (작업실 오른쪽 위 "방송 중 매니저")
//
// 채팅 감시 시스템(soop-chat-monitor)과 같은 방식으로 두 가지 데이터를 합친다.
//   1) 참여자 목록: 채팅방에 들어가면 채팅 서버가 지금 들어와 있는 (로그인한) 참여자
//      전체 목록을 svc 4 로 보내주고, 이후 입장/퇴장도 svc 4 로 알려준다.
//      각 참여자에 붙어 오는 flag 의 256 비트가 매니저 표시다.
//   2) 제재 이력: 트래키파이(trackify.kr)에 공개된 이 방송의 강퇴·채금 기록.
//      최근 90일치를 받아 store 에 저장해 두고, 15분마다 새 기록만 이어받는다.
//
// 서버가 켜져 있는 동안 항상 채팅방에 붙어 있는다. 방송이 꺼져 있으면 1분마다 다시
// 확인하다가 방송이 켜지면 자동으로 들어간다. 그래서 서버가 잠들지 않게 한다 (keepawake.js).

const { isKickReason, SoopChat } = require('./soop-chat');
const { getState, setState, deleteState, mustGetState, listAppend, listAll, listAllBig, hashAllBig, listReplace, hashSet, hashDel, hashAll } = require('./store');
const keepAwake = require('./keepawake');
const push = require('./push');

const STREAMER = 'lshooooo';
const SANCTIONS_KEY = 'sanctions';
const KEEP_DAYS = 90; // 1·2페이지와 🔍 라벨이 보는 기간
// 저장은 트래키파이에 남아 있는 기록 시작 무렵부터 전부 한다 (3페이지 '전체 기간' 순위용).
const STORE_FROM = '2025-01-01';
const SYNC_EVERY_MS = 15 * 60 * 1000;
const FLAG_MANAGER = 1 << 8;
const FLAG_FANCLUB = 1 << 5;
const FLAG_TOPFAN = 1 << 15; // 열혈팬
const FLAG_SUBSCRIBER = 1 << 28;
const flag1 = (flag) => Number(String(flag || '').split('|')[0]) || 0;

let chat = null;
const INST = Math.random().toString(36).slice(2, 6); // 이 서버 표시 (재시작하면 화면이 새로 받게)
let chatStatus = { state: 'connecting', message: '연결 준비 중', title: '' };
let connectedAt = 0;
// 채팅 서버가 주는 아이디 그대로("abc(2)" = 같은 아이디의 두 번째 접속) → { id, nick, manager, joinedAt }
const viewers = new Map();
// 아이디 → 지금 닉네임. 트래키파이 기록에는 제재받을 때의 닉네임이 남아 있어서, 그 뒤 닉네임을 바꾼 사람은
// 채팅방 참여자 목록에서 본 닉네임으로 보여준다 (서버가 켜져 있는 동안 본 사람만).
const nickNow = new Map();
// 아이디는 안 바뀌니까 아이디 기준으로: 최신 닉네임 + 바로 직전 닉네임 하나.
//   최신 = 채팅방에서 본 지금 닉네임, 못 봤으면 가장 최근 제재 기록의 닉네임
//   직전 = 그 아이디의 제재 기록을 최신순으로 볼 때 처음 나오는 다른 닉네임 (extra 는 기록 밖에서 알게 된 닉네임들)
function nickInfo(id, ...extra) {
  const items = byUser.get(id) || [];
  const latest = nickNow.get(id) || (items[0] && items[0][1]) || extra.find(Boolean) || id;
  let prev = '';
  // 트래키파이가 닉네임 자리에 아이디를 넣어 둔 경우가 있어서, 아이디와 같은 값은 닉네임으로 치지 않는다
  for (const it of items) if (it[1] && it[1] !== latest && it[1] !== id) { prev = it[1]; break; }
  if (!prev) prev = extra.find((n) => n && n !== latest && n !== id) || '';
  return { nick: latest, prev };
}

let sanctions = { syncedAt: 0, items: [], complete: false }; // items: [userId, nick, type(K|M), createdAt(KST), actorNick] (최신순)
// complete: STORE_FROM 까지 예전 기록을 다 받았는지
let byUser = new Map(); // userId → items (최신순)
let syncing = false;
let syncError = '';
let loading = null;

const normId = (id) => String(id || '').replace(/\(\d+\)$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isManager = (flag) => (Number(String(flag || '').split('|')[0]) & FLAG_MANAGER) !== 0;

// 트래키파이 시각은 한국 시간 "YYYY-MM-DDTHH:mm:ss" 라서 같은 형식으로 비교한다.
function kstString(offsetDays = 0) {
  return new Date(Date.now() + 9 * 3600 * 1000 + offsetDays * 86400 * 1000).toISOString().slice(0, 19);
}

// ---- 제재 이력 ----

// 저장 형식: 기록이 수만 건이라 JSON 배열 대신 '탭으로 나눈 줄' 하나의 문자열로 저장해서 크기를 줄인다.
// (Upstash 무료 플랜은 한 번에 저장할 수 있는 크기에 한도가 있다)
function packRows(items) {
  return items.map((it) => it.map((v) => String(v).replace(/[\t\n]/g, ' ')).join('\t')).join('\n');
}
function unpackRows(text) {
  return text ? text.split('\n').map((line) => line.split('\t')) : [];
}
async function saveSanctions() {
  await setState(SANCTIONS_KEY, { syncedAt: sanctions.syncedAt, complete: Boolean(sanctions.complete), rows: packRows(sanctions.items) });
}

// 한 사람의 이상호 방송 제재를 기간별로 (7일·30일·90일·전체). 🔍 창에서 바깥 화면 숫자와 맞춰 보라고.
function channelPeriods(id) {
  const items = byUser.get(id) || [];
  const out = {};
  for (const [key, since] of [['7', kstString(-7)], ['30', kstString(-30)], ['90', kstString(-90)], ['all', STORE_FROM]]) {
    let k = 0, m = 0;
    for (const it of items) { if (it[3] < since) break; if (it[2] === 'K') k++; else m++; }
    out[key] = { total: k + m, kicks: k, mutes: m };
  }
  return out;
}

// 최신순 목록에서 since 이후 개수
function countSince(items, since) {
  let n = 0;
  for (const it of items) { if (it[3] < since) break; n++; }
  return n;
}

function rebuildIndex() {
  byUser = new Map();
  for (const it of sanctions.items) {
    let list = byUser.get(it[0]);
    if (!list) byUser.set(it[0], (list = []));
    list.push(it);
  }
}

// ---- 트래키파이 요청 줄 세우기 ----
// 짧은 시간에 여러 번 요청하면 "요청이 너무 많습니다(429)"로 막혀서, 모든 요청을 한 줄로 세워
// 1.1초 간격으로 하나씩 보낸다. 사람이 직접 누른 🔍 조회는 줄 맨 앞에 끼워 넣는다.
const TK_GAP_MS = 1100;
const tkQueue = [];
let tkBusy = false;
// 트래키파이가 접속을 막아서(2026-11-12, 403) 트래키파이 요청은 모두 끈다.
// 저장해 둔 제재 기록(그때까지)은 참여자 검색의 제재 수·이전 닉네임 표시에만 쓴다.
const TRACKIFY_OFF = true;
function tkFetch(url, { urgent = false } = {}) {
  if (TRACKIFY_OFF) return Promise.reject(new Error('트래키파이 요청은 꺼져 있어요'));
  return new Promise((resolve, reject) => {
    const job = { url, resolve, reject, tries: 0 };
    if (urgent) tkQueue.unshift(job); else tkQueue.push(job);
    tkPump();
  });
}
// 트래키파이가 403(접속 거부)을 주면 우회하지 않고 6시간 동안 요청을 완전히 멈춘다.
// 그동안은 저장해 둔 기록으로만 보여준다.
const TK_BLOCK_MS = 6 * 3600 * 1000;
let tkBlockedUntil = 0;
async function tkPump() {
  if (tkBusy) return;
  const job = tkQueue.shift();
  if (!job) return;
  if (Date.now() < tkBlockedUntil) {
    job.reject(new Error('트래키파이가 이 서버의 접속을 막아서(403) 잠시 쉬는 중이에요'));
    return tkPump();
  }
  tkBusy = true;
  let wait = TK_GAP_MS;
  try {
    const res = await fetch(job.url, { headers: { 'User-Agent': 'Mozilla/5.0 lshooooo-schedule' }, signal: AbortSignal.timeout(20000) });
    if (res.status === 403) {
      tkBlockedUntil = Date.now() + TK_BLOCK_MS;
      console.log('[watch] 트래키파이 403 → 6시간 동안 트래키파이 요청을 멈춥니다');
      job.reject(new Error('트래키파이가 이 서버의 접속을 막아서(403) 잠시 쉬는 중이에요'));
    } else if (res.status === 429 && job.tries++ < 4) {
      tkQueue.unshift(job); // 잠깐 쉬었다가 같은 요청을 다시
      wait = 3000;
    } else if (!res.ok) {
      job.reject(new Error('HTTP ' + res.status));
    } else {
      job.resolve(await res.json());
    }
  } catch (e) {
    job.reject(e);
  }
  setTimeout(() => { tkBusy = false; tkPump(); }, wait);
}

async function fetchPage(from, to, cursor, urgent = false) {
  const url =
    `https://www.trackify.kr/api/v1/p/soop/streamer/${STREAMER}/sanctions?from=${from}&to=${to}&size=100` +
    (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
  for (let attempt = 1; ; attempt++) {
    try {
      return await tkFetch(url, { urgent });
    } catch (e) {
      if (attempt >= 3) throw e;
      await sleep(3000 * attempt);
    }
  }
}

const toRow = (it) => [normId(it.userId), it.userNick || '', it.type === 'K' ? 'K' : 'M', it.createdAt || '', it.actorUserNick || ''];
const rowKey = (it) => it[2] + '|' + it[0] + '|' + it[3];

// 새로 받은 기록을 합친다 (같은 제재는 한 번만). 합친 개수를 돌려준다.
function mergeRows(rows) {
  const seen = new Set(sanctions.items.map(rowKey));
  const items = sanctions.items.slice();
  let added = 0;
  for (const r of rows) {
    if (!r[0] || seen.has(rowKey(r))) continue;
    seen.add(rowKey(r));
    items.push(r);
    added++;
  }
  if (added) {
    items.sort((a, b) => (a[3] < b[3] ? 1 : a[3] > b[3] ? -1 : 0));
    sanctions = { ...sanctions, items };
    rebuildIndex();
  }
  return added;
}

// 최신 기록부터 받다가 이미 가진 기록만 나오면 멈춘다. 처음이면 끝까지 다 받는다.
async function syncSanctions() {
  if (syncing) return;
  syncing = true;
  try {
    const seen = new Set(sanctions.items.map(rowKey));
    const rows = [];
    let cursor = '';
    let dupPages = 0;
    let reachedEnd = false;
    for (let page = 1; page <= 3000; page++) {
      const json = await fetchPage(STORE_FROM, kstString(1).slice(0, 10), cursor);
      let newHere = 0;
      for (const it of json.items || []) {
        const row = toRow(it);
        if (!row[0] || seen.has(rowKey(row))) continue;
        seen.add(rowKey(row));
        rows.push(row);
        newHere++;
      }
      dupPages = newHere === 0 ? dupPages + 1 : 0;
      if (!json.hasMore || !json.nextCursor) { reachedEnd = true; break; }
      if (dupPages >= 2) break;
      cursor = json.nextCursor;
    }
    const added = mergeRows(rows);
    // 끝까지 받았다면 STORE_FROM 부터 지금까지 빠짐없이 가진 것
    sanctions = { ...sanctions, syncedAt: Date.now(), complete: sanctions.complete || reachedEnd };
    syncError = '';
    await saveSanctions();
    console.log(`[watch] 제재 기록 +${added}건 (저장 ${sanctions.items.length}건)`);
  } catch (e) {
    syncError = '새 제재 기록을 받지 못했어요 (저장해 둔 기록으로 보여줘요): ' + e.message;
    console.error('[watch]', syncError);
  } finally {
    syncing = false;
  }
  backfillSanctions();
}

// 예전에 90일치만 받아 두던 저장소를 STORE_FROM 까지 채운다. 중간에 끊겨도 다음에 이어서 받는다.
let backfilling = false;
async function backfillSanctions() {
  if (backfilling || sanctions.complete || !sanctions.items.length) return;
  backfilling = true;
  try {
    const oldest = sanctions.items[sanctions.items.length - 1][3].slice(0, 10);
    const to = new Date(Date.parse(oldest + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    console.log(`[watch] 예전 제재 기록 받기 시작 (${STORE_FROM} ~ ${oldest})`);
    let cursor = '';
    let buf = [];
    for (let page = 1; page <= 3000; page++) {
      const json = await fetchPage(STORE_FROM, to, cursor);
      for (const it of json.items || []) buf.push(toRow(it));
      const end = !json.hasMore || !json.nextCursor;
      if (page % 50 === 0 || end) {
        const added = mergeRows(buf);
        buf = [];
        if (end) sanctions = { ...sanctions, complete: true };
        await saveSanctions();
        console.log(`[watch] 예전 제재 기록 +${added}건 (저장 ${sanctions.items.length}건)`);
      }
      if (end) break;
      cursor = json.nextCursor;
    }
  } catch (e) {
    console.error('[watch] 예전 제재 기록 받기 실패 (다음 갱신 때 이어서):', e.message);
  } finally {
    backfilling = false;
  }
}

// ---- 참여자 목록 ----

// 매니저 아이디 목록. 참여자 한 명 한 명의 입장 알림에는 매니저 표시가 빠져서 오는 경우가 있어서
// (방송 도중 들어오거나 새로고침으로 다시 들어온 매니저), 사람마다가 아니라 아이디로 따로 기억한다.
// 방송 중에는 3분마다 잠깐 새로 접속해서 처음 받는 전체 참여자 목록(여기엔 매니저 표시가 정확히 들어 있다)으로
// 이 목록을 통째로 다시 만든다.
const RESYNC_MS = 3 * 60 * 1000;
let managerIds = new Set();
let resyncPresent = new Map(); // 마지막으로 다시 맞출 때 방에 있던 매니저: 아이디 → 닉네임
let lastResync = { at: 0, ok: false, count: 0 };
let resyncing = false;
function resyncManagers() {
  if (resyncing || chatStatus.state !== 'live') return;
  resyncing = true;
  const fresh = new Set();
  const freshPresent = new Map();
  let gotList = false;
  const tmp = new SoopChat(STREAMER, { offlineRetryMs: 24 * 3600 * 1000 }).start();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    tmp.removeAllListeners();
    tmp.stop();
    resyncing = false;
    lastResync = { at: Date.now(), ok: gotList, count: fresh.size };
    if (!gotList || chatStatus.state !== 'live') {
      console.log('[watch] 매니저 다시 맞추기 실패 (참여자 목록을 받지 못함)');
      return;
    }
    managerIds = fresh;
    resyncPresent = freshPresent;
  };
  tmp.on('packet', ({ code, parts }) => {
    if (code !== 4 || parts.length <= 9) return;
    gotList = true;
    for (let i = 1; i + 2 < parts.length; i += 3) {
      if (!isManager(parts[i + 2])) continue;
      fresh.add(normId(parts[i]));
      freshPresent.set(normId(parts[i]), parts[i + 1] || '');
    }
  });
  tmp.on('status', (st) => { if (st.state !== 'live' && st.state !== 'connecting') finish(); });
  setTimeout(finish, 20000); // 목록은 접속 후 몇 초 안에 다 온다
}

// ---- 접속 수 · 나간 시청자 (1 시청자 검색) ----
// 같은 아이디로 여러 번 접속("abc", "abc(2)")할 수 있어서 아이디마다 접속 수를 센다. 0이 되면 '나감'.
// 입장·퇴장 알림마다 참여자 전체를 훑지 않도록 Map 으로만 처리한다 (시청자가 많아도 가볍게).
const conns = new Map(); // 아이디 → 지금 접속 수
// 나간 시청자: 아이디 → { nick, joinedAt, leftAt, kicked } — 최근 24시간 · 최대 3만 명, 5분마다 저장
const DEPARTED_KEY = 'viewerHistory'; // 예전 형식 (통째로 한 값) — 처음 켤 때 새 형식으로 옮기고 지움
// 새 형식: 해시 (아이디 → [닉, 들어온 때, 나간 때, 강퇴]). 5분마다 바뀐 사람만 보내고 빠진 사람만 지운다.
// (예전엔 최대 3만 명 ~1.8MB를 5분마다 통째로 올려서 방송 중 Render 나가는 데이터가 크게 늘었다)
const DEPARTED_HASH = 'viewerHistoryH';
const departedSaved = new Map(); // 아이디 → 마지막으로 저장한 값 (JSON 글자) — 이것과 달라진 것만 보낸다
const DEPARTED_MAX = 30000;
const DEPARTED_KEEP_MS = 24 * 3600 * 1000;
let departed = new Map();
const kickedAt = new Map(); // 아이디 → 강퇴 알림 받은 시각 (곧 이어 오는 퇴장에 '강퇴' 표시)
let departedDirty = false;
function connAdd(id) { const n = (conns.get(id) || 0) + 1; conns.set(id, n); return n; }
function connRemove(id) { const n = (conns.get(id) || 1) - 1; if (n <= 0) conns.delete(id); else conns.set(id, n); return Math.max(0, n); }
function departedPrune() {
  const cut = Date.now() - DEPARTED_KEEP_MS;
  for (const [k, v] of departed) { if (v.leftAt < cut) departed.delete(k); else break; } // 오래된 것부터 들어 있음
  while (departed.size > DEPARTED_MAX) departed.delete(departed.keys().next().value);
}
async function departedSave() {
  if (!departedDirty) return;
  departedDirty = false;
  departedPrune();
  const put = {}, now = new Map();
  for (const [id, v] of departed) {
    const row = [v.nick, v.joinedAt, v.leftAt, v.kicked ? 1 : 0], sig = JSON.stringify(row);
    now.set(id, sig);
    if (departedSaved.get(id) !== sig) put[id] = row;
  }
  const gone = [...departedSaved.keys()].filter((id) => !now.has(id));
  try {
    await hashSet(DEPARTED_HASH, put);
    await hashDel(DEPARTED_HASH, gone);
    departedSaved.clear(); for (const [id, sig] of now) departedSaved.set(id, sig);
  } catch (e) { departedDirty = true; console.error('[watch] 나간 시청자 저장 실패:', e.message); }
}

function onPacket({ code, parts }) {
  probeSeen(code, parts);
  // 강퇴(11, 76)·블라인드 강퇴(25)·채금(8): 패킷 안에 주의 시청자 아이디가 있으면 기록 (필드 위치가 확실하지 않아 아이디가 들어 있는지로 찾는다)
  if (code === 11 || code === 76 || code === 25 || code === 8) {
    const now = Date.now();
    for (const p of parts) {
      const id = normId(p);
      if (!id) continue;
      if (code !== 8 && (conns.has(id) || departed.has(id))) {
        kickedAt.set(id, now);
        const d = departed.get(id);
        if (d && now - d.leftAt < 15000) { d.kicked = true; departedDirty = true; } // 퇴장이 먼저 온 경우
      }
      if (watchSet.has(id)) wlPresence(code === 8 ? 'mute' : 'kick', id);
    }
    if (kickedAt.size > 500) for (const [kk, t] of kickedAt) if (now - t > 60000) kickedAt.delete(kk);
  }
  if (code === 12) {
    // 권한 변경: flag | 아이디 | 닉네임 | 0 | 0 | flag (바뀌기 전·후 flag 두 개)
    // 방송 도중 들어온 매니저는 입장 알림에 매니저 표시가 없고, 이 알림으로 나중에 붙는다.
    // 두 flag 중 어느 쪽이 새 값인지 확실하지 않아서 매니저 표시는 붙이기만 하고, 떼는 건 3분마다 다시 맞출 때 한다.
    if (parts[1] && (isManager(parts[0]) || isManager(parts[5]))) managerIds.add(normId(parts[1]));
    return;
  }
  if (code !== 4) return;
  if (parts.length > 9) {
    // 입장 직후 받는 참여자 목록: 1 | 아이디 | 닉네임 | flag | 아이디 | 닉네임 | flag ...
    for (let i = 1; i + 2 < parts.length; i += 3) {
      if (parts[i] === '-1' || !parts[i]) continue;
      if (!viewers.has(parts[i])) {
        viewers.set(parts[i], { id: normId(parts[i]), nick: parts[i + 1], joinedAt: 0, flag: flag1(parts[i + 2]) });
        connAdd(normId(parts[i]));
        departed.delete(normId(parts[i]));
        if (parts[i + 1]) nickNow.set(normId(parts[i]), parts[i + 1]);
        if (isManager(parts[i + 2])) managerIds.add(normId(parts[i]));
      }
    }
  } else if (parts[0] === '1' && parts[1]) {
    // 입장: 1 | 아이디 | 닉네임 | flag
    const nid = normId(parts[1]);
    const fresh = !viewers.has(parts[1]);
    viewers.set(parts[1], { id: nid, nick: parts[2] || '', joinedAt: Date.now(), flag: flag1(parts[3]) });
    const n = fresh ? connAdd(nid) : (conns.get(nid) || 1);
    if (n === 1 && fresh) { // 같은 아이디로 또 접속("abc(2)")한 건 새 입장이 아님
      if (departed.delete(nid)) departedDirty = true;
      kickedAt.delete(nid);
      if (watchSet.has(nid)) wlPresence('join', nid, parts[2]);
    }
    if (parts[2]) nickNow.set(nid, parts[2]);
    if (isManager(parts[3])) managerIds.add(nid); // 표시가 없이 들어와도 매니저 목록에서 빼지는 않는다
  } else if (parts[0] === '-1' && parts[1]) {
    // 퇴장 (일반 퇴장·강퇴 모두): -1 | 아이디 | 닉네임 | 퇴장 사유 | - | flag
    // 퇴장 사유 1 = 그냥 나감, 2 = 강퇴, 3 = 채금 횟수 초과, 4 = 도배, 5 = 블라인드 탈출, 6 = 운영자 강퇴.
    // 강퇴 알림(11·76)은 일반 시청자 연결에는 안 올 때가 있어서, 퇴장 사유로도 강퇴를 알아본다.
    const byKick = isKickReason(parts[3]);
    const lid = normId(parts[1]);
    if (byKick) console.log(`[watch] 강퇴 퇴장: ${lid} (사유 ${parts[3]}, 강퇴한 쪽 ${parts[4]})`);
    const v = viewers.get(parts[1]);
    if (!viewers.delete(parts[1])) return;
    if (connRemove(lid) > 0) return; // 다른 접속이 남아 있음
    const now = Date.now();
    const k = kickedAt.get(lid);
    const kicked = byKick || Boolean(k && now - k < 15000);
    departed.delete(lid); // 순서를 최신으로
    departed.set(lid, { nick: (v && v.nick) || parts[2] || '', joinedAt: (v && v.joinedAt) || 0, leftAt: now, kicked });
    kickedAt.delete(lid);
    departedDirty = true;
    if (departed.size > DEPARTED_MAX + 1000) departedPrune();
    if (watchSet.has(lid)) {
      if (!byKick) console.log(`[watch] 주의 시청자 퇴장: ${lid} (사유 ${parts[3] || '없음'})`); // 강퇴인데 사유가 다르게 오는지 확인용
      // 강퇴 알림(11·76)을 이미 받았으면 그쪽에서 강퇴로 남겼으니 퇴장만 (wlPresence 가 알아서 합친다)
      wlPresence(byKick && !(k && now - k < 15000) ? 'kick' : 'leave', lid, parts[2]);
    }
  }
}

// ---- 주의 시청자 (5페이지) ----
// 매니저가 등록한 시청자가 채팅을 치면 알림 기록에 남긴다. 화면은 몇 초마다 새 알림만 받아 간다.
// 목록과 최근 알림은 저장해 둬서 서버가 재시작돼도 남는다. 로그인이 없어서 목록은 매니저 모두가 같이 쓴다.
const WL_KEY = 'watchlist';
// 알림은 목록(watchAlertLines)에 새 줄만 덧붙인다. 알림을 지웠을 때만 통째로 바꾸고, 그때 번호(seq)도 따로 남긴다.
const WL_ALERTS_KEY = 'watchAlerts'; // 예전 형식 { seq, alerts } — 옮긴 뒤에는 안 쓴다
const WL_ALERT_LIST = 'watchAlertLines';
const WL_ALERT_SEQ = 'watchAlertSeq';
const WL_MAX_ALERTS = 300;
let watchlist = []; // [{ id, nick, memo, addedAt, lastChatAt }]
let watchSet = new Set();
let wlAlerts = []; // [{ seq, ts, id, nick, message }] 오래된 → 최신
let wlSeq = 0;
let wlSaveTimer = null, wlSaveAt = 0;
let wlLoaded = false;
let wlAlertNew = []; // 아직 저장 안 한 새 알림
let wlAlertRewrite = false; // 알림을 지워서 통째로 바꿔야 함
const wlChatNew = new Map(); // 아이디 → 아직 저장 안 한 새 채팅 줄
let wlSavedSig = ''; // 마지막으로 저장한 주의 시청자 목록 (같으면 다시 안 보냄)
let wlSaving = Promise.resolve();
function wlRebuild() { watchSet = new Set(watchlist.map((w) => w.id)); }
// 이 서버가 아는 사람들: 아이디 → 닉네임들 (참여 중 · 24시간 안에 나간 · 7일 채팅 · 채팅방에서 본 닉네임 · 제재 기록)
function knownPeople() {
  const ids = new Map(); // 아이디 → Set(닉네임)
  const add = (id, nick) => { if (!id) return; if (!ids.has(id)) ids.set(id, new Set()); if (nick && nick !== id) ids.get(id).add(nick); };
  for (const [id, v] of presentUsers()) add(id, v.nick);
  for (const [id, d] of departed) add(id, d.nick);
  for (const r of chatLog) add(r[1], r[2]);
  for (const [id, n] of nickNow) add(id, n);
  for (const [id, items] of byUser) add(id, items[0] && items[0][1]);
  return ids;
}
// 닉네임 → 아이디들. 대소문자까지 같은 것 먼저, 없으면 대소문자 무시
function idsByNick(people, nick) {
  // 앞뒤 공백(전각 공백 포함)은 빼고 비교: 입력칸 글자는 앞뒤 공백이 지워져서 온다
  const exact = [], loose = [], tn = String(nick).trim(), ln = tn.toLowerCase();
  for (const [id, nicks] of people) for (const n of nicks) {
    const t = n.trim();
    if (t === tn) { exact.push(id); break; }
    if (t.toLowerCase() === ln) { loose.push(id); break; }
  }
  return exact.length ? exact : loose;
}
// 예전에 닉네임으로 추가해서 아이디 자리에 닉네임이 들어간 주의 시청자: 그 닉네임인 사람이 한 명으로 확인되면 진짜 아이디로 바꾼다
function wlFixNickIds() {
  if (!watchlist.length) return false;
  let people = null, changed = false;
  for (const w of watchlist.slice()) {
    people = people || knownPeople();
    if (people.has(w.id)) continue; // 본 적 있는 아이디면 그대로
    const ids = idsByNick(people, w.id).filter((x) => x !== w.id);
    if (ids.length !== 1) continue;
    const real = ids[0], dup = watchlist.find((x) => x.id === real);
    if (dup) { if (!dup.memo && w.memo) dup.memo = w.memo; watchlist = watchlist.filter((x) => x !== w); }
    else { w.nick = w.nick || w.id; w.id = real; }
    console.log('[watchlist] 닉네임 "' + (w.nick || '') + '" 자리를 아이디 ' + real + ' 로 고침');
    changed = true;
  }
  if (changed) { wlRebuild(); wlSaveSoon(); }
  return changed;
}
// 매니저가 고친 것은 3초 뒤, 채팅·입장·퇴장으로 바뀐 것은 30초씩 모아서 저장한다 (서버가 꺼질 때는 바로).
// (예전엔 바뀔 때마다 주의 시청자 채팅 전부 — 사람마다 1000줄 — 를 통째로 올려서 방송 중 Render 나가는 데이터가 한 시간에 수십 MB씩 늘었다)
const WL_SAVE_MS = 3000, WL_SAVE_SLOW_MS = 30 * 1000;
function wlSaveSoon(delay = WL_SAVE_MS) {
  const at = Date.now() + delay;
  if (wlSaveTimer && wlSaveAt <= at) return;
  clearTimeout(wlSaveTimer);
  wlSaveAt = at;
  wlSaveTimer = setTimeout(wlSave, delay);
}
function wlSave() { // 저장이 겹치지 않게 한 줄로
  clearTimeout(wlSaveTimer); wlSaveTimer = null;
  wlSaving = wlSaving.then(wlSaveNow).catch((e) => {
    console.error('[watch] 주의 시청자 저장 실패 (1분 뒤 다시):', e.message);
    wlSaveSoon(60 * 1000);
  });
  return wlSaving;
}
async function wlSaveNow() {
  if (!wlLoaded) return;
  const sig = JSON.stringify(watchlist);
  if (sig !== wlSavedSig) { await setState(WL_KEY, watchlist); wlSavedSig = sig; }
  if (wlAlertRewrite) {
    const all = wlAlerts.slice(-WL_MAX_ALERTS), seq = wlSeq;
    wlAlertRewrite = false; wlAlertNew = [];
    try { await setState(WL_ALERT_SEQ, seq); await listReplace(WL_ALERT_LIST, all); }
    catch (e) { wlAlertRewrite = true; throw e; }
  } else if (wlAlertNew.length) {
    const rows = wlAlertNew.slice(-WL_MAX_ALERTS); wlAlertNew = [];
    try { await listAppend(WL_ALERT_LIST, rows, WL_MAX_ALERTS); }
    catch (e) { wlAlertNew = rows.concat(wlAlertNew); throw e; }
  }
  // 채팅은 사람마다 목록 하나 (watchChat_아이디). 누구 것이 있는지는 watchChatIds 에 먼저 적어 둔다
  const fresh = [...wlChatNew.keys()].filter((id) => !wlChatIds.has(id));
  if (fresh.length) { await setState(WL_CHAT_IDS, [...wlChatIds, ...fresh]); for (const id of fresh) wlChatIds.add(id); }
  for (const [id, rows] of [...wlChatNew]) {
    wlChatNew.delete(id);
    try { await listAppend(WL_CHAT_PRE + id, rows, WL_CHATS_MAX); }
    catch (e) { wlChatNew.set(id, rows.concat(wlChatNew.get(id) || []).slice(-WL_CHATS_MAX)); throw e; }
  }
}
// 저장해 둔 목록·알림·채팅 읽기. 예전 형식만 있으면 새 형식으로 한 번 옮긴다 (watchChatIds 가 있으면 이미 옮긴 것).
// 옛 값(watchChats · watchAlerts)은 되돌릴 일이 있을까 봐 지우지 않고 둔다.
async function wlLoad() {
  if (wlLoaded) return;
  const wl = await mustGetState(WL_KEY, []);
  let ids = await mustGetState(WL_CHAT_IDS, null), alerts, seq, chats = {};
  if (Array.isArray(ids)) {
    alerts = await listAll(WL_ALERT_LIST);
    seq = (await mustGetState(WL_ALERT_SEQ, 0)) || 0;
    for (let i = 0; i < ids.length; i += 10) {
      await Promise.all(ids.slice(i, i + 10).map(async (id) => { chats[id] = await listAll(WL_CHAT_PRE + id); }));
    }
  } else {
    const wa = await mustGetState(WL_ALERTS_KEY, null), wc = await mustGetState(WL_CHATS_KEY, null);
    alerts = wa && Array.isArray(wa.alerts) ? wa.alerts.slice(-WL_MAX_ALERTS) : [];
    seq = (wa && wa.seq) || 0;
    if (wc && typeof wc === 'object') for (const [id, rows] of Object.entries(wc)) if (Array.isArray(rows) && rows.length) chats[id] = rows.slice(-WL_CHATS_MAX);
    ids = Object.keys(chats);
    await setState(WL_ALERT_SEQ, seq);
    await listReplace(WL_ALERT_LIST, alerts);
    for (const id of ids) { // 옮기다 끊겨서 다시 하는 경우도 있으니 비우고 넣는다
      await listReplace(WL_CHAT_PRE + id, []);
      await listAppend(WL_CHAT_PRE + id, chats[id], WL_CHATS_MAX);
    }
    await setState(WL_CHAT_IDS, ids); // 다 옮긴 뒤에만 적는다
    if (ids.length || alerts.length) console.log(`[watch] 주의 시청자 채팅 ${ids.length}명 ${Object.values(chats).reduce((n, r) => n + r.length, 0)}줄 · 알림 ${alerts.length}개를 새 저장 형식으로 옮김`);
  }
  // 저장을 다시 시도하다 두 번 들어간 줄은 하나로
  const uniq = (rows, key) => { const seen = new Set(); return rows.filter((r) => r && !seen.has(key(r)) && seen.add(key(r))); };
  watchlist = Array.isArray(wl) ? wl : [];
  wlSavedSig = JSON.stringify(watchlist);
  wlAlerts = uniq(alerts, (a) => a.seq);
  wlSeq = wlAlerts.reduce((m, a) => Math.max(m, a.seq || 0), seq);
  wlChats = {};
  for (const id of ids) wlChats[id] = uniq((chats[id] || []).filter(Array.isArray), (r) => r[0] + '|' + r[2]);
  wlChatIds = new Set(ids);
  wlLoaded = true;
  wlRebuild();
}
function wlAlertAdd(a) {
  wlAlerts.push(a); wlAlertNew.push(a);
  if (wlAlerts.length > WL_MAX_ALERTS) wlAlerts = wlAlerts.slice(-WL_MAX_ALERTS);
  wlSaveSoon(WL_SAVE_SLOW_MS);
}
// ---- 채팅 기록 (참여자 검색 → 채팅 검색) ----
// 채팅 내용으로 누가 쳤는지 찾을 수 있게 최근 채팅을 모아 둔다. [ts, id, nick, message]
// 최근 7일 · 최대 30만 줄만 (방송 약 21시간치), 2분마다 저장소에 저장 (서버가 다시 켜져도 남게).
// 저장은 2분 동안 새로 온 줄만 목록 끝에 덧붙이고 가장 최근 30만 줄만 남긴다 (CHAT_LIST).
// (예전엔 2만 줄 ~2MB를 2분마다 통째로 올려서 방송 중 Render 나가는 데이터가 한 시간에 ~60MB씩 늘었다)
const CHAT_KEY = 'chatLog'; // 예전 형식 (통째로 한 값) — 처음 켤 때 새 형식으로 옮기고 지움
const CHAT_LIST = 'chatLines';
let chatNew = []; // 아직 저장 안 한 새 줄
const CHAT_MAX = 300000;
// 받은 글은 채팅 묶음(패킷)의 한 조각이라 그대로 두면 묶음 전체가 메모리에 남는다 → 새로 만들고, 같은 아이디·닉네임은 하나를 같이 쓴다
let strPool = new Map();
function pooled(t) {
  const v = strPool.get(t); if (v !== undefined) return v;
  if (strPool.size > 100000) strPool = new Map();
  strPool.set(t, t); return t;
}
const chatLine = (r) => { const x = JSON.parse(JSON.stringify(r)); x[1] = pooled(x[1]); x[2] = pooled(x[2]); return x; };
const CHAT_KEEP_MS = 7 * 24 * 3600 * 1000;
let chatLog = [];
let chatDirty = false;
function chatTrim() {
  const cut = Date.now() - CHAT_KEEP_MS;
  let i = 0;
  while (i < chatLog.length && chatLog[i][0] < cut) i++;
  if (i) chatLog = chatLog.slice(i);
  if (chatLog.length > CHAT_MAX) chatLog = chatLog.slice(-CHAT_MAX);
}
async function chatSave() {
  if (!chatDirty) return;
  chatDirty = false;
  chatTrim();
  const lines = chatNew; chatNew = [];
  try { await listAppend(CHAT_LIST, lines, CHAT_MAX); }
  catch (e) { chatNew = lines.concat(chatNew); chatDirty = true; console.error('[watch] 채팅 기록 저장 실패:', e.message); }
}

// ---- 금지 단어 ----
// 매니저가 등록한 단어가 들어간 채팅을 모아 둔 채팅 기록(chatLog)에서 찾는다. 띄어쓰기·대소문자는 무시한다.
const BW_KEY = 'bannedWords';
let bannedWords = []; // [{ w, at }]
const bwNorm = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');

// 📋 제재 기록: 강퇴·채금된 시청자 모두의 채팅과 앞뒤 채팅을 따로 남긴다. 채팅 기록은 30만 줄이 넘으면 지워져서, 여기 것은 거기와 상관없이 남는다.
// (2026-12-30 전에는 금지 단어를 친 사람만 남겼다. 키 이름은 그때 것 그대로)
// 한 줄 = { id, uid, nick, at(처음 제재), acts:[[시각, 'kick'|'mute', 채금 초·강퇴 사유, 제재한 매니저 아이디, 닉네임]] (강퇴 알림에는 누가 했는지 없어서 아래 '강퇴한 매니저'에서 나중에 채운다), words, hits:[[ts,글]], own:[[ts,글]] 그 사람이 그날 친 채팅 모두(제재 뒤에 친 것도),
//          near:[[ts,id,닉,글]] 앞뒤 채팅, nb: 앞뒤의 기준 'word'(금지 단어) | 'last'(마지막 채팅) | 'time'(제재 시각, 채팅이 없던 사람) }
const BWS_KEY = 'bwSanctions'; // 해시: id → 위 내용
const BWS_MAX = 3000;
const BWS_WINDOW_MS = 24 * 3600 * 1000; // 24시간 안에 다시 제재됐는데 그 사이 채팅이 없으면 앞 기록에 잇는다
const BWS_JOIN_MS = 10 * 60 * 1000; // 채금 뒤 강퇴처럼 10분 안에 이어진 제재는 한 기록에
const BWS_NEAR = 10, BWS_OWN = 2000, BWS_LIST = 300; // BWS_LIST = 목록 한 칸에 보내는 줄 수 (넘으면 '채팅 보기'에서 모두)
const sancDayNo = (ts) => Math.floor((ts + 3 * 3600 * 1000) / 86400000); // 하루 = 한국 시간 아침 6시 ~ 다음 날 아침 6시 (자정을 넘긴 방송이 둘로 나뉘지 않게)
let bwRecs = new Map();
let bwRecRev = 0;
const BW_HITS_MAX = 100000;
let bwHitLog = []; // 금지 단어를 친 줄 [ts, 아이디, 닉네임, 글] (채팅 기록과 같은 기간). 볼 때마다 30만 줄을 다시 뒤지지 않게
const bwRecWait = new Set(); // 아직 저장 못 한 기록
let bwRecTimer = null;
const bwKeys = () => bannedWords.map((b) => bwNorm(b.w)).filter(Boolean);
const bwHitsOf = (msg, keys) => { const m = bwNorm(msg); return keys.filter((k) => m.includes(k)); };
function bwHitAdd(line) {
  const keys = bwKeys();
  if (!keys.length || !bwHitsOf(line[3], keys).length) return;
  bwHitLog.push(line);
  if (bwHitLog.length > BW_HITS_MAX + 1000 || bwHitLog[0][0] < Date.now() - CHAT_KEEP_MS - 3600 * 1000) {
    const cut = Date.now() - CHAT_KEEP_MS;
    bwHitLog = bwHitLog.filter((r) => r[0] >= cut).slice(-BW_HITS_MAX);
  }
}
// 서버가 켜졌을 때 · 단어를 새로 넣었을 때: 모아 둔 채팅에서 다시 찾는다 (채팅 기록에서 지워진 더 오래된 줄은 그대로 둔다)
function bwHitSeed() {
  const keys = bwKeys(), first = chatLog.length ? chatLog[0][0] : Infinity;
  bwHitLog = bwHitLog.filter((r) => r[0] < first).concat(keys.length ? chatLog.filter((r) => bwHitsOf(r[3], keys).length) : []).slice(-BW_HITS_MAX);
}
async function bwRecSave() {
  clearTimeout(bwRecTimer); bwRecTimer = null;
  const ids = [...bwRecWait]; bwRecWait.clear();
  const obj = {}; for (const id of ids) if (bwRecs.has(id)) obj[id] = bwRecs.get(id);
  try {
    const rows = Object.entries(obj);
    for (let i = 0; i < rows.length; i += 100) await hashSet(BWS_KEY, Object.fromEntries(rows.slice(i, i + 100))); // 한 번에 10MB 를 넘지 않게 나눠서
    const over = [...bwRecs.values()].sort((a, b) => a.at - b.at).slice(0, Math.max(0, bwRecs.size - BWS_MAX)).map((r) => r.id);
    if (over.length) { await hashDel(BWS_KEY, over); over.forEach((id) => bwRecs.delete(id)); }
  } catch (e) {
    ids.forEach((id) => bwRecWait.add(id));
    if (!bwRecTimer) bwRecTimer = setTimeout(bwRecSave, 60 * 1000);
    console.error('[watch] 제재된 금지 단어 채팅 저장 실패 (1분 뒤 다시):', e.message);
  }
}
const sancSeen = new Map(); // 아이디|종류 → 시각. 강퇴 하나에 알림이 두세 번 와서 1분 안의 같은 것은 하나로
async function onSanction(s) {
  // 강퇴는 '강제 퇴장'(4)·'강퇴'(11), 채금은 8. 76 은 강퇴 취소일 수도 있어서, 25 는 뜻이 확실하지 않아서 쓰지 않는다 (강퇴면 4 가 같이 온다)
  if (!s.userId || (s.type !== 'kick' && s.type !== 'mute') || s.status !== undefined) return;
  const now = Date.now(), uid = normId(s.userId), key = uid + '|' + s.type;
  if (now - (sancSeen.get(key) || 0) < 60 * 1000) return;
  sancSeen.set(key, now);
  if (sancSeen.size > 500) for (const [k, t] of sancSeen) if (now - t > 60 * 1000) sancSeen.delete(k);
  if (s.type === 'mute') console.log(`[watch] 채금: ${uid} (${s.duration || 0}초)`);
  await ensureLoaded().catch(() => {});
  const by = s.type === 'mute' && s.by ? normId(s.by) : '';
  // 강퇴는 셋째 칸(채금 시간)에 사유를 넣는다. 3~5 는 SOOP 이 자동으로 내보낸 것이라 바로 '자동'으로 적는다
  // 매니저(쪽 2)가 아닌 강퇴는 신호만으로 누가 했는지 알 수 있어서 바로 적는다
  const mark = s.type === 'kick' ? kickMark(s) : '';
  const act = s.type === 'kick' ? [now, 'kick', s.reason || 0].concat(mark ? ['', mark] : []) : [now, s.type, s.duration || 0].concat(by ? [by, nickNow.get(by) || ''] : []);
  const rec = sancRecord(uid, s.nickname, act);
  if (s.type === 'kick') probeKick(act, s);
  // 제재 바로 뒤의 채팅은 아직 안 왔으니 1분 뒤에 앞뒤 채팅을 한 번 더 채운다
  if (!sancLate.has(rec.id)) sancLate.set(rec.id, setTimeout(() => { sancLate.delete(rec.id); sancNear(rec); bwRecTouch(rec); bwRecSave(); }, 60 * 1000));
  await bwRecSave();
}
const sancLate = new Map(); // 기록 id → 1분 뒤에 채울 타이머
// 서버가 꺼질 때: 기다리던 앞뒤 채팅을 지금 있는 만큼 채운다
function sancFlush() { for (const [id, t] of sancLate) { clearTimeout(t); const r = bwRecs.get(id); if (r) { sancNear(r); bwRecTouch(r); } } sancLate.clear(); return bwRecSave(); }
const lastAct = (r) => r.acts[r.acts.length - 1][0];
function bwRecTouch(rec) { if (bwRecs.has(rec.id)) { bwRecRev++; bwRecWait.add(rec.id); } }
const sancRows = (a, b, key, max) => [...new Map(a.concat(b).map((r) => [key(r), r])).values()].sort((x, y) => x[0] - y[0]).slice(-max);
const sancActs = (r) => r.acts.map((a) => (a[3] ? [a[0], a[1], a[2], a[3], nickInfo(a[3], a[4]).nick] : a)); // 매니저 닉네임은 최신으로

// 👮 강퇴한 매니저: 강퇴 알림에는 누가 했는지 없고, SOOP '강제퇴장 목록'(매니저에게만 보임)에만 있다.
// 매니저 크롬의 soop-kick.user.js 가 20초마다 물으면, 모르는 강퇴가 있을 때 한 사람에게만(1분에 한 번) 목록을 새로 받아 달라고 맡긴다.
const KICK_ASK_MS = 60 * 1000, KICK_TRIES = 3, KICK_AGE_MS = 12 * 3600 * 1000, KICK_AUTO = '(자동)', KICK_BJ = '(스트리머)', KICK_SOOP = '(SOOP)';
// 강퇴 신호의 사유·강퇴한 쪽 → 표시. 사유 3~5 = SOOP 이 자동으로, 6 = 운영자. 쪽 1 = 스트리머, 2 = 매니저, 3~5 = SOOP 관리자(숲지기·채팅지킴이)
// (쪽의 뜻은 SOOP 화면 코드의 강퇴 안내 문구에서 봤다. SOOP 관리자가 한 강퇴는 매니저 목록에 안 나와서 스크립트로는 못 채운다)
function kickMark(s) {
  if (s.reason >= 3 && s.reason <= 5) return KICK_AUTO;
  if (s.reason === 6 || /^[345]$/.test(s.side || '')) return KICK_SOOP;
  return s.side === '1' ? KICK_BJ : '';
}
const kickGuess = (a) => a[4] === KICK_BJ || a[4] === KICK_SOOP; // 신호로만 적은 것. 목록에 이름이 나오면 그 이름으로 바꾼다
// 2026-12-31, 이 표시를 넣기 전의 강퇴 4건: 서버 로그에 남은 강퇴한 쪽으로 채운다 (시각으로 찾는다)
const KICK_PAST = [['2026-12-30T18:08:04.520Z', KICK_SOOP], ['2026-12-30T19:32:53.309Z', KICK_SOOP], ['2026-12-30T19:40:05.470Z', KICK_SOOP], ['2026-12-30T22:36:14.568Z', KICK_BJ]];
function kickPast() {
  let n = 0;
  for (const [t, mark] of KICK_PAST) for (const r of bwRecs.values()) for (const a of r.acts) {
    if (a[1] === 'kick' && !a[3] && !a[4] && Math.abs(a[0] - Date.parse(t)) < 1500) { a[3] = ''; a[4] = mark; bwRecTouch(r); n++; }
  }
  if (n) { console.log(`[watch] 지난 강퇴 ${n}건에 강퇴한 쪽 채움`); bwRecSave(); }
}
const kickTries = new WeakMap(); // 강퇴 하나 → 맡긴 횟수. 취소됐거나 지난 방송 강퇴라 목록에 없으면 3번 만에 그만둔다
let kickAskAt = 0, kickSample = '';
function kickOpen(now, guess) {
  const out = [];
  for (const r of bwRecs.values()) for (const a of r.acts) if (a[1] === 'kick' && !a[3] && (!a[4] || (guess && kickGuess(a))) && now - a[0] < KICK_AGE_MS) out.push([r, a]);
  return out;
}
function kickAsk() {
  const now = Date.now();
  if (now - kickAskAt < KICK_ASK_MS) return false;
  const open = kickOpen(now).filter(([, a]) => now - a[0] > 3000 && (kickTries.get(a) || 0) < KICK_TRIES);
  if (!open.length) return false;
  kickAskAt = now;
  for (const [, a] of open) kickTries.set(a, (kickTries.get(a) || 0) + 1);
  return true;
}
// 🔬 강퇴 신호 분석: 매니저 스크립트 없이도 강퇴한 사람을 알 수 있는지 계속 확인한다.
// 강퇴 앞 10초 ~ 뒤 5초에 온 신호(채팅·입장 빼고)에 매니저 아이디·닉네임이 있었는지 적어 두었다가, 목록에서 진짜 이름을 알게 되면 맞춰 본다.
// 합계는 저장해 두고(kickProbe) 로그 '[강퇴 분석]' 줄로 본다. 화면에는 쓰지 않는다.
const PROBE_SKIP = new Set([4, 5, 109, 127]); // 입장·퇴장 · 채팅 · 이모티콘 · 입장 덧붙임
const kickProbes = new WeakMap(); // 강퇴 하나 → { side, reason, at, seen:[[칸, 매니저 아이디]] }
let probeRing = [], probeSum = null, probeOpen = [];
function probeSeen(code, parts) {
  if (code === 11 || code === 76) console.log(`[강퇴 분석] ${code}번 신호가 옴: ${JSON.stringify(parts).slice(0, 200)}`); // 11 은 강퇴한 사람 닉네임 칸이 있다는데 아직 한 번도 못 봤다
  if (PROBE_SKIP.has(code)) return;
  const now = Date.now(), row = [now, code, parts.slice(0, 40)];
  probeRing.push(row);
  while (probeRing.length > 300 || (probeRing.length && probeRing[0][0] < now - 10000)) probeRing.shift();
  for (const p of probeOpen) if (now - p.at < 5000) probeMatch(p, row);
}
function probeMatch(p, [, code, parts]) {
  parts.forEach((v, i) => {
    if (!v || v.length < 2) return;
    const id = managerIds.has(normId(v)) ? normId(v) : [...managerIds].find((m) => nickNow.get(m) === v);
    if (id && id !== STREAMER && p.seen.length < 50) p.seen.push([code + '번 ' + i + '칸', id]);
  });
}
function probeKick(act, s) {
  const p = { side: s.side || '', reason: s.reason || 0, at: Date.now(), seen: [] };
  probeRing.forEach((r) => probeMatch(p, r));
  probeOpen = probeOpen.filter((x) => p.at - x.at < 5000).concat([p]);
  kickProbes.set(act, p);
}
async function probeCheck(done) {
  if (!done.length) return;
  if (!probeSum) probeSum = await getState('kickProbe', null).catch(() => null) || { n: 0, side: {}, trace: {} };
  for (const [act, role] of done) {
    const p = kickProbes.get(act);
    if (!p) continue; // 서버가 다시 켜지기 전의 강퇴
    kickProbes.delete(act);
    probeSum.n++;
    const k = `사유 ${p.reason}·쪽 ${p.side || '없음'} → ${act[4] === KICK_AUTO ? '자동' : role}`;
    probeSum.side[k] = (probeSum.side[k] || 0) + 1;
    for (const f of new Set(p.seen.map((x) => x[0]))) { // 그 칸에 강퇴한 사람이 있었나 [맞음, 다른 매니저]
      const t = probeSum.trace[f] = probeSum.trace[f] || [0, 0];
      t[act[3] && p.seen.some((x) => x[0] === f && x[1] === act[3]) ? 0 : 1]++;
    }
  }
  console.log(`[강퇴 분석] 맞춰 본 강퇴 ${probeSum.n}건 · ${JSON.stringify(probeSum.side)} · 매니저가 보인 칸 [강퇴한 사람, 다른 매니저] ${JSON.stringify(probeSum.trace)}`);
  await setState('kickProbe', probeSum).catch(() => {});
}
// 목록의 시각("… 23:30" 꼴, 한국 시간)과 강퇴 시각이 몇 분 차이인지. 시각을 못 읽으면 null
function kickGap(time, ts) {
  const m = /(\d{1,2}):(\d{2})/.exec(time);
  if (!m) return null;
  const d = Math.abs(Number(m[1]) * 60 + Number(m[2]) - Math.floor((ts + 9 * 3600 * 1000) / 60000) % 1440);
  return Math.min(d, 1440 - d);
}
function kickFill(list) {
  const open = kickOpen(Date.now(), true);
  let n = 0;
  const done = [];
  for (const x of Array.isArray(list) ? list.slice(0, 500) : []) {
    if (!x || typeof x !== 'object') continue;
    const uid = normId(String(x.id || '')), time = String(x.time || '').slice(0, 30), by = String(x.by || '').trim().slice(0, 40);
    // 같은 사람이 여러 번 강퇴됐으면 시각이 맞는 것 (앞뒤 3분). 맞는 게 없으면 다른 때의 강퇴라 적지 않는다
    const hit = open.filter(([r, a]) => r.uid === uid && (!a[4] || kickGuess(a))).map((o) => [kickGap(time, o[1][0]), o]).filter(([g]) => g !== null && g <= 3).sort((p, q) => p[0] - q[0])[0];
    if (!hit) continue;
    const [rec, act] = hit[1];
    const ids = by ? [...managerIds].filter((id) => nickNow.get(id) === by) : []; // 목록에는 닉네임만 나와서 매니저 중에서 아이디를 찾는다
    act[3] = !by ? '' : x.role === '스트리머' ? STREAMER : ids.length === 1 ? ids[0] : '';
    act[4] = by || KICK_AUTO;
    done.push([act, String(x.role || '').slice(0, 10)]);
    bwRecTouch(rec); n++;
  }
  // 시각 모양이 예상과 다르면 하나도 안 맞을 수 있어서, 처음 보는 모양이면 로그에 남긴다 (숫자는 0 으로)
  const sample = list && list[0] ? String(list[0].time || '').slice(0, 30).replace(/\d/g, '0') : '';
  if (sample !== kickSample) { kickSample = sample; console.log(`[watch] 강퇴 목록 시각 모양: "${sample}"`); }
  if (n) { console.log(`[watch] 강퇴한 매니저 ${n}건 채움`); bwRecSave(); probeCheck(done).catch((e) => console.error('[강퇴 분석] 실패:', e.message)); }
  return n;
}
const sancOwn = (r) => sancRows(r.hits, r.own || [], (x) => x[0] + '|' + x[1], BWS_OWN); // 예전 기록은 금지 단어 채팅이 own 에 없을 수 있어서 합친다
// 제재 하나를 기록에 적는다. 10분 안에 이어졌거나 그 사이 채팅을 안 친 사람(24시간 안)이면 앞 기록에 제재만 덧붙인다
function sancRecord(uid, nick, act) {
  const at = act[0], mine = [], day0 = sancDayNo(at) * 86400000 - 3 * 3600 * 1000; // 그날 아침 6시
  for (let i = chatLog.length - 1; i >= 0 && chatLog[i][0] >= day0 && mine.length < BWS_OWN; i--) if (chatLog[i][1] === uid && chatLog[i][0] <= at) mine.push(chatLog[i]);
  mine.reverse();
  const prev = [...bwRecs.values()].filter((r) => r.uid === uid && lastAct(r) <= at).sort((a, b) => lastAct(b) - lastAct(a))[0];
  const gap = prev ? at - lastAct(prev) : Infinity, talked = prev && mine.some((r) => r[0] > lastAct(prev));
  const join = gap < BWS_JOIN_MS || (gap < BWS_WINDOW_MS && !talked);
  const from = Math.max(day0, prev ? lastAct(prev) : 0), keys = bwKeys();
  const hits = bwHitLog.filter((r) => r[1] === uid && r[0] > from && r[0] <= at && bwHitsOf(r[3], keys).length);
  const rec = join ? prev : { id: uid + '_' + at.toString(36), uid, nick: '', at, acts: [], words: [], hits: [], own: [], near: [], nb: '' };
  const k2 = (r) => r[0] + '|' + r[1], cut = (r) => [r[0], r[3]];
  rec.nick = nick || nickNow.get(uid) || (mine.length ? mine[mine.length - 1][2] : '') || rec.nick || uid;
  rec.acts = rec.acts.concat([act]).slice(-20);
  rec.hits = sancRows(rec.hits, hits.map(cut), k2, 20);
  rec.own = sancRows(rec.own, mine.map(cut), k2, BWS_OWN);
  rec.words = [...new Set(rec.words.concat(bannedWords.filter((b) => hits.some((r) => bwHitsOf(r[3], [bwNorm(b.w)]).length)).map((b) => b.w)))];
  bwRecs.set(rec.id, rec);
  sancToday(rec, at);
  sancNear(rec);
  bwRecTouch(rec);
  return rec;
}
// 오늘 제재된 사람이 그 뒤에 또 친 채팅도 그 기록에 이어 적는다 (채금이 풀린 뒤, 강퇴가 취소된 뒤). 저장은 3분마다 모아서
let sancDay = 0, sancMoreTimer = null;
const sancDayRecs = new Map(); // 아이디 → 오늘 기록들
function sancToday(rec, at) {
  const day = sancDayNo(Date.now());
  if (sancDay !== day) { sancDayRecs.clear(); sancDay = day; }
  if (sancDayNo(at) !== day) return;
  const l = sancDayRecs.get(rec.uid) || [];
  if (!l.includes(rec)) l.push(rec);
  sancDayRecs.set(rec.uid, l);
}
function sancMore(line) {
  const l = sancDayRecs.get(line[1]);
  if (!l || sancDayNo(line[0]) !== sancDay) return;
  for (const rec of l) if (bwRecs.has(rec.id)) { rec.own = rec.own.concat([[line[0], line[3]]]).slice(-BWS_OWN); bwRecWait.add(rec.id); }
  if (!sancMoreTimer) sancMoreTimer = setTimeout(() => { sancMoreTimer = null; bwRecRev++; bwRecSave(); }, 3 * 60 * 1000);
}
// 서버가 켜졌을 때: 채팅 기록에 아직 남아 있는 날의 제재 기록에 그날 채팅을 모두 채운다
function sancFillDay() {
  const by = new Map(), add = new Map();
  for (const rec of bwRecs.values()) { by.set(rec.uid, (by.get(rec.uid) || []).concat([[rec, new Set(rec.acts.map((a) => sancDayNo(a[0])))]])); sancToday(rec, lastAct(rec)); }
  for (const r of chatLog) for (const [rec, days] of by.get(r[1]) || []) if (days.has(sancDayNo(r[0]))) { if (!add.has(rec)) add.set(rec, []); add.get(rec).push([r[0], r[3]]); }
  for (const [rec, rows] of add) {
    const own = sancRows(rec.own || [], rows, (r) => r[0] + '|' + r[1], BWS_OWN);
    if (own.length > (rec.own || []).length) { rec.own = own; bwRecTouch(rec); }
  }
}
// 앞뒤 채팅 10줄씩: 제재 전 10분 안에 금지 단어를 쳤으면 그 채팅, 아니면 마지막 채팅, 채팅이 없었으면 제재 시각이 기준
function sancNear(rec) {
  const at = lastAct(rec), pick = (rows) => rows.filter((r) => r[0] <= at).pop();
  const hit = pick(rec.hits), last = pick(rec.own), use = hit && at - hit[0] < BWS_JOIN_MS ? hit : last;
  let i = chatLog.length - 1;
  if (use) while (i >= 0 && !(chatLog[i][0] === use[0] && chatLog[i][1] === rec.uid && chatLog[i][3] === use[1])) i = chatLog[i][0] < use[0] ? -1 : i - 1;
  else while (i >= 0 && chatLog[i][0] > at) i--;
  if (i < 0) return;
  // 채팅이 없던 사람: 한참 전 채팅이 앞뒤로 붙지 않게 제재 앞뒤 10분만
  const rows = chatLog.slice(Math.max(0, i - BWS_NEAR + (use ? 0 : 1)), i + BWS_NEAR + 1).filter((r) => use || Math.abs(r[0] - at) < BWS_JOIN_MS);
  if (!rows.length) return;
  rec.nb = use ? (use === hit ? 'word' : 'last') : 'time';
  rec.near = sancRows(rec.near, rows.map((r) => r.slice(0, 4)), (r) => r[0] + '|' + r[1] + '|' + r[3], 60);
}
// 모든 제재를 남기기 시작한 날(2026-12-30) 한 번만: 그날 이미 강퇴된 사람 중 채팅이 아직 남아 있는 사람을 채운다 (채금은 지난 기록이 없다)
async function sancBackfill() {
  if (await getState('sancAllSince', 0)) return;
  const day = Date.parse(kstString().slice(0, 10) + 'T00:00:00+09:00'), first = chatLog.length ? chatLog[0][0] : Infinity;
  let n = 0;
  for (const [id, d] of [...departed].filter(([, d]) => d.kicked && d.leftAt >= day && d.leftAt >= first).sort((a, b) => a[1].leftAt - b[1].leftAt)) {
    if ([...bwRecs.values()].some((r) => r.uid === normId(id) && r.acts.some((a) => a[1] === 'kick' && Math.abs(a[0] - d.leftAt) < 60 * 1000))) continue;
    sancRecord(normId(id), d.nick, [d.leftAt, 'kick', 0]); n++;
  }
  await bwRecSave();
  await setState('sancAllSince', Date.now());
  console.log(`[watch] 제재 기록: 모든 강퇴·채금 저장 시작, 오늘 이미 강퇴된 ${n}명을 채팅 기록에서 채움`);
}

// 주의 시청자 입장·퇴장·강퇴·채금: 목록에 마지막 시각을 남기고, 채팅 알림 목록에도 한 줄 넣는다.
const PRESENCE_TEXT = { join: '🟢 입장', leave: '⚪ 퇴장', kick: '🚫 강퇴', mute: '🔇 채팅 금지' };
function wlPresence(kind, id, nick) {
  if (!id || !watchSet.has(id)) return;
  const w = watchlist.find((x) => x.id === id);
  if (!w) return;
  const now = Date.now();
  // 강퇴되면 바로 퇴장도 온다 → 강퇴 직후(10초 안) 퇴장은 따로 남기지 않는다
  if (kind === 'leave' && w.lastKickAt && now - w.lastKickAt < 10000) { w.lastLeftAt = now; wlSaveSoon(WL_SAVE_SLOW_MS); return; }
  if (kind === 'join') w.lastJoinAt = now;
  if (kind === 'leave') w.lastLeftAt = now;
  if (kind === 'kick') { w.lastKickAt = now; w.lastLeftAt = now; }
  if (kind === 'mute') w.lastMuteAt = now;
  if (nick) w.nick = nick;
  wlAlertAdd({ seq: ++wlSeq, ts: now, id, nick: nick || w.nick || id, message: PRESENCE_TEXT[kind], kind });
}

// 주의 시청자 채팅은 7일·30만 줄 채팅 기록과 따로, 사람마다 최근 1000줄을 기간 제한 없이 저장한다 (💬 에서 같이 보인다)
const WL_CHATS_KEY = 'watchChats'; // 예전 형식 (모두를 통째로 한 값) — 옮긴 뒤에는 안 쓴다
const WL_CHAT_PRE = 'watchChat_'; // 새 형식: 사람마다 목록 하나, 새 줄만 덧붙인다
const WL_CHAT_IDS = 'watchChatIds'; // 채팅이 저장된 아이디들
let wlChatIds = new Set();
const WL_CHATS_MAX = 1000;
let wlChats = {}; // id → [[ts, nick, message]] 오래된 → 최신
function wlChatAdd(c) {
  const arr = wlChats[c.userId] || (wlChats[c.userId] = []);
  const row = [c.ts || Date.now(), c.nickname || '', String(c.message || '').slice(0, 300)];
  arr.push(row);
  const wait = wlChatNew.get(c.userId); if (wait) wait.push(row); else wlChatNew.set(c.userId, [row]);
  if (arr.length > WL_CHATS_MAX) wlChats[c.userId] = arr.slice(-WL_CHATS_MAX);
}

// 🧰 편의 도구(채팅 투표)처럼 채팅을 같이 받아 볼 다른 모듈
const chatListeners = [];
function onChatLine(fn) { chatListeners.push(fn); }
// 📒 후원 장부처럼 같은 연결의 패킷 · 방송 상태 · 제목을 같이 받아 볼 모듈, 서버가 꺼질 때 저장할 것
const packetListeners = [], statusListeners = [], titleListeners = [], exitSaves = [];
const onPacketLine = (fn) => packetListeners.push(fn), onStatusLine = (fn) => statusListeners.push(fn), onTitleLine = (fn) => titleListeners.push(fn), onExit = (fn) => exitSaves.push(fn);
function tell(list, v) { for (const fn of list) { try { fn(v); } catch (e) { console.error('[watch] 전달 실패:', e.message); } } }
// ts 이후 채팅 기록 [ts, id, nick, message] (오래된 → 최신)
function chatSince(ts) { return chatLog.filter((r) => r[0] >= ts); }
function isLive() { return chatStatus.state === 'live'; }
// 방송은 켜져 있지만 19세 등이라 채팅방에 못 들어간 상태 (soop-chat.js getLive)
function isRestricted() { return chatStatus.state === 'restricted'; }

function onChat(c) {
  for (const fn of chatListeners) { try { fn(c); } catch (e) { console.error('[watch] 채팅 전달 실패:', e.message); } }
  if (c.userId && c.nickname) nickNow.set(c.userId, c.nickname);
  if (c.userId && c.message) {
    const line = chatLine([c.ts || Date.now(), normId(c.userId), c.nickname || '', String(c.message).slice(0, 300)]);
    chatLog.push(line);
    chatNew.push(line);
    bwHitAdd(line);
    sancMore(line);
    if (chatNew.length > CHAT_MAX) chatNew = chatNew.slice(-CHAT_MAX);
    if (chatLog.length > CHAT_MAX + 1000) chatTrim();
    chatDirty = true;
  }
  if (!watchSet.has(c.userId)) return;
  const w = watchlist.find((x) => x.id === c.userId);
  if (w) { w.lastChatAt = c.ts; if (c.nickname) w.nick = c.nickname; }
  if (c.message) wlChatAdd(c);
  wlAlertAdd({ seq: ++wlSeq, ts: c.ts, id: c.userId, nick: c.nickname || c.userId, message: String(c.message || '').slice(0, 300) });
}

function startChat() {
  viewers.clear(); conns.clear();
  chat = new SoopChat(STREAMER).start();
  chat.on('status', (s) => {
    // 끊겼다가 다시 들어가면 참여자 목록을 처음부터 다시 받는다.
    if (s.state !== 'live') { viewers.clear(); conns.clear(); managerIds = new Set(); resyncPresent = new Map(); }
    else connectedAt = Date.now();
    chatStatus = { state: s.state, message: s.message, title: s.title || '', why: s.why || '' };
    console.log(`[watch] ${STREAMER}: ${s.state} - ${s.message}`);
    tell(statusListeners, s);
    push.onStatus(s); // 🔔 방송 시작·종료 알림 (같은 방송은 한 번만)
  });
  chat.on('title', (title) => { chatStatus = { ...chatStatus, title }; tell(titleListeners, title); push.onTitle(title); });
  chat.on('chat', onChat);
  chat.on('packet', onPacket);
  chat.on('sanction', (s) => onSanction(s).catch((e) => console.error('[watch] 제재 기록 실패:', e.message)));
  chat.on('packet', (p) => tell(packetListeners, p));
  keepAwake.acquire('watch');
  setInterval(resyncManagers, RESYNC_MS);
  setInterval(macroScan, 20 * 1000); // 매크로 돌리는 매니저 찾기
  setInterval(chatSave, 2 * 60 * 1000);
  setInterval(departedSave, 5 * 60 * 1000);
  for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { Promise.all([chatSave(), departedSave(), wlSave(), sancFlush(), ...exitSaves.map((fn) => Promise.resolve().then(fn).catch(() => {}))]).finally(() => process.exit(0)); setTimeout(() => process.exit(0), 5000); });
  // 트래키파이 제재 기록 갱신은 끔 (TRACKIFY_OFF)
  if (!TRACKIFY_OFF) { setInterval(syncSanctions, SYNC_EVERY_MS); syncSanctions(); }
}

// 같은 아이디로 여러 번 접속한 경우("abc", "abc(2)") 한 명으로 묶는다.
function presentUsers() {
  const present = new Map(); // id → { nick, joinedAt }
  for (const v of viewers.values()) {
    const prev = present.get(v.id);
    if (!prev) present.set(v.id, { nick: v.nick, joinedAt: v.joinedAt, flag: v.flag || 0 });
    else {
      prev.flag |= v.flag || 0;
      if (prev.joinedAt && (!v.joinedAt || v.joinedAt < prev.joinedAt)) prev.joinedAt = v.joinedAt;
    }
  }
  return present;
}

// ---- 매크로 돌리는 매니저 ----
// 20초마다 최근 3분 채팅(chatLog)을 보고, 매니저(스트리머 빼고) 중 아래 세 공지 매크로를 친 사람을 찾는다.
//   · 매장 대상 공지 ("───♰ 매장 대상 ♰────  ⋆ 타 스트리머 및 팬 비하 … ⋆ 1채팅 35반응 자제 부탁 드려요")
//   · 중계 채팅 공지 ("【 중계 채팅 공지 】 ⋆ 선수 및 팀 비하 … ⋆⋆ 중계 시 제재 기준이 높습니다")
//   · 시네티 채팅 공지 ("【 시네티 채팅 공지 】 ⋆ 영화 내용 스포일러 … ⋆⋆ 영화 감상에 방해되는 채팅은 제재될 수 있습니다.")
// 이 세 공지만 매크로로 본다. 같은 말을 여러 번 치거나 명령어에 바로 답하는 건 사람도 하는 일이라 잡지 않는다.
// 공지는 150~250초마다 돌아서, 한 번 잡히면 15분 동안 표시한다 (매크로 간격 사이에 깜빡이지 않게).
const MACRO_WINDOW_MS = 3 * 60 * 1000;
const MACRO_KEEP_MS = 15 * 60 * 1000;
// 공지마다 특징 문구 (띄어쓰기·기호를 빼고 비교, 하나만 들어 있어도 그 공지로 본다)
// '매니저가 아닌 분들의 채팅 관리' 는 중계·시네티 공지 둘 다에 있어서, 시네티를 먼저 본다.
const MACRO_NOTICES = [
  { reason: '시네티 채팅 공지', phrases: ['시네티채팅공지', '영화감상에방해되는채팅', '영화내용스포일러'] },
  { reason: '매장 대상 공지', phrases: ['매장대상', '1채팅35반응'] },
  { reason: '중계 채팅 공지', phrases: ['중계채팅공지', '중계시제재기준이높습니다', '매니저가아닌분들의채팅관리'] },
];
const macroSeen = new Map(); // 아이디 → { reason, at, sample }
function macroKey(s) { return String(s || '').replace(/[^0-9A-Za-z가-힣]/g, ''); }
function macroScan(force) {
  if ((!force && chatStatus.state !== 'live') || !managerIds.size) return;
  const now = Date.now(), from = now - MACRO_WINDOW_MS;
  for (let i = chatLog.length - 1; i >= 0 && chatLog[i][0] >= from; i--) {
    const [ts, id, , msg] = chatLog[i];
    if (!managerIds.has(id) || id === STREAMER) continue;
    const key = macroKey(msg);
    const hit = MACRO_NOTICES.find((n) => n.phrases.some((p) => key.includes(p)));
    if (!hit) continue;
    const old = macroSeen.get(id);
    if (!old || old.at < ts) macroSeen.set(id, { reason: hit.reason, at: ts, sample: String(msg).replace(/\s+/g, ' ').trim().slice(0, 80) });
  }
  for (const [id, v] of macroSeen) if (now - v.at > MACRO_KEEP_MS) macroSeen.delete(id);
}
// 지금 매크로로 보이는 매니저 (작업실 매니저 줄 · SOOP 채팅 참여 인원 창 표시용)
function macroOf(id) {
  const v = macroSeen.get(id);
  return v && Date.now() - v.at <= MACRO_KEEP_MS ? v : null;
}

// ---- 결과 ----

function snapshot(days, min) {
  const cutoff = kstString(-days);
  const present = presentUsers();

  const list = [];
  for (const [id, v] of present) {
    const all = byUser.get(id);
    if (!all) continue;
    const recent = all.filter((it) => it[3] >= cutoff);
    if (recent.length < min) continue;
    const kicks = recent.filter((it) => it[2] === 'K').length;
    list.push({
      id,
      nick: v.nick || recent[0][1],
      oldNick: nickInfo(id, v.nick).prev,
      total: recent.length,
      kicks,
      mutes: recent.length - kicks,
      allTime: countSince(all, kstString(-KEEP_DAYS)),
      last: recent[0][3],
      joinedAt: v.joinedAt,
      recent: recent.slice(0, 15).map((it) => ({ type: it[2], at: it[3], by: it[4] })),
    });
  }
  list.sort((a, b) => b.total - a.total || (a.last < b.last ? 1 : -1));

  return {
    streamer: STREAMER,
    status: chatStatus,
    connectedAt,
    viewerCount: present.size,
    days,
    min,
    sanctions: {
      syncedAt: sanctions.syncedAt,
      count: countSince(sanctions.items, kstString(-KEEP_DAYS)),
      keepDays: KEEP_DAYS,
      syncing,
      error: syncError,
    },
    list,
  };
}

// 작업실 제목 아래 "방송 참여 중 매니저" 표시용. 먼저 들어와 있던 순서대로.
function managers() {
  const list = [];
  for (const [id, v] of presentUsers()) {
    if (managerIds.has(id)) list.push({ id, nick: v.nick, joinedAt: v.joinedAt || connectedAt, macro: macroOf(id) });
  }
  // 채팅방 연결이 입장 알림을 놓쳐도, 3분마다 새로 받는 전체 목록(6분 안의 것)에 있으면 참여 중으로 본다.
  if (lastResync.ok && Date.now() - lastResync.at < 6 * 60 * 1000) {
    const have = new Set(list.map((m) => m.id));
    for (const [id, nick] of resyncPresent) {
      if (have.has(id) || !managerIds.has(id)) continue;
      list.push({ id, nick: nickNow.get(id) || nick, joinedAt: connectedAt, macro: macroOf(id) });
    }
  }
  list.sort((a, b) => a.joinedAt - b.joinedAt);
  return { live: chatStatus.state === 'live', state: chatStatus.state, why: chatStatus.why || '', list, checkedAt: lastResync.at, checkOk: lastResync.ok };
}

function ensureLoaded() {
  if (!loading) {
    loading = (async () => {
      await wlLoad();
      const bw = await getState(BW_KEY, []);
      if (Array.isArray(bw)) bannedWords = bw;
      for (const r of Object.values(await hashAllBig(BWS_KEY, 100)).filter((x) => x && x.id && Array.isArray(x.acts) && Array.isArray(x.hits)).sort((a, b) => a.at - b.at)) {
        // 배포로 두 서버가 잠깐 겹쳐 같은 제재를 둘 다 적은 것은 하나만
        if (!bwRecs.has(r.id) && ![...bwRecs.values()].some((x) => x.uid === r.uid && Math.abs(x.at - r.at) < 60 * 1000 && x.acts[0][1] === r.acts[0][1])) bwRecs.set(r.id, r);
      }
      kickPast();
      bwRecRev++;
      // 나간 시청자: 새 형식(해시)이 있으면 그것, 없으면 예전 형식을 읽어 새 형식으로 한 번 옮긴다
      const dhH = await hashAll(DEPARTED_HASH);
      let dRows = Object.entries(dhH).filter(([, r]) => Array.isArray(r)).map(([id, r]) => [id, r[0], r[1], r[2], r[3]]);
      const dFromOld = !dRows.length;
      if (dFromOld) { const dh = await getState(DEPARTED_KEY, []); if (Array.isArray(dh)) dRows = dh.filter((r) => Array.isArray(r) && r[0]); }
      dRows.sort((a, b) => (a[3] || 0) - (b[3] || 0)); // 오래된 것부터 (departedPrune 이 앞에서부터 지움)
      for (const r of dRows) if (!departed.has(r[0])) departed.set(r[0], { nick: r[1] || '', joinedAt: r[2] || 0, leftAt: r[3] || 0, kicked: Boolean(r[4]) });
      if (!dFromOld) for (const [id, r] of Object.entries(dhH)) if (Array.isArray(r)) departedSaved.set(id, JSON.stringify(r));
      departedPrune();
      if (dFromOld && dRows.length) { departedDirty = true; await departedSave(); if (!departedDirty) await deleteState(DEPARTED_KEY); }
      // 채팅 기록: 새 형식(목록)이 있으면 그것, 없으면 예전 형식을 읽어 새 형식으로 한 번 옮긴다
      let cl = await listAllBig(CHAT_LIST);
      const cFromOld = !cl.length;
      if (cFromOld) { const old = await getState(CHAT_KEY, []); cl = Array.isArray(old) ? old : []; }
      cl = cl.filter((r) => Array.isArray(r));
      for (const r of cl) { r[1] = pooled(r[1]); r[2] = pooled(r[2]); }
      chatLog = cl.concat(chatLog).sort((a, b) => a[0] - b[0]); chatTrim();
      bwHitSeed();
      sancFillDay(); bwRecSave();
      await sancBackfill().catch((e) => console.error('[watch] 오늘 제재 기록 채우기 실패:', e.message));
      if (cFromOld && cl.length) {
        try { await listAppend(CHAT_LIST, cl.slice(-CHAT_MAX), CHAT_MAX); await deleteState(CHAT_KEY); }
        catch (e) { console.error('[watch] 채팅 기록 옮기기 실패:', e.message); }
      }
      const saved = await getState(SANCTIONS_KEY, null);
      if (saved && (typeof saved.rows === 'string' || Array.isArray(saved.items))) {
        sanctions = {
          syncedAt: saved.syncedAt || 0,
          complete: Boolean(saved.complete),
          items: typeof saved.rows === 'string' ? unpackRows(saved.rows) : saved.items, // 예전 형식(items 배열)도 읽는다
        };
        rebuildIndex();
      }
    })();
    loading.catch(() => { loading = null; }); // 실패하면 다음 호출 때 다시 읽는다
  }
  return loading;
}

// 서버가 켜질 때 호출: 채팅방에 들어가 참여자 확인을 시작한다.
// 저장소를 못 읽어도 채팅방 연결은 먼저 한다 (2026-12-20: Upstash 한도 초과 때 복구가 실패하면서 채팅방에 아예 안 붙었다).
// 복구는 1분마다 다시 해 본다.
async function resume() {
  try { await ensureLoaded(); }
  catch (e) {
    console.error('[watch] 복구 실패, 채팅방은 먼저 연결하고 1분 뒤 다시 읽어요:', e.message);
    const retry = setInterval(() => { ensureLoaded().then(() => { clearInterval(retry); console.log('[watch] 복구 다시 읽기 성공'); }, () => {}); }, 60 * 1000);
  }
  startChat();
}

// ---- 하루 동안 제재당한 시청자 (제재 이력 참여자 2페이지) ----
// 트래키파이의 그날 제재 기록을 그대로 쓴다. 제재 직전 채팅(recentMessages)이 같이 들어 있다.
// 오늘 기록은 1분, 지난 날짜는 1시간 동안 같은 결과를 다시 쓴다.
const dayCache = new Map(); // 날짜 → { at, items }
async function fetchDay(date) {
  const hit = dayCache.get(date);
  const ttl = date === kstString().slice(0, 10) ? 60 * 1000 : 60 * 60 * 1000;
  if (hit && Date.now() - hit.at < ttl) return hit.items;
  const next = new Date(Date.parse(date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  const items = [];
  let cursor = '';
  for (let page = 1; page <= 20; page++) {
    const json = await fetchPage(date, next, cursor, true); // 화면에서 기다리는 요청이라 줄 앞으로
    for (const it of json.items || []) if (String(it.createdAt || '').startsWith(date)) items.push(it);
    if (!json.hasMore || !json.nextCursor) break;
    cursor = json.nextCursor;
  }
  dayCache.set(date, { at: Date.now(), items });
  if (dayCache.size > 20) dayCache.delete(dayCache.keys().next().value);
  return items;
}

// 시청자별로 묶어서, 마지막으로 제재당한 순서대로.
// ---- 사람별 이상호 방송 제재 횟수 (전체 기간, 🔍 창과 같은 기준) ----
// 오늘 제재당한 시청자 카드의 라벨용. 트래키파이에 사람마다 한 번씩 물어봐야 해서 줄 맨 뒤에서 천천히 채우고,
// 받은 결과는 저장해 둔다. 그 사람이 받은 마지막 제재보다 먼저 센 결과면 다시 센다.
// ---- 사람별 '모든 방송' 제재 요약 (3페이지 '전체 방송' 순위용) ----
// 트래키파이에 사람마다 물어봐야 해서, 순위 화면을 누군가 보고 있을 때만 한 번에 몇 명씩 천천히 채운다.
// 받은 결과는 저장해 두고 하루가 지나면 다시 받는다.
const SUM_KEY = 'userSummaries';
const SUM_TTL_MS = 24 * 3600 * 1000;
const SUM_BATCH = 5; // 한 번에 줄 세우는 최대 인원
let sums = null; // id → { t, k, m, s(제재한 스트리머 수), at }
const sumPending = new Set();
let sumSaveTimer = null;
async function loadSums() {
  if (!sums) sums = (await getState(SUM_KEY, null)) || {};
  return sums;
}
function saveSumsSoon() {
  if (sumSaveTimer) return;
  sumSaveTimer = setTimeout(async () => {
    sumSaveTimer = null;
    const ids = Object.keys(sums);
    if (ids.length > 5000) ids.sort((a, b) => sums[a].at - sums[b].at).slice(0, ids.length - 5000).forEach((id) => delete sums[id]);
    try { await setState(SUM_KEY, sums); } catch (e) { console.error('[watch] 요약 저장 실패:', e.message); }
  }, 10000);
}
function wantSummary(id) {
  const c = sums[id];
  if (c && Date.now() - c.at < SUM_TTL_MS) return c;
  if (!sumPending.has(id) && sumPending.size < SUM_BATCH) {
    sumPending.add(id);
    tkFetch(`https://www.trackify.kr/api/v1/p/soop/sanctions/user/${encodeURIComponent(id)}/summary`)
      .then((j) => { sums[id] = { t: j.total || 0, k: j.kick || 0, m: j.mute || 0, s: j.streamerCount || 0, at: Date.now() }; saveSumsSoon(); })
      .catch((e) => console.error('[watch] 요약 받기 실패', id, e.message))
      .finally(() => sumPending.delete(id));
  }
  return c || null; // 오래된 값이라도 있으면 일단 쓴다
}

const CH_KEY = 'channelCounts';
let chCounts = null; // id → { k, m, at(KST 문자열: 센 시각) }
const chPending = new Set();
let chSaveTimer = null;
async function loadChCounts() {
  if (!chCounts) chCounts = (await getState(CH_KEY, null)) || {};
  return chCounts;
}
function saveChCountsSoon() {
  if (chSaveTimer) return;
  chSaveTimer = setTimeout(async () => {
    chSaveTimer = null;
    const ids = Object.keys(chCounts);
    if (ids.length > 5000) { // 오래 안 본 사람부터 정리
      ids.sort((a, b) => (chCounts[a].at < chCounts[b].at ? -1 : 1)).slice(0, ids.length - 5000).forEach((id) => delete chCounts[id]);
    }
    try { await setState(CH_KEY, chCounts); } catch (e) { console.error('[watch] 제재 횟수 저장 실패:', e.message); }
  }, 10000);
}
async function countChannel(id, urgent = false) {
  let k = 0, m = 0;
  const at = kstString();
  for (let page = 1; page <= 20; page++) {
    const json = await tkFetch(`https://www.trackify.kr/api/v1/p/soop/sanctions?userId=${encodeURIComponent(id)}&broadUserId=${STREAMER}&page=${page}&size=50`, { urgent });
    for (const it of json.data || []) {
      if (it.broadUserId && it.broadUserId !== STREAMER) continue;
      if (it.type === 'K') k++; else m++;
    }
    if (!json.more) break;
  }
  chCounts[id] = { k, m, at };
  saveChCountsSoon();
  return chCounts[id];
}
// 아직 안 셌거나, 센 뒤에 새로 제재를 받은 사람만 줄에 세운다
function wantChCount(id, lastSanctionAt) {
  const c = chCounts[id];
  if (c && c.at >= lastSanctionAt) return c;
  if (!chPending.has(id)) {
    chPending.add(id);
    countChannel(id).catch((e) => console.error('[watch] 제재 횟수 세기 실패', id, e.message)).finally(() => chPending.delete(id));
  }
  return c && { ...c, stale: true };
}

async function daySanctions(date) {
  await loadChCounts();
  const present = chatStatus.state === 'live' ? presentUsers() : new Map();
  const byId = new Map();
  for (const it of await fetchDay(date)) {
    const id = normId(it.userId);
    if (!id) continue;
    let u = byId.get(id);
    if (!u) byId.set(id, (u = { id, nick: it.userNick || id, kicks: 0, mutes: 0, last: '', sanctions: [] }));
    if (it.type === 'K') u.kicks++; else u.mutes++;
    if (it.createdAt > u.last) { u.last = it.createdAt; u.nick = it.userNick || u.nick; }
    u.sanctions.push({
      type: it.type === 'K' ? 'K' : 'M',
      at: it.createdAt,
      by: it.actorUserNick || '',
      muteSeconds: it.muteSeconds || 0,
      messages: (it.recentMessages || []).map((m) => ({ at: m.at, text: m.text })),
    });
  }
  const list = [...byId.values()].map((u) => {
    u.sanctions.sort((a, b) => (a.at < b.at ? 1 : -1));
    u.inRoom = present.has(u.id);
    const ni = nickInfo(u.id, u.nick);
    u.nick = ni.nick;
    u.oldNick = ni.prev;
    // 이 방송 최근 90일: 저장해 둔 기록(15분마다 갱신)에 아직 안 들어온 그날 제재까지 합쳐서 센다
    const seen = new Set();
    let k90 = 0, m90 = 0;
    const count = (type, at) => {
      if (seen.has(type + '|' + at)) return;
      seen.add(type + '|' + at);
      if (type === 'K') k90++; else m90++;
    };
    const since90 = kstString(-KEEP_DAYS);
    for (const it of byUser.get(u.id) || []) { if (it[3] < since90) break; count(it[2], it[3]); }
    for (const x of u.sanctions) count(x.type, x.at);
    u.kicks90 = k90;
    u.mutes90 = m90;
    u.total90 = k90 + m90;
    const ch = wantChCount(u.id, u.last);
    u.channel = ch ? { kicks: ch.k, mutes: ch.m, total: ch.k + ch.m, updating: Boolean(ch.stale) } : null;
    return u;
  });
  list.sort((a, b) => (a.last < b.last ? 1 : -1));
  const total = list.reduce((s, u) => s + u.kicks + u.mutes, 0);
  return { date, today: kstString().slice(0, 10), total, people: list.length, list };
}

function mount(app) {
  // 🔍 버튼: 트래키파이 '유저 제재 이력 부검'과 같은 데이터. 다른 방송에서 받은 제재까지 전부, 제재 직전 채팅 포함.
  // page 는 1부터. 첫 페이지일 때만 요약(총 제재·스트리머별 횟수)을 같이 준다. 같은 요청은 2분 동안 다시 쓴다.
  const lookupCache = new Map();
  const TRACKIFY = 'https://www.trackify.kr/api/v1/p/soop';
  async function trackifyGet(path) {
    const hit = lookupCache.get(path);
    if (hit && Date.now() - hit.at < 2 * 60 * 1000) return hit.json;
    const json = await tkFetch(TRACKIFY + path, { urgent: true });
    lookupCache.set(path, { at: Date.now(), json });
    if (lookupCache.size > 200) lookupCache.delete(lookupCache.keys().next().value);
    return json;
  }
  app.get('/api/sanctions/lookup', async (req, res) => {
    const id = normId(String(req.query.id || '').trim());
    if (!/^[A-Za-z0-9_]{1,40}$/.test(id)) return res.status(400).json({ error: '아이디를 확인해주세요' });
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const onlyHere = req.query.channel === '1'; // 이상호 방송에서 받은 제재만
    try {
      if (onlyHere) await loadChCounts();
      const [summary, list, here] = await Promise.all([
        page === 1 ? trackifyGet(`/sanctions/user/${id}/summary`) : null,
        trackifyGet(`/sanctions?userId=${id}&page=${page}&size=20` + (onlyHere ? `&broadUserId=${STREAMER}` : '')),
        onlyHere && page === 1 ? countChannel(id, true) : null,
      ]);
      res.json({
        id,
        page,
        total: list.total || 0,
        more: Boolean(list.more),
        inRoom: chatStatus.state === 'live' && presentUsers().has(id),
        ...(() => { const ni = nickInfo(id, summary && summary.userNick); return { nickNow: ni.nick, prevNick: ni.prev }; })(),
        periods: page === 1 ? channelPeriods(id) : null,
        channel: here && { total: here.k + here.m, kicks: here.k, mutes: here.m },
        summary: summary && {
          nick: summary.userNick || '',
          total: summary.total || 0,
          kicks: summary.kick || 0,
          mutes: summary.mute || 0,
          streamerCount: summary.streamerCount || 0,
          topStreamers: (summary.topStreamers || []).map((s) => ({ id: s.broadUserId, nick: s.nick, count: s.cnt })),
        },
        items: (list.data || []).map((it) => ({
          at: it.createdAt,
          type: it.type === 'K' ? 'K' : 'M',
          streamerId: it.broadUserId,
          streamer: it.broadUserNick || it.broadUserId,
          by: it.actorUserNick || '',
          muteSeconds: it.muteSeconds || 0,
          nick: it.userNick || '',
          messages: (it.recentMessages || []).map((m) => ({ at: m.at, text: m.text })),
        })),
      });
    } catch (e) {
      res.status(502).json({ error: '트래키파이에서 제재 이력을 받지 못했습니다: ' + e.message });
    }
  });

  // 제재 순위 (3페이지): 저장해 둔 이 방송 제재 기록(최근 90일)에서 기간 안의 제재를 사람별로 센다.
  // days=all 이면 저장해 둔 전체 기간. scope=all 이면 '모든 방송' 숫자로 순위를 매긴다:
  // 이 기간에 이상호 방송에서 제재받은 사람 중 이상호 방송 제재가 많은 상위 RANK_POOL 명을 후보로,
  // 그 사람들이 모든 방송에서 받은 제재(트래키파이 요약)로 다시 정렬한다. 요약은 천천히 채워진다.
  const RANK_POOL = 300;
  app.get('/api/sanctions/ranking', async (req, res) => {
    await ensureLoaded();
    const allTime = req.query.days === 'all';
    const days = allTime ? 'all' : Math.min(KEEP_DAYS, Math.max(1, parseInt(req.query.days, 10) || 30));
    const scope = req.query.scope === 'all' ? 'all' : 'here';
    const sort = ['total', 'kicks', 'mutes'].includes(req.query.sort) ? req.query.sort : 'total';
    const limit = Math.min(500, Math.max(10, parseInt(req.query.limit, 10) || 100));
    const cutoff = allTime ? STORE_FROM : kstString(-days);
    const present = chatStatus.state === 'live' ? presentUsers() : new Map();
    let rows = [];
    let sanctionCount = 0;
    for (const [id, items] of byUser) {
      let kicks = 0, mutes = 0, last = '', nick = '';
      for (const it of items) { // 최신순
        if (it[3] < cutoff) break;
        if (it[2] === 'K') kicks++; else mutes++;
        if (!last) { last = it[3]; nick = it[1]; }
      }
      const total = kicks + mutes;
      if (!total) continue;
      sanctionCount += total;
      const ni = nickInfo(id, nick);
      rows.push({ id, nick: ni.nick, oldNick: ni.prev, total, kicks, mutes, last, inRoom: present.has(id) });
    }
    let progress = null;
    if (scope === 'all') {
      await loadSums();
      rows.sort((a, b) => b.total - a.total || (a.last < b.last ? 1 : -1));
      const pool = rows.slice(0, RANK_POOL);
      const ranked = [];
      for (const r of pool) {
        const sm = wantSummary(r.id);
        if (!sm) continue;
        // 이상호 방송 숫자는 here 로 따로 남기고, 순위용 숫자는 모든 방송 기준으로 바꾼다
        ranked.push({ ...r, here: { total: r.total, kicks: r.kicks, mutes: r.mutes }, total: sm.t, kicks: sm.k, mutes: sm.m, streamers: sm.s });
      }
      progress = { checked: ranked.length, pool: pool.length };
      rows = ranked;
    }
    // 고른 기준 → 전체 → 최근 제재 순으로 정렬. 같은 숫자면 같은 순위.
    rows.sort((a, b) => b[sort] - a[sort] || b.total - a.total || (a.last < b.last ? 1 : -1));
    let rank = 0, prev = null;
    rows.forEach((r, i) => { if (r[sort] !== prev) { rank = i + 1; prev = r[sort]; } r.rank = rank; });
    const oldest = sanctions.items.length ? sanctions.items[sanctions.items.length - 1][3].slice(0, 10) : '';
    res.json({
      days, sort, scope, syncedAt: sanctions.syncedAt, people: scope === 'all' ? progress.pool : rows.length, sanctions: sanctionCount,
      progress, history: { from: oldest, complete: Boolean(sanctions.complete), filling: backfilling },
      list: rows.slice(0, limit),
    });
  });

  // 이 방송에서 받은 최근 90일 제재만 (저장해 둔 기록에서).
  app.get('/api/sanctions/user', async (req, res) => {
    await ensureLoaded();
    const id = normId(String(req.query.id || '').trim());
    if (!id) return res.status(400).json({ error: '아이디가 필요합니다' });
    const since90 = kstString(-KEEP_DAYS);
    const items = (byUser.get(id) || []).filter((it) => it[3] >= since90);
    const kicks = items.filter((it) => it[2] === 'K').length;
    res.json({
      id,
      nick: items.length ? items[0][1] : '',
      keepDays: KEEP_DAYS,
      syncedAt: sanctions.syncedAt,
      kicks,
      mutes: items.length - kicks,
      inRoom: chatStatus.state === 'live' && presentUsers().has(id),
      items: items.map((it) => ({ type: it[2], at: it[3], by: it[4] })),
    });
  });

  app.get('/api/sanctions/day', async (req, res) => {
    await ensureLoaded();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? req.query.date : kstString().slice(0, 10);
    try {
      res.json(await daySanctions(date));
    } catch (e) {
      res.status(502).json({ error: '트래키파이에서 제재 기록을 받지 못했습니다: ' + e.message });
    }
  });

  // ---- 주의 시청자 API ----
  function wlView() {
    const present = chatStatus.state === 'live' ? presentUsers() : new Map();
    return watchlist.map((w) => {
      const ni = nickInfo(w.id, w.nick);
      const inRoom = present.has(w.id);
      return { ...w, nick: ni.nick, prevNick: ni.prev, inRoom, chatCount: (wlChats[w.id] || []).length,
        joinedAt: inRoom ? ((present.get(w.id) || {}).joinedAt || w.lastJoinAt || 0) : 0 };
    });
  }
  let wlFixAt = 0;
  app.get('/api/watchlist', async (req, res) => {
    await ensureLoaded();
    if (Date.now() - wlFixAt > 3 * 60 * 1000) { wlFixAt = Date.now(); try { wlFixNickIds(); } catch (e) { console.error('[watchlist] 아이디 고치기 실패', e.message); } }
    res.json({ status: chatStatus, list: wlView(), seq: wlSeq, alerts: wlAlerts.slice(-100).reverse() });
  });
  // 화면이 몇 초마다 부른다: since 다음 알림만 (최신순)
  app.get('/api/watchlist/alerts', async (req, res) => {
    await ensureLoaded();
    const since = parseInt(req.query.since, 10) || 0;
    res.json({ seq: wlSeq, alerts: wlAlerts.filter((a) => a.seq > since).reverse() });
  });
  // 알림 지우기 (하나 / 전체). 아래 /api/watchlist/:id 보다 먼저 등록해야 'alerts' 가 아이디로 잡히지 않는다.
  app.delete('/api/watchlist/alerts', async (req, res) => {
    await ensureLoaded();
    wlAlerts = [];
    wlAlertRewrite = true;
    wlSaveSoon();
    res.json({ ok: true, seq: wlSeq, alerts: [] });
  });
  app.delete('/api/watchlist/alerts/:seq', async (req, res) => {
    await ensureLoaded();
    const seq = parseInt(req.params.seq, 10);
    wlAlerts = wlAlerts.filter((x) => x.seq !== seq);
    wlAlertRewrite = true;
    wlSaveSoon();
    res.json({ ok: true, seq: wlSeq, alerts: wlAlerts.slice(-100).reverse() });
  });
  // 추가: 아이디 또는 닉네임. 닉네임이면 지금 참여자·제재 기록에서 아이디를 찾는다.
  app.post('/api/watchlist', async (req, res) => {
    await ensureLoaded();
    const q = String((req.body || {}).q || '').trim();
    const memo = String((req.body || {}).memo || '').trim().slice(0, 100);
    if (!q) return res.status(400).json({ error: '아이디나 닉네임을 입력해주세요' });
    // 1) 본 적 있는 아이디 → 2) 닉네임으로 아이디 찾기 (지금 참여 중 · 24시간 안에 나간 · 7일 채팅 · 제재 기록)
    // 3) 둘 다 아니고 아이디 모양이면 아직 본 적 없는 아이디로 추가 (닉네임이었다면 그 사람이 보이면 아이디로 고친다)
    let id = '', guessed = false;
    const present = presentUsers(), people = knownPeople(), qid = normId(q);
    if (people.has(qid)) id = qid;
    else if (people.has(qid.toLowerCase())) id = qid.toLowerCase();
    if (!id) {
      const byNick = idsByNick(people, q);
      if (byNick.length === 1) id = byNick[0];
      else if (byNick.length > 1) return res.status(409).json({ error: '"' + q + '" 닉네임이 여러 명이에요. 아이디로 추가해주세요: ' + byNick.slice(0, 10).join(', ') });
    }
    if (!id && /^[A-Za-z0-9_]{3,40}$/.test(q)) { id = q.toLowerCase(); guessed = true; }
    if (!id) return res.status(404).json({ error: '"' + q + '" 닉네임인 시청자를 찾지 못했어요 (지금 참여 중 · 24시간 안에 나간 · 7일 안에 채팅 친 사람 중). 아이디로 추가해주세요.' });
    const nick = (present.get(id) || {}).nick || nickInfo(id).nick;
    const old = watchlist.find((w) => w.id === id);
    if (old) { if (memo) old.memo = memo; }
    else watchlist.unshift({ id, nick: nick !== id ? nick : '', memo, addedAt: Date.now(), lastChatAt: 0 });
    wlRebuild();
    wlSaveSoon();
    res.json({ ok: true, id, nick: nick !== id ? nick : '', added: !old, guessed, list: wlView() });
  });
  app.post('/api/watchlist/:id', async (req, res) => {
    await ensureLoaded();
    const w = watchlist.find((x) => x.id === req.params.id);
    if (!w) return res.status(404).json({ error: '목록에 없는 아이디예요' });
    w.memo = String((req.body || {}).memo || '').trim().slice(0, 100);
    wlSaveSoon();
    res.json({ ok: true, list: wlView() });
  });
  app.delete('/api/watchlist/:id', async (req, res) => {
    await ensureLoaded();
    watchlist = watchlist.filter((x) => x.id !== req.params.id);
    wlRebuild();
    wlSaveSoon();
    res.json({ ok: true, list: wlView() });
  });

  // 지금 방송 참여자를 아이디·닉네임으로 찾기 (참여자 검색 페이지).
  // 정확히 같은 것 → 앞부분이 같은 것 → 들어 있는 것 순서, 최대 100명.
  // 1 시청자 검색: 지금 방송에 있는 시청자 + 최근 24시간 안에 들어왔다 나간(강퇴 포함) 시청자를 아이디·닉네임으로.
  // 정확히 같은 것 → 앞부분이 같은 것 → 들어 있는 것, 그 안에서 참여 중이 먼저. 최대 100명. 채팅 기록(7일) 줄 수도 같이.
  app.get('/api/viewers/search', async (req, res) => {
    await ensureLoaded();
    const q = String(req.query.q || '').trim().toLowerCase();
    const live = chatStatus.state === 'live';
    const present = live ? presentUsers() : new Map();
    departedPrune();
    const out = { status: chatStatus, viewerCount: present.size, departedCount: departed.size, q, total: 0, list: [] };
    if (!q) return res.json(out);
    const scoreOf = (id, nick) => {
      const lid = id.toLowerCase(), lnick = String(nick || '').toLowerCase();
      if (lid === q || lnick === q) return 0;
      if (lid.startsWith(q) || lnick.startsWith(q)) return 1;
      if (lid.includes(q) || lnick.includes(q)) return 2;
      return -1;
    };
    const hits = [];
    for (const [id, v] of present) { const sc = scoreOf(id, v.nick); if (sc >= 0) hits.push({ id, v, score: sc, here: true }); }
    for (const [id, d] of departed) { if (present.has(id)) continue; const sc = scoreOf(id, d.nick); if (sc >= 0) hits.push({ id, d, score: sc, here: false }); }
    // 입장·퇴장 기록이 없어도(기록 시작 전에 나갔거나, 서버가 다시 켜지기 전) 최근 7일 안에 채팅을 친 사람은 찾는다
    const lastChat = new Map(); // 아이디 → { nick, at }
    for (let i = chatLog.length - 1; i >= 0; i--) { const r = chatLog[i]; if (!lastChat.has(r[1])) lastChat.set(r[1], { nick: r[2], at: r[0] }); }
    for (const [id, c] of lastChat) {
      if (present.has(id) || departed.has(id)) continue;
      const sc = scoreOf(id, c.nick);
      if (sc >= 0) hits.push({ id, d: { nick: c.nick, joinedAt: 0, leftAt: 0, kicked: false }, chatOnly: c.at, score: sc, here: false });
    }
    const rank = (h) => (h.here ? 0 : h.chatOnly ? 2 : 1);
    hits.sort((a, b) => a.score - b.score || rank(a) - rank(b) ||
      (a.here ? (a.v.nick || '').localeCompare(b.v.nick || '') : a.chatOnly ? b.chatOnly - a.chatOnly : b.d.leftAt - a.d.leftAt));
    out.total = hits.length;
    const shown = hits.slice(0, 100);
    // 보여줄 사람들의 채팅 줄 수 (채팅 기록을 한 번만 훑는다)
    const want = new Set(shown.map((h) => h.id));
    const chatN = new Map();
    for (const r of chatLog) if (want.has(r[1])) chatN.set(r[1], (chatN.get(r[1]) || 0) + 1);
    out.list = shown.map(({ id, v, d, here, chatOnly }) => {
      const f = (v && v.flag) || 0;
      const nick = here ? (v.nick || id) : (nickNow.get(id) || d.nick || id);
      return {
        id,
        nick,
        prevNick: nickInfo(id, nick).prev,
        inRoom: here,
        joinedAt: here ? v.joinedAt : d.joinedAt,
        leftAt: here ? 0 : d.leftAt,
        kicked: !here && Boolean(d.kicked),
        lastChatAt: chatOnly || (lastChat.get(id) || {}).at || 0, // 마지막 채팅 시각 (채팅만 남은 사람 표시용)
        chatOnly: Boolean(chatOnly),
        manager: managerIds.has(id),
        fanclub: Boolean(f & FLAG_FANCLUB),
        topfan: Boolean(f & FLAG_TOPFAN),
        subscriber: Boolean(f & FLAG_SUBSCRIBER),
        watched: watchSet.has(id),
        chats: chatN.get(id) || 0,
        sanctionsAll: { total: 0, kicks: 0, mutes: 0 }, // 트래키파이 꺼짐
      };
    });
    res.json(out);
  });

  // SOOP 방송 화면 '채팅 참여 인원' 창에 붙는 검색칸(soop-search.user.js)이 부른다.
  // SOOP 목록은 보이는 줄만 그려서 찾을 수 없으니, 이 서버가 아는 지금 채팅방 참여자에서 찾는다.
  // grade 는 SOOP 목록과 같은 이름(bj·manager·topfan·gudok·fan·user): 결과를 누르면 SOOP 원래 메뉴(강퇴 등)가 뜨게.
  app.get('/api/soop/search', async (req, res) => {
    await ensureLoaded();
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 40);
    const live = chatStatus.state === 'live';
    const present = live ? presentUsers() : new Map();
    const out = { live, viewerCount: present.size, q, total: 0, list: [] };
    if (!q) return res.json(out);
    const hits = [];
    for (const [id, v] of present) {
      const lid = id.toLowerCase(), lnick = String(v.nick || '').toLowerCase();
      const sc = lid === q || lnick === q ? 0 : lid.startsWith(q) || lnick.startsWith(q) ? 1 : lid.includes(q) || lnick.includes(q) ? 2 : -1;
      if (sc >= 0) hits.push({ id, v, sc });
    }
    hits.sort((a, b) => a.sc - b.sc || String(a.v.nick || '').localeCompare(String(b.v.nick || '')));
    out.total = hits.length;
    out.list = hits.slice(0, 30).map(({ id, v }) => {
      const f = v.flag || 0;
      const grade = id === STREAMER ? 'bj' : managerIds.has(id) ? 'manager' : f & FLAG_TOPFAN ? 'topfan'
        : f & FLAG_SUBSCRIBER ? 'gudok' : f & FLAG_FANCLUB ? 'fan' : 'user';
      return { id, nick: v.nick || id, grade, watched: watchSet.has(id), joinedAt: v.joinedAt || 0 };
    });
    res.json(out);
  });

  // 검색칸 스크립트가 30초마다 부른다: 지금 매크로로 보이는 매니저 (SOOP '채팅 참여 인원' 창 매니저 줄에 🤖 표시)
  app.get('/api/soop/macro', async (req, res) => {
    const list = [];
    for (const id of managerIds) {
      const m = macroOf(id);
      if (m) list.push({ id, nick: nickNow.get(id) || id, reason: m.reason, at: m.at, sample: m.sample });
    }
    res.json({ list });
  });

  // 같은 스크립트가 1분마다 부른다: 주의 시청자 아이디·닉네임·메모 (SOOP 채팅창에서 그 사람 채팅에 ⭐ 표시)
  app.get('/api/soop/watchlist', async (req, res) => {
    await ensureLoaded();
    res.json({ list: watchlist.map((w) => ({ id: w.id, nick: nickInfo(w.id, w.nick).nick || w.nick || w.id, memo: w.memo || '' })) });
  });

  // 강퇴한 매니저 자동 확인 스크립트(soop-kick.user.js): 물어보기 · 읽은 목록 보내기
  app.get('/api/soop/kicks', async (req, res) => {
    await ensureLoaded();
    res.json({ ask: kickAsk() });
  });
  app.post('/api/soop/kicks', async (req, res) => {
    await ensureLoaded();
    res.json({ filled: kickFill((req.body || {}).list) });
  });

  // 채팅 기록 안내 (참여자 검색 페이지의 ! 버튼): 저장 기간·최대 줄 수·지금 모인 양
  function chatInfo() {
    return { keepDays: Math.round(CHAT_KEEP_MS / 86400000), max: CHAT_MAX, stored: chatLog.length, since: chatLog.length ? chatLog[0][0] : 0, status: chatStatus };
  }
  app.get('/api/chat/info', async (req, res) => {
    await ensureLoaded();
    res.json(chatInfo());
  });
  // 한 시청자가 최근에 친 채팅 (💬 버튼). 최신순, 최대 500줄. 금지 단어가 들어간 줄은 화면에서 강조한다.
  app.get('/api/chat/user', async (req, res) => {
    await ensureLoaded();
    const id = normId(String(req.query.id || '').trim());
    if (!id) return res.status(400).json({ error: '아이디가 필요해요' });
    // 채팅 기록(7일) + 주의 시청자 채팅(기간 제한 없이 최근 1000줄)을 합쳐 최신순, 겹치는 줄은 하나로
    const seen = new Set();
    const all = [];
    for (const r of chatLog) if (r[1] === id) { const k = r[0] + '|' + r[3]; if (!seen.has(k)) { seen.add(k); all.push({ ts: r[0], nick: r[2] || id, message: r[3] }); } }
    for (const r of wlChats[id] || []) { const k = r[0] + '|' + r[2]; if (!seen.has(k)) { seen.add(k); all.push({ ts: r[0], nick: r[1] || id, message: r[2] }); } }
    all.sort((a, b) => b.ts - a.ts);
    const total = all.length;
    const list = all.slice(0, 500);
    const ni = nickInfo(id, list[0] && list[0].nick);
    const present = chatStatus.state === 'live' ? presentUsers() : new Map();
    res.json({
      ...chatInfo(),
      id, nick: ni.nick, prevNick: ni.prev, inRoom: present.has(id), watched: watchSet.has(id),
      total, list,
      banned: bannedWords.map((b) => bwNorm(b.w)).filter(Boolean),
    });
  });

  // 한 채팅의 앞뒤 채팅 (금지 단어 탭 '↕ 앞뒤'): 채팅방 전체에서 그 줄 앞 n줄 + 그 줄 + 뒤 n줄, 오래된 → 최신
  app.get('/api/chat/around', async (req, res) => {
    await ensureLoaded();
    const ts = Number(req.query.ts), id = normId(String(req.query.id || '').trim());
    const n = Math.min(50, Math.max(1, parseInt(req.query.n, 10) || 10));
    const at = chatLog.findIndex((r) => r[0] === ts && r[1] === id);
    if (at < 0) return res.status(404).json({ error: '이 채팅은 기록에서 지워졌어요 (최근 7일 · 최대 30만 줄만 남아요)' });
    const from = Math.max(0, at - n), to = Math.min(chatLog.length, at + n + 1);
    res.json({
      n, at: at - from, before: from, after: chatLog.length - to,
      list: chatLog.slice(from, to).map((r) => ({ ts: r[0], id: r[1], nick: r[2] || r[1], message: r[3] })),
      banned: bannedWords.map((b) => bwNorm(b.w)).filter(Boolean),
    });
  });

  // 채팅 내용으로 친 사람 찾기 (예전 '채팅 검색' 탭, 지금은 화면에서 안 씀). 최신순, 최대 200줄.
  app.get('/api/chat/search', async (req, res) => {
    await ensureLoaded();
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 100);
    const present = chatStatus.state === 'live' ? presentUsers() : new Map();
    const out = { status: chatStatus, q, stored: chatLog.length, since: chatLog.length ? chatLog[0][0] : 0, total: 0, people: 0, list: [] };
    if (!q) return res.json(out);
    const ids = new Set();
    for (let i = chatLog.length - 1; i >= 0; i--) {
      const r = chatLog[i];
      if (!r[3].toLowerCase().includes(q)) continue;
      out.total++;
      ids.add(r[1]);
      if (out.list.length < 200) out.list.push({ ts: r[0], id: r[1], nick: r[2] || r[1], message: r[3] });
    }
    out.people = ids.size;
    for (const it of out.list) {
      const ni = nickInfo(it.id, it.nick);
      it.nickNow = ni.nick; // 그 뒤 닉네임을 바꿨으면 지금 닉네임
      it.inRoom = present.has(it.id);
      it.watched = watchSet.has(it.id);
    }
    res.json(out);
  });

  // 금지 단어 목록 + 그 단어를 친 시청자·채팅. word 를 주면 그 단어만, 없으면 모든 금지 단어.
  async function bwView(word) {
    const present = chatStatus.state === 'live' ? presentUsers() : new Map();
    const keys = bannedWords.map((b) => bwNorm(b.w)).filter(Boolean);
    const counts = new Map(keys.map((k) => [k, 0]));
    const only = word ? bwNorm(word) : '';
    const people = new Map(); // id → { id, nick, count, words:Set, last }
    const list = [];
    let total = 0;
    for (let i = bwHitLog.length - 1; i >= 0; i--) {
      const r = bwHitLog[i];
      const m = bwNorm(r[3]);
      const hit = keys.filter((k) => m.includes(k));
      if (!hit.length) continue;
      for (const k of hit) counts.set(k, counts.get(k) + 1);
      if (only && !hit.includes(only)) continue;
      total++;
      let p = people.get(r[1]);
      if (!p) { p = { id: r[1], nick: r[2] || r[1], count: 0, words: new Set(), last: r[0] }; people.set(r[1], p); }
      p.count++;
      hit.forEach((k) => p.words.add(k));
      if (list.length < 300) list.push({ ts: r[0], id: r[1], nick: r[2] || r[1], message: r[3], words: hit });
    }
    const decorate = (it) => {
      it.nickNow = nickInfo(it.id, it.nick).nick;
      it.inRoom = present.has(it.id);
      it.watched = watchSet.has(it.id);
      return it;
    };
    return {
      status: chatStatus,
      stored: chatLog.length,
      since: chatLog.length ? chatLog[0][0] : 0,
      word: only,
      words: bannedWords.map((b) => ({ w: b.w, at: b.at, count: counts.get(bwNorm(b.w)) || 0 })),
      total,
      people: [...people.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, 200)
        .map((p) => decorate({ ...p, words: [...p.words] })),
      list: list.map(decorate),
    };
  }
  app.get('/api/banned-words', async (req, res) => {
    await ensureLoaded();
    res.json(await bwView(String(req.query.word || '')));
  });
  // 📋 강퇴·채금된 시청자 기록 (최신 제재순, 30개씩, 그날 친 채팅과 함께). q = 아이디·닉네임, kind = kick·mute·word(금지 단어를 친 사람만), word = 그 단어만. 앞뒤 채팅은 하나씩 열 때만 받는다
  app.get('/api/banned-words/records', async (req, res) => {
    await ensureLoaded();
    if (req.query.rev === INST + bwRecRev) return res.json({ same: true }); // 화면이 가진 것과 같으면 목록을 다시 보내지 않는다
    const q = bwNorm(req.query.q), kind = String(req.query.kind || ''), word = bwNorm(req.query.word), max = Math.min(BWS_MAX, Math.max(30, Number(req.query.limit) || 0));
    const all = [...bwRecs.values()].filter((r) => (kind === 'word' ? r.words.length : !kind || r.acts.some((a) => a[1] === kind)) &&
      (!word || r.words.some((w) => bwNorm(w) === word)) &&
      (!q || [r.uid, r.nick, nickInfo(r.uid, r.nick).nick].some((x) => bwNorm(x).includes(q)))).sort((a, b) => lastAct(b) - lastAct(a));
    res.json({ rev: INST + bwRecRev, total: bwRecs.size, found: all.length, max: BWS_MAX, list: all.slice(0, max).map((r) => { const own = sancOwn(r); return { id: r.id, uid: r.uid, nick: r.nick, nickNow: nickInfo(r.uid, r.nick).nick, acts: sancActs(r), words: r.words, n: own.length, own: own.slice(-BWS_LIST) }; }) });
  });
  app.get('/api/banned-words/records/:id', async (req, res) => {
    await ensureLoaded();
    const r = bwRecs.get(req.params.id);
    if (!r) return res.status(404).json({ error: '다른 매니저가 지운 기록이에요' });
    res.json({ ...r, acts: sancActs(r), own: sancOwn(r), nickNow: nickInfo(r.uid, r.nick).nick });
  });
  app.delete('/api/banned-words/records/:id', async (req, res) => {
    await ensureLoaded();
    const id = req.params.id;
    if (bwRecs.has(id)) {
      try { await hashDel(BWS_KEY, [id]); } catch (e) { return res.status(503).json({ error: '지우지 못했어요: ' + e.message }); }
      bwRecs.delete(id); bwRecWait.delete(id); bwRecRev++;
    }
    res.json({ ok: true });
  });
  app.post('/api/banned-words', async (req, res) => {
    await ensureLoaded();
    const w = String((req.body || {}).word || '').trim().slice(0, 50);
    if (!bwNorm(w)) return res.status(400).json({ error: '금지 단어를 입력해주세요' });
    if (bannedWords.some((b) => bwNorm(b.w) === bwNorm(w))) return res.status(409).json({ error: '이미 있는 금지 단어예요' });
    if (bannedWords.length >= 300) return res.status(400).json({ error: '금지 단어는 300개까지예요' });
    bannedWords.push({ w, at: Date.now() });
    await setState(BW_KEY, bannedWords);
    bwHitSeed();
    res.json({ ok: true, ...(await bwView('')) });
  });
  app.delete('/api/banned-words/:word', async (req, res) => {
    await ensureLoaded();
    const k = bwNorm(req.params.word);
    bannedWords = bannedWords.filter((b) => bwNorm(b.w) !== k);
    await setState(BW_KEY, bannedWords);
    res.json({ ok: true, ...(await bwView('')) });
  });

  app.get('/api/watch', async (req, res) => {
    await ensureLoaded();
    const days = Math.min(KEEP_DAYS, Math.max(1, parseInt(req.query.days, 10) || 30));
    const min = Math.max(1, parseInt(req.query.min, 10) || 10);
    res.json(snapshot(days, min));
  });
}

// 백업으로 되돌린 뒤 주의 시청자 목록을 저장소에서 다시 읽는다
async function reloadWatchlist() {
  const wl = await getState(WL_KEY, []);
  watchlist = Array.isArray(wl) ? wl : [];
  wlSavedSig = JSON.stringify(watchlist);
  wlRebuild();
  const bw = await getState(BW_KEY, []);
  bannedWords = Array.isArray(bw) ? bw : [];
}

module.exports = { mount, resume, managers, onChatLine, onPacketLine, onStatusLine, onTitleLine, onExit, chatSince, isLive, isRestricted, chatInfoRaw: () => ({ stored: chatLog.length, max: CHAT_MAX, since: chatLog.length ? chatLog[0][0] : 0 }), _onSanction: onSanction, _onChat: onChat, _trim: (n) => { chatLog = chatLog.slice(-n); }, _bwRecSave: bwRecSave, ready: () => ensureLoaded(), onPacket, resyncManagers, reloadWatchlist, _onChat: (c) => onChat(c), _wlSave: () => wlSave(), _macroScan: () => macroScan(true) };
