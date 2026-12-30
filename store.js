// store.js — 상태 저장소
//
// UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN 환경변수가 설정되어 있으면
// Upstash Redis(무료, 영구 저장)를 사용합니다. Render 같은 클라우드에 배포할 때는
// 로컬 디스크가 재시작할 때마다 초기화되기 때문에 이 방식을 써야 데이터가 안전합니다.
//
// 두 환경변수가 없으면(예: 매니저 PC에서 그냥 로컬로 실행할 때) data/*.json 파일에
// 저장하는 예전 방식으로 자동 전환됩니다. 즉, 로컬 실행과 클라우드 배포 둘 다
// server.js 코드는 그대로 두고 이 파일 하나로 저장 방식만 갈아끼울 수 있습니다.

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const useRedis = Boolean(REDIS_URL && REDIS_TOKEN);

let redis = null;
if (useRedis) {
  // @upstash/redis 는 필요할 때만 로드합니다 (로컬 모드에서는 설치 안 돼 있어도 됨).
  const { Redis } = require('@upstash/redis');
  redis = new Redis({ url: REDIS_URL, token: REDIS_TOKEN });
  console.log('[store] Upstash Redis 저장소를 사용합니다 (영구 저장 O)');
} else {
  console.log('[store] 로컬 data/*.json 파일 저장소를 사용합니다.');
  console.log('[store] 클라우드에 배포할 때는 UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN 환경변수를 꼭 설정하세요. (안 하면 재시작할 때 데이터가 사라질 수 있습니다)');
}

function localFile(key) {
  return path.join(DATA_DIR, key + '.json');
}
function localRead(key, fallback) {
  try {
    return JSON.parse(fs.readFileSync(localFile(key), 'utf8'));
  } catch (e) {
    return fallback;
  }
}
function localWrite(key, value) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(localFile(key), JSON.stringify(value, null, 2), 'utf8');
}

// ---- 서버 메모리에 들고 있기 ----
// 이 서버 하나만 Upstash 에 쓰므로, 한 번 읽거나 쓴 값은 메모리에 두고 다시 묻지 않는다.
// (예전엔 작업실 화면이 20초마다 부르는 /api/state 한 번에 GET 이 8번씩 나가서,
//  2026-12-19 Upstash 무료 한도를 넘겨 읽기·쓰기가 모두 막혔다)
// 첨부 파일 내용(file_…)은 크고 드물게 읽으니 메모리에 두지 않는다.
const cache = new Map();
const cacheable = (key) => !String(key).startsWith('file_');
const clone = (v) => (v === null || typeof v !== 'object' ? v : structuredClone(v)); // 받은 쪽이 고쳐도 메모리 값은 그대로
// 읽기에 실패한 키: 기본값을 돌려주지만, 그 기본값으로 진짜 데이터를 덮어쓰지 않게 다시 읽힐 때까지 쓰기를 막는다
const readFailed = new Set();
let lastError = null; // { message, at } — 작업실 화면 위 경고용

// ---- 나가는 데이터 재기 ----
// Render bandwidth 가 늘었을 때 무엇 때문인지 바로 알 수 있게, 저장하느라 보낸 크기를 키마다 세어 한 시간에 한 번 로그에 남긴다.
// (사람·파일마다 따로 있는 키는 하나로 묶는다)
const sent = new Map(); // 이름 → { bytes, n }
const sentName = (key) => String(key).replace(/^(watchChat_|file_|backup:).*/, '$1*');
function countSent(name, bytes) {
  if (!sent.has(name) && sent.size >= 200) name = name.slice(0, 3) + '그 밖'; // 이상한 주소가 많이 와도 끝없이 늘지 않게
  const s = sent.get(name) || { bytes: 0, n: 0 };
  s.bytes += bytes; s.n++; sent.set(name, s);
}
function countSave(key, ...args) {
  // Upstash 로 보내는 모양(값을 글자로 바꾸고 통째로 한 번 더 JSON)으로 잰다
  countSent('저장 ' + sentName(key), Buffer.byteLength(JSON.stringify([key, ...args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a)))])));
}
function sentReport() {
  const rows = [...sent].sort((a, b) => b[1].bytes - a[1].bytes); sent.clear();
  const mb = (b) => (b / 1e6).toFixed(2) + 'MB';
  const part = (pre) => {
    const list = rows.filter(([k]) => k.startsWith(pre));
    return mb(list.reduce((t, [, s]) => t + s.bytes, 0)) + (list.length ? ' (' + list.slice(0, 6).map(([k, s]) => k.slice(pre.length) + ' ' + mb(s.bytes) + '·' + s.n + '번').join(', ') + ')' : '');
  };
  return '[bandwidth] 지난 1시간 · 저장 ' + part('저장 ') + ' · 화면(압축 전) ' + part('화면 ');
}
setInterval(() => { if (sent.size) console.log(sentReport()); }, 60 * 60 * 1000).unref();

async function getState(key, fallback) {
  if (useRedis) {
    if (cache.has(key)) { const v = cache.get(key); return v === null || v === undefined ? fallback : clone(v); }
    try {
      const value = await redis.get(key);
      readFailed.delete(key);
      if (cacheable(key)) cache.set(key, value === undefined ? null : value);
      return value === null || value === undefined ? fallback : clone(value);
    } catch (e) {
      readFailed.add(key);
      lastError = { message: e.message, at: Date.now() };
      console.error('[store] Redis 읽기 실패, 기본값 사용 (이 값은 저장 안 함):', e.message);
      return fallback;
    }
  }
  return localRead(key, fallback);
}

