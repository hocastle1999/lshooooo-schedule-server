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

async function setState(key, value) {
  if (useRedis) {
    if (readFailed.has(key)) throw new Error('저장소에서 "' + key + '" 를 못 읽은 상태라 덮어쓰지 않아요 (기본값으로 진짜 데이터가 지워지지 않게)');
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
  if (useRedis) {
    for (let i = 0; i < items.length; i += CHUNK) await redis.rpush(key, ...items.slice(i, i + CHUNK));
    await redis.ltrim(key, -max, -1);
    return;
  }
  localWrite(key, localRead(key, []).concat(items).slice(-max));
}
async function listAll(key) {
  if (useRedis) { const v = await redis.lrange(key, 0, -1); return Array.isArray(v) ? v : []; }
  const v = localRead(key, []); return Array.isArray(v) ? v : [];
}
// 해시: { 이름: 값 } 중 바뀐 것만 넣고, 없어진 것만 지운다
async function hashSet(key, obj) {
  const ents = Object.entries(obj);
  if (!ents.length) return;
  if (useRedis) {
    for (let i = 0; i < ents.length; i += CHUNK) await redis.hset(key, Object.fromEntries(ents.slice(i, i + CHUNK)));
    return;
  }
  localWrite(key, Object.assign(localRead(key, {}), obj));
}
async function hashDel(key, fields) {
  if (!fields.length) return;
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

module.exports = { getState, setState, deleteState, useRedis, listAppend, listAll, hashSet, hashDel, hashAll, storeError };
