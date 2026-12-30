// ==UserScript==
// @name         이상호 매니저 작업실 · 강퇴한 매니저 자동 확인
// @namespace    lshooooo-schedule-server-kick
// @version      1.0
// @description  이상호 방송에서 강퇴가 생기면 SOOP 강제퇴장 목록을 새로 받아 누가 강퇴했는지 작업실 제재 기록에 적는다. 읽기만 한다.
// @author       __NAME__
// @match        https://play.sooplive.com/lshooooo
// @match        https://play.sooplive.com/lshooooo/*
// @grant        GM_xmlhttpRequest
// @connect      __HOST__
// @updateURL    __ORIGIN__/soop-kick.user.js?k=__TOKEN__
// @downloadURL  __ORIGIN__/soop-kick.user.js?k=__TOKEN__
// @noframes
// ==/UserScript==

// 작업실(/soop-kick.user.js)이 설치하는 사람마다 만들어 주는 파일이다. 아래 TOKEN 은 이 스크립트에만 쓰는 열쇠(1년, 자동 업데이트 때 새로 바뀜).
// 순서: 20초마다 작업실에 "누가 했는지 모르는 강퇴가 있나요?" → 작업실이 이 화면에 맡기면 SOOP 강제퇴장 목록의 새로고침 버튼(#refreshKickList)을 누름
//       → 목록(#kickList)이 채워지면 읽어서 작업실로 보냄. 매니저에게만 보이는 목록이라 매니저가 아닌 화면에서는 아무것도 하지 않는다.
// 강퇴 · 취소 버튼은 절대 누르지 않는다. 매니저가 목록 창을 직접 열어 두었으면 새로고침도 누르지 않고, 열 때 채워진 목록만 읽는다.
(function () {
  'use strict';
  var ORIGIN = '__ORIGIN__';
  var TOKEN = '__TOKEN__';
  var POLL_MS = 20 * 1000;

  function $(id) { return document.getElementById(id); }
  function here() { return /^\/lshooooo(\/|$)/i.test(location.pathname); } // 새로고침 없이 다른 방송으로 옮겼을 때
  function shown(e) { return !!e && getComputedStyle(e).display !== 'none'; }
  // 매니저로 들어와 있을 때만 SOOP 이 '강제퇴장 목록' 메뉴(#setbox_kicklist)를 켠다. 메뉴 묶음이 접혀 있어도 이 줄 자체의 display 로 안다
  function isManager() { return here() && shown($('setbox_kicklist')) && !!$('refreshKickList') && !!$('kickList'); }
  function layerOpen() { var l = $('layerKickList'); return !!l && l.getClientRects().length > 0; }

  function call(method, path, body, done) {
    GM_xmlhttpRequest({
      method: method,
      url: ORIGIN + path,
      headers: body ? { 'X-Soop-Token': TOKEN, 'Content-Type': 'application/json' } : { 'X-Soop-Token': TOKEN },
      data: body ? JSON.stringify(body) : undefined,
      timeout: 15000,
      onload: function (r) {
        if (r.status !== 200) return; // 열쇠 만료(401) 등: 작업실에서 다시 설치
        try { if (done) done(JSON.parse(r.responseText)); } catch (e) {}
      },
    });
  }

  // 목록 한 줄: li[data-date] > .nic, .time, .sysop > span(강퇴한 사람) + (매니저), .out > button[data-id] · 자동 강제퇴장이면 .sysop 이 없다
  function readList() {
    return Array.prototype.map.call($('kickList').querySelectorAll('li'), function (li) {
      var b = li.querySelector('.out button[data-id]'), s = li.querySelector('.sysop span');
      return {
        id: b ? b.getAttribute('data-id') : '',
        time: li.getAttribute('data-date') || '',
        by: s ? s.textContent.trim() : '',
        role: b ? b.getAttribute('data-role') || '' : '',
      };
    }).filter(function (x) { return x.id; });
  }

  var askedAt = 0; // 우리가 창을 안 띄우고 새로 받은 때
  var readTimer = null, sent = '';
  function onList() {
    clearTimeout(readTimer);
    readTimer = setTimeout(function () { // 목록이 길면 나눠서 오니 잠깐 기다렸다 한 번에
      if (!isManager()) return;
      var list = readList(), key = JSON.stringify(list);
      // SOOP 은 목록을 열 때 앞의 것을 지우지 않고 이어 붙인다 → 우리가 받은 것은 읽고 나서 비워 둔다 (안 그러면 두 번씩 보인다)
      if (Date.now() - askedAt < 15000 && !layerOpen()) $('kickList').textContent = '';
      if (list.length && key !== sent) { sent = key; call('POST', '/api/soop/kicks', { list: list.slice(0, 500) }); }
    }, 800);
  }
  var observed = null, mo = new MutationObserver(onList);
  function watchList() {
    var k = $('kickList');
    if (!k || k === observed) return;
    mo.disconnect();
    mo.observe(k, { childList: true });
    observed = k;
  }

  function poll() {
    watchList();
    if (!isManager() || layerOpen()) return;
    call('GET', '/api/soop/kicks', null, function (d) {
      if (!d.ask || !isManager() || layerOpen()) return;
      askedAt = Date.now(); sent = '';
      $('refreshKickList').click();
    });
  }
  setInterval(watchList, 2000);
  setInterval(poll, POLL_MS);
  setTimeout(poll, 5000);
})();
