// 이상호 방송국 게시판(soop) 공지 가져오기
// 게시판 페이지가 쓰는 공개 API 에서 공지(noticeData)의 제목 · 본문 · 올린 시각 · 좋아요 수를 바로 받는다.
// (2026-12-30 전에는 크롬을 띄워 화면 글자를 읽었는데, 그때마다 서버 메모리가 470MB 까지 올라가 한도 512MB 에 닿을 뻔했다)
const BOARD_URL = 'https://www.sooplive.com/station/lshooooo/board';
const BOARD_API = 'https://api-channel.sooplive.com/v1.3/channel/lshooooo/board?perPage=20&startDate=&endDate=&field=title,contents,user_nick,user_id,hashtags&keyword=&type=all&orderBy=reg_date&page=1&bbsNo=';
const pad = (n) => String(n).padStart(2, '0');

function htmlToText(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
// 서버(Render)는 UTC 라서 한국 시간으로 맞춘다
const kstNow = () => new Date(Date.now() + 9 * 3600 * 1000);

async function runCrawl() {
  const res = await fetch(BOARD_API, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('게시판 응답 HTTP ' + res.status);
  const j = await res.json(), today = kstNow().toISOString().slice(0, 10);
  const notices = [].concat(j.noticeData || []).filter((it) => it && it.userId === 'lshooooo' && it.titleName && it.content).map((it) => {
    const text = htmlToText(it.content.content) || it.content.textContent || '';
    const short = String(it.content.summary || text).replace(/\s+/g, ' ').trim(), c = it.count || {};
    const at = String(it.regDate || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/); // 한국 시간 "2026-11-24 15:42:23"
    const key = at ? `${at[1]}-${at[2]}-${at[3]}` : today;
    return {
      dateKey: key,
      dateLabel: at ? `${Number(at[2])}월 ${Number(at[3])}일 ${at[4]}:${at[5]}` + (key === today ? ' (오늘)' : '') : `${Number(key.slice(5, 7))}월 ${Number(key.slice(8))}일경 (추정)`,
      approx: !at,
      postedAt: at ? it.regDate : '',
      title: it.titleName.trim(),
      preview: short.length > 160 ? short.slice(0, 160) + '…' : short,
      content: text.slice(0, 5000), // 전체 내용 (작업실에서 '더 보기'로 펼친다)
      likes: Number(c.likeCnt) || 0,
      comments: Number(c.commentCnt) || 0,
      views: Number(c.readCnt) || 0,
      url: it.titleNo ? `https://www.sooplive.com/station/lshooooo/post/${it.titleNo}` : BOARD_URL,
    };
  }).sort((a, b) => (a.postedAt < b.postedAt ? 1 : a.postedAt > b.postedAt ? -1 : 0)).slice(0, 15).map((n, i) => ({ id: 'n' + (i + 1), ...n }));
  const now = kstNow();
  return {
    notices,
    meta: {
      streamer: '이상호',
      boardUrl: BOARD_URL,
      crawledAtLabel: `${now.getUTCFullYear()}년 ${now.getUTCMonth() + 1}월 ${now.getUTCDate()}일 ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())} 기준`,
    },
  };
}

module.exports = { runCrawl };