// 못 읽었으면 기본값 대신 오류를 낸다 (옛 형식에서 옮길 때: 못 읽은 걸 '없음'으로 보면 안 되니까)
async function mustGetState(key, fallback) {
  const v = await getState(key, fallback);
  if (readFailed.has(key)) throw new Error('저장소에서 "' + key + '" 를 읽지 못했어요');
  return v;
}

async function setState(key, value) {
  if (useRedis) {
    if (readFailed.has(key)) throw new Error('저장소에서 "' + key + '" 를 못 읽은 상태라 덮어쓰지 않아요 (기본값으로 진짜 데이터가 지워지지 않게)');
    countSave(key, value);
    try { await redis.set(key, value); }
    catch (e) { lastError = { message: e.message, at: Date.now() }; throw e; }
    if (cacheable(key)) cache.set(key, clone(value)); else cache.delete(key);
    return;
  }
  localWrite(key, value);
}

async function deleteState(key) {
  if (useRedis) {
    try { await redis.del(key); cache.delete(key); } catch (e) { lastError = { message: e.message, at: Date.now() }; console.error('[store] Redis 삭제 실패:', e.message); }
    return;
  }
  try { fs.unlinkSync(localFile(key)); } catch (e) { /* 이미 없으면 무시 */ }
}

// ---- 자주 바뀌는 큰 기록용: 통째로 다시 올리지 않고 바뀐 것만 보낸다 (Render 나가는 데이터 줄이기) ----
const CHUNK = 500; // 한 번에 보내는 개수
// 목록 끝에 덧붙이고, 가장 최근 max 개만 남긴다
async function listAppend(key, items, max) {
  if (!items.length) return;
  countSave(key, ...items);
  if (useRedis) {
    for (let i = 0; i < items.length; i += CHUNK) await redis.rpush(key, ...items.slice(i, i + CHUNK));
    await redis.ltrim(key, -max, -1);
    return;
  }
  localWrite(key, localRead(key, []).concat(items).slice(-max));
}
// 목록을 통째로 바꾼다 (지우기 버튼처럼 드물게). 지우기와 넣기를 한 번에 해서 중간에 끊겨도 반만 남지 않는다. items 는 500개까지
async function listReplace(key, items) {
  countSave(key, ...items);
  if (useRedis) {
    const m = redis.multi(); m.del(key);
    if (items.length) m.rpush(key, ...items);
    await m.exec();
    return;
  }
  localWrite(key, items);
}
async function listAll(key) {
  if (useRedis) { const v = await redis.lrange(key, 0, -1); return Array.isArray(v) ? v : []; }
  const v = localRead(key, []); return Array.isArray(v) ? v : [];
}
// 큰 목록 · 큰 해시는 나눠서 읽는다 (저장소는 한 번에 10MB까지만 주고받을 수 있다)
// 목록은 읽는 사이에 예전 서버가 끝에 붙이고 앞을 지우면 자리가 밀리므로, 앞 묶음과 3000개 겹치게 읽어 이어지는 자리를 찾는다.
async function listAllBig(key, step = 20000, lap = 3000) {
  if (!useRedis) return listAll(key);
  const out = [];
  for (let from = 0; ; from += step) {
    const at = Math.max(0, from - lap), v = await redis.lrange(key, at, from + step - 1);
    if (!Array.isArray(v) || !v.length) break;
    let skip = 0;
    if (out.length) {
      const last = JSON.stringify(out[out.length - 1]);
      for (let i = v.length - 1; i >= 0; i--) if (JSON.stringify(v[i]) === last) { skip = i + 1; break; }
    }
    for (let i = skip; i < v.length; i++) out.push(v[i]);
    if (v.length < from + step - at) break;
  }
  return out;
}
async function hashAllBig(key, step = 300) {
  if (!useRedis) return hashAll(key);
  const names = await redis.hkeys(key), out = {};
  for (let i = 0; i < (names || []).length; i += step) {
    const v = await redis.hmget(key, ...names.slice(i, i + step));
    for (const [k, x] of Object.entries(v || {})) if (x !== null && x !== undefined) out[k] = x;
  }
  return out;
}
// 해시: { 이름: 값 } 중 바뀐 것만 넣고, 없어진 것만 지운다
async function hashSet(key, obj) {
  const ents = Object.entries(obj);
  if (!ents.length) return;
  countSave(key, obj);
  if (useRedis) {
    for (let i = 0; i < ents.length; i += CHUNK) await redis.hset(key, Object.fromEntries(ents.slice(i, i + CHUNK)));
    return;
  }
  localWrite(key, Object.assign(localRead(key, {}), obj));
}
async function hashDel(key, fields) {
  if (!fields.length) return;
  countSave(key, fields);
  if (useRedis) {
    for (let i = 0; i < fields.length; i += CHUNK) await redis.hdel(key, ...fields.slice(i, i + CHUNK));
    return;
  }
  const o = localRead(key, {}); for (const f of fields) delete o[f]; localWrite(key, o);
}
async function hashAll(key) {
  if (useRedis) { const v = await redis.hgetall(key); return v && typeof v === 'object' ? v : {}; }
  const v = localRead(key, {}); return v && typeof v === 'object' ? v : {};
}

// 최근 10분 안에 저장소 오류가 있었으면 그 내용 (작업실 화면 위 경고)
function storeError() {
  return lastError && Date.now() - lastError.at < 10 * 60 * 1000 ? lastError.message : null;
}

module.exports = { getState, mustGetState, setState, deleteState, useRedis, listAppend, listAll, listAllBig, hashAllBig, listReplace, countSent, sentReport, hashSet, hashDel, hashAll, storeError };
