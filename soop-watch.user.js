// ==UserScript==
// @name         이상호 매니저 작업실 · 주의 시청자 채팅 표시
// @namespace    lshooooo-schedule-server-watch
// @version      1.0
// @description  작업실 주의 시청자가 SOOP 채팅창에 채팅하면 그 줄에 노란 띠·⭐·메모를 붙인다.
// @author       __NAME__
// @match        https://play.sooplive.com/*
// @grant        GM_xmlhttpRequest
// @connect      __HOST__
// @updateURL    __ORIGIN__/soop-watch.user.js?k=__TOKEN__
// @downloadURL  __ORIGIN__/soop-watch.user.js?k=__TOKEN__
// @noframes
// ==/UserScript==

// 작업실(/soop-watch.user.js)이 설치하는 사람마다 만들어 주는 파일이다. 아래 TOKEN 은 이 스크립트에만 쓰는 열쇠(1년, 자동 업데이트 때 새로 바뀜).
// 작업실 주의 시청자 목록(매니저 모두가 같이 씀)을 1분마다 받아서, 그 사람이 채팅하면 SOOP 채팅창 그 줄에 표시만 한다.
// 채팅 한 줄: .chatting-list-item > .message-container > .username > button[user_id] > .author
(function () {
  'use strict';
  var ORIGIN = '__ORIGIN__';
  var TOKEN = '__TOKEN__';

  var css = document.createElement('style');
  css.textContent =
    '.chatting-list-item.lsq-watch{background:rgba(240,169,78,.16) !important;box-shadow:inset 3px 0 0 #F0A94E;border-radius:4px;}' +
    // SOOP 이 닉네임 칸의 글자 크기를 0으로 두고 안쪽만 따로 키워서, 우리 것도 크기를 꼭 정해 준다
    '.chatting-list-item .lsq-star{display:inline-block !important;margin-right:3px;font-size:12px !important;line-height:16px !important;cursor:help;}' +
    '.chatting-list-item .lsq-memo{display:inline-block !important;margin-left:4px;padding:0 5px;border-radius:4px;font-size:11px !important;line-height:16px !important;font-weight:600;color:#7A4A0E !important;background:#FBE7CE;vertical-align:1px;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}';
  document.head.appendChild(css);

  var watch = null; // 아이디 → { nick, memo } (아직 못 받았으면 null)
  function realId(id) { return String(id || '').replace(/\(\d+\)$/, ''); }
  function markItem(item) {
    if (!watch || !item || !item.querySelector) return;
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
        if (r.status !== 200) return; // 열쇠 만료(401) 등: 작업실에서 다시 설치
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
