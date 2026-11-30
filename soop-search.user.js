// ==UserScript==
// @name         이상호 매니저 작업실 · 채팅 참여 인원 검색
// @namespace    lshooooo-schedule-server
// @version      1.1
// @description  SOOP '채팅 참여 인원' 창 위에 검색칸을 붙이고(누르면 SOOP 원래 메뉴), 작업실 주의 시청자의 채팅에 ⭐ 표시를 한다.
// @author       __NAME__
// @match        https://play.sooplive.com/*
// @grant        GM_xmlhttpRequest
// @connect      __HOST__
// @updateURL    __ORIGIN__/soop-search.user.js?k=__TOKEN__
// @downloadURL  __ORIGIN__/soop-search.user.js?k=__TOKEN__
// @noframes
// ==/UserScript==

// 작업실(/soop-search.user.js)이 설치하는 사람마다 만들어 주는 파일이다. 아래 TOKEN 은 이 스크립트에만 쓰는 열쇠(1년, 자동 업데이트 때 새로 바뀜).
// SOOP 의 '채팅 참여 인원' 목록은 화면에 보이는 몇 줄만 그려서 그 안에서는 찾을 수 없다.
// 그래서 작업실 서버(채팅방에 항상 붙어 있어 참여자 전체를 안다)에 물어보고, 결과를 SOOP 목록 줄과 같은 모양
// (.effective_list > div > a[user_id][grade])으로 그린다. SOOP 은 이 모양의 줄을 누르면 자기 메뉴를 띄운다.
// 강퇴·채금은 그 메뉴에서 매니저가 직접 누른다 (이 스크립트는 아무것도 대신 보내지 않는다).
(function () {
  'use strict';
  var ORIGIN = '__ORIGIN__';
  var TOKEN = '__TOKEN__';

  var css = document.createElement('style');
  css.textContent =
    '#lsq-box{padding:8px 12px 6px;border-bottom:1px solid rgba(128,128,128,.25);}' +
    '#lsq-box .lsq-in{display:flex;gap:6px;align-items:center;}' +
    '#lsq-box input{flex:1;min-width:0;font:inherit;font-size:13px;padding:6px 9px;border-radius:7px;border:1px solid rgba(128,128,128,.45);background:transparent;color:inherit;outline:none;}' +
    '#lsq-box input:focus{border-color:#0E9C8A;}' +
    '#lsq-box .lsq-x{font:inherit;font-size:12px;border:none;background:none;color:inherit;opacity:.6;cursor:pointer;padding:4px;}' +
    '#lsq-box .lsq-msg{font-size:11.5px;opacity:.7;margin:5px 2px 0;}' +
    '#lsq-box .lsq-list{position:static !important;height:auto !important;transform:none !important;max-height:210px;overflow-y:auto;margin-top:4px;}' +
    '#lsq-box .lsq-list > div > a{display:flex;align-items:center;gap:4px;padding:5px 4px;cursor:pointer;border-radius:6px;font-size:13px;}' +
    '#lsq-box .lsq-list > div > a:hover{background:rgba(128,128,128,.15);}' +
    '#lsq-box .lsq-b{font-size:10.5px;font-weight:700;border-radius:4px;padding:0 4px;line-height:16px;color:#fff;background:#888;}' +
    '#lsq-box .lsq-b.manager{background:#2F6FDB;}#lsq-box .lsq-b.topfan{background:#D93838;}#lsq-box .lsq-b.gudok{background:#8A4FD8;}#lsq-box .lsq-b.fan{background:#E08A2C;}#lsq-box .lsq-b.bj{background:#0E9C8A;}' +
    '#lsq-box .lsq-w{font-size:12px;}' +
    '#lsq-box .lsq-id{opacity:.65;}' +
    // 주의 시청자 채팅: 노란 띠 + 닉네임 앞 ⭐ + 메모
    '.chatting-list-item.lsq-watch{background:rgba(240,169,78,.16) !important;box-shadow:inset 3px 0 0 #F0A94E;border-radius:4px;}' +
    // SOOP 이 닉네임 칸의 글자 크기를 0으로 두고 안쪽만 따로 키워서, 우리 것도 크기를 꼭 정해 준다
    '.chatting-list-item .lsq-star{display:inline-block !important;margin-right:3px;font-size:12px !important;line-height:16px !important;cursor:help;}' +
    '.chatting-list-item .lsq-memo{display:inline-block !important;margin-left:4px;padding:0 5px;border-radius:4px;font-size:11px !important;line-height:16px !important;font-weight:600;color:#7A4A0E !important;background:#FBE7CE;vertical-align:1px;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}';
  document.head.appendChild(css);

  var BADGE = { bj: '스트리머', manager: 'M', topfan: '열혈', gudok: '구독', fan: '팬' };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var timer = null, seq = 0;
  function search(box, q) {
    var msg = box.querySelector('.lsq-msg'), list = box.querySelector('.lsq-list');
    q = q.trim();
    if (!q) { list.innerHTML = ''; msg.textContent = '닉네임이나 아이디를 치면 작업실 참여자 목록에서 찾아요. 누르면 SOOP 메뉴가 떠요.'; return; }
    var my = ++seq;
    msg.textContent = '찾는 중…';
    GM_xmlhttpRequest({
      method: 'GET',
      url: ORIGIN + '/api/soop/search?q=' + encodeURIComponent(q),
      headers: { 'X-Soop-Token': TOKEN },
      timeout: 15000,
      onload: function (r) {
        if (my !== seq) return; // 그새 더 친 글자가 있음
        if (r.status === 401) { msg.textContent = '작업실 열쇠가 만료됐어요. 작업실에서 검색칸을 다시 설치해 주세요.'; list.innerHTML = ''; return; }
        var d;
        try { d = JSON.parse(r.responseText); } catch (e) { msg.textContent = '작업실 응답을 읽지 못했어요 (' + r.status + ')'; return; }
        if (!d.live) { msg.textContent = '작업실이 아직 채팅방에 붙지 않았어요 (방송이 꺼져 있거나 연결 중).'; list.innerHTML = ''; return; }
        list.innerHTML = d.list.map(function (u) {
          return '<div><a user_id="' + esc(u.id) + '" user_nick="' + esc(u.nick) + '" grade="' + esc(u.grade) + '" is_subscriber="' + (u.grade === 'gudok') + '"' +
            ' tiernickname="" personalcon="" sub-month="-1" acc-sub-month="-1">' +
            (BADGE[u.grade] ? '<span class="lsq-b ' + u.grade + '">' + BADGE[u.grade] + '</span>' : '') +
            (u.watched ? '<span class="lsq-w" title="작업실 주의 시청자">⭐</span>' : '') +
            '<span class="author">' + esc(u.nick) + '</span><span class="lsq-id">(' + esc(u.id) + ')</span></a></div>';
        }).join('');
        msg.textContent = d.total
          ? '참여 중 ' + d.viewerCount.toLocaleString() + '명 중 ' + d.total + '명' + (d.total > d.list.length ? ' (위에서 ' + d.list.length + '명만)' : '') + ' · 누르면 SOOP 메뉴'
          : '지금 채팅방에 "' + q + '" 인 사람이 없어요.';
      },
      onerror: function () { if (my === seq) msg.textContent = '작업실에 연결하지 못했어요. 작업실이 잠들어 있으면 잠시 뒤 다시 쳐 보세요.'; },
      ontimeout: function () { if (my === seq) msg.textContent = '작업실 응답이 늦어요. 잠시 뒤 다시 쳐 보세요.'; },
    });
  }

  // '채팅 참여 인원' 창(#list_viewer)이 생기면 제목 줄 아래에 검색칸을 붙인다 (창이 다시 만들어지면 다시 붙임)
  function attach() {
    var lv = document.getElementById('list_viewer');
    if (!lv || lv.querySelector('#lsq-box')) return;
    var head = lv.querySelector('.area_header');
    if (!head) return;
    var box = document.createElement('div');
    box.id = 'lsq-box';
    box.innerHTML =
      '<div class="lsq-in"><input type="search" placeholder="🔎 닉네임·아이디 검색 (작업실)" autocomplete="off">' +
      '<button type="button" class="lsq-x" title="지우기">✕</button></div>' +
      '<p class="lsq-msg"></p>' +
      '<div class="effective_list lsq-list"></div>';
    head.insertAdjacentElement('afterend', box);
    var input = box.querySelector('input');
    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { search(box, input.value); }, 250);
    });
    // SOOP 채팅 단축키(예: 채팅창으로 이동)가 검색칸 입력을 가로채지 않게
    input.addEventListener('keydown', function (e) { e.stopPropagation(); });
    box.querySelector('.lsq-x').addEventListener('click', function () { input.value = ''; search(box, ''); input.focus(); });
    search(box, '');
  }
  attach();
  setInterval(attach, 1500);

  // ---- 주의 시청자 채팅 표시 ----
  // 작업실 주의 시청자 목록(1분마다 새로)에 있는 사람이 채팅하면 SOOP 채팅창 그 줄에 노란 띠·⭐·메모를 붙인다.
  // 채팅 한 줄: .chatting-list-item > .message-container > .username > button[user_id] > .author
  var watch = {}; // 아이디 → { nick, memo }
  function realId(id) { return String(id || '').replace(/\(\d+\)$/, ''); }
  function markItem(item) {
    if (!item || !item.querySelector) return;
    var btn = item.querySelector('.username button[user_id]');
    if (!btn) return;
    var w = watch[realId(btn.getAttribute('user_id'))];
    var had = item.classList.contains('lsq-watch');
    if (!w) { // 목록에서 빠진 사람: 표시 지우기
      if (had) { item.classList.remove('lsq-watch'); item.querySelectorAll('.lsq-star,.lsq-memo').forEach(function (e) { e.remove(); }); }
      return;
    }
    if (had) return;
    item.classList.add('lsq-watch');
    var tip = '작업실 주의 시청자' + (w.memo ? ' · ' + w.memo : '');
    var star = document.createElement('span');
    star.className = 'lsq-star'; star.textContent = '⭐'; star.title = tip;
    btn.insertBefore(star, btn.querySelector('.author') || btn.firstChild);
    if (w.memo) {
      var memo = document.createElement('span');
      memo.className = 'lsq-memo'; memo.textContent = w.memo; memo.title = tip;
      btn.parentNode.appendChild(memo);
    }
  }
  function markAll() {
    var area = document.getElementById('chat_area');
    if (!area) return;
    var items = area.querySelectorAll('.chatting-list-item');
    for (var i = Math.max(0, items.length - 400); i < items.length; i++) markItem(items[i]); // 최근 400줄만
  }
  function loadWatch() {
    GM_xmlhttpRequest({
      method: 'GET',
      url: ORIGIN + '/api/soop/watchlist',
      headers: { 'X-Soop-Token': TOKEN },
      timeout: 15000,
      onload: function (r) {
        if (r.status !== 200) return;
        try {
          var d = JSON.parse(r.responseText), next = {};
          d.list.forEach(function (w) { next[w.id] = { nick: w.nick, memo: w.memo }; });
          watch = next;
          markAll();
        } catch (e) {}
      },
    });
  }
  // 새 채팅이 붙을 때마다 그 줄만 본다. 채팅창이 다시 만들어지면 다시 붙인다.
  var observed = null;
  var mo = new MutationObserver(function (list) {
    for (var i = 0; i < list.length; i++) {
      var added = list[i].addedNodes;
      for (var j = 0; j < added.length; j++) {
        var n = added[j];
        if (n.nodeType !== 1) continue;
        if (n.classList.contains('chatting-list-item')) markItem(n);
        else if (n.querySelectorAll) n.querySelectorAll('.chatting-list-item').forEach(markItem);
      }
    }
  });
  function watchChat() {
    var area = document.getElementById('chat_area');
    if (!area || area === observed) return;
    mo.disconnect();
    mo.observe(area, { childList: true, subtree: true });
    observed = area;
    markAll();
  }
  loadWatch();
  setInterval(loadWatch, 60 * 1000);
  watchChat();
  setInterval(watchChat, 2000);
})();
