// ==UserScript==
// @name         이상호 매니저 작업실 · 채팅 참여 인원 검색
// @namespace    lshooooo-schedule-server
// @version      1.5
// @description  SOOP '채팅 참여 인원' 창 위에 검색칸을 붙인다. 작업실이 아는 참여자 목록에서 찾고, 결과를 누르면 SOOP 원래 메뉴(강퇴 등)가 뜨고, 옆 버튼으로 닉네임·아이디를 복사한다. 매크로 돌리는 매니저에 🤖 표시. (주의 시청자 채팅 표시는 따로: 주의 시청자 채팅 표시 스크립트)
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
    // 글자색은 SOOP 에서 물려받으면 어두운 모드에서 어두운 글자가 돼 안 보인다 → 창 배경 밝기를 보고 직접 정한다
    '#lsq-box{padding:8px 12px 6px;border-bottom:1px solid rgba(128,128,128,.25);color:#222;}' +
    '#lsq-box .lsq-msg{color:#666;}#lsq-box .lsq-id{color:#777;}' +
    '#lsq-box input::placeholder{color:#888;opacity:1;}' +
    '#lsq-box.lsq-dark{color:#ECEFF3;}' +
    '#lsq-box.lsq-dark .lsq-msg{color:#B9C0C8;}#lsq-box.lsq-dark .lsq-id{color:#A9B1BA;}' +
    '#lsq-box.lsq-dark input::placeholder{color:#9AA3AD;}' +
    '#lsq-box .lsq-in{display:flex;gap:6px;align-items:center;}' +
    '#lsq-box input{flex:1;min-width:0;font:inherit;font-size:13px;padding:6px 9px;border-radius:7px;border:1px solid rgba(128,128,128,.45);background:transparent;color:inherit;outline:none;}' +
    '#lsq-box input:focus{border-color:#0E9C8A;}' +
    '#lsq-box .lsq-x{font:inherit;font-size:12px;border:none;background:none;color:inherit;opacity:.6;cursor:pointer;padding:4px;}' +
    '#lsq-box .lsq-msg{font-size:11.5px;margin:5px 2px 0;}' +
    '#lsq-box .lsq-list{position:static !important;height:auto !important;transform:none !important;max-height:210px;overflow-y:auto;margin-top:4px;}' +
    '#lsq-box .lsq-list > div{display:flex;align-items:center;gap:3px;}' +
    '#lsq-box .lsq-list > div > a{flex:1;min-width:0;display:flex;align-items:center;gap:4px;padding:5px 4px;cursor:pointer;border-radius:6px;font-size:13px;overflow:hidden;white-space:nowrap;}' +
    '#lsq-box .lsq-cp{flex:none;font:inherit;font-size:11px;line-height:18px;padding:0 6px;border-radius:5px;border:1px solid rgba(128,128,128,.4);background:transparent;color:inherit;opacity:.75;cursor:pointer;}' +
    '#lsq-box .lsq-cp:hover{opacity:1;border-color:#0E9C8A;}' +
    '#lsq-box .lsq-cp.done{opacity:1;color:#fff;background:#0E9C8A;border-color:#0E9C8A;}' +
    '#lsq-box .lsq-list > div > a:hover{background:rgba(128,128,128,.15);}' +
    '#lsq-box .lsq-b{font-size:10.5px;font-weight:700;border-radius:4px;padding:0 4px;line-height:16px;color:#fff;background:#888;}' +
    '#lsq-box .lsq-b.manager{background:#2F6FDB;}#lsq-box .lsq-b.topfan{background:#D93838;}#lsq-box .lsq-b.gudok{background:#8A4FD8;}#lsq-box .lsq-b.fan{background:#E08A2C;}#lsq-box .lsq-b.bj{background:#0E9C8A;}' +
    '#lsq-box .lsq-w{font-size:12px;}' +
    // 매크로 돌리는 매니저 🤖 (SOOP 이 줄 안 글자 크기를 따로 정해서, 우리 것도 크기를 꼭 정해 준다)
    '#list_viewer .lsq-mac{display:inline-block !important;margin-left:5px;padding:0 5px;border-radius:4px;font-size:11px !important;line-height:16px !important;font-weight:700;color:#7A4A0E !important;background:#FBE7CE;vertical-align:1px;cursor:help;}';
  document.head.appendChild(css);

  var BADGE = { bj: '스트리머', manager: 'M', topfan: '열혈', gudok: '구독', fan: '팬' };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // 닉네임·아이디 복사 (SOOP 은 https 라 clipboard 가 되지만, 막혀 있으면 예전 방식으로)
  function copyText(t) {
    function old() {
      var ta = document.createElement('textarea');
      ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      ta.remove();
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).catch(old);
    else old();
  }

  // 창 배경이 어두운지 (투명이면 부모로 올라가며 처음 칠해진 배경을 본다)
  function isDark(el) {
    for (; el && el.nodeType === 1; el = el.parentElement) {
      var m = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
      if (!m || (m.length > 3 && +m[3] === 0)) continue;
      return (0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2]) < 128;
    }
    return false;
  }

  var timer = null, seq = 0;
  function search(box, q) {
    var msg = box.querySelector('.lsq-msg'), list = box.querySelector('.lsq-list');
    q = q.trim();
    if (!q) { list.innerHTML = ''; msg.textContent = '닉네임이나 아이디를 치면 작업실 참여자 목록에서 찾아요. 누르면 SOOP 메뉴가 뜨고, 옆 닉·ID 버튼은 복사해요.'; return; }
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
            '<span class="author">' + esc(u.nick) + '</span><span class="lsq-id">(' + esc(u.id) + ')</span></a>' +
            '<button type="button" class="lsq-cp" data-copy="' + esc(u.nick) + '" title="닉네임 복사">닉</button>' +
            (u.id !== u.nick ? '<button type="button" class="lsq-cp" data-copy="' + esc(u.id) + '" title="아이디 복사">ID</button>' : '') +
            '</div>';
        }).join('');
        msg.textContent = d.total
          ? '참여 중 ' + d.viewerCount.toLocaleString() + '명 중 ' + d.total + '명' + (d.total > d.list.length ? ' (위에서 ' + d.list.length + '명만)' : '') + ' · 누르면 SOOP 메뉴, 닉·ID 는 복사'
          : '지금 채팅방에 "' + q + '" 인 사람이 없어요.';
      },
      onerror: function () { if (my === seq) msg.textContent = '작업실에 연결하지 못했어요. 작업실이 잠들어 있으면 잠시 뒤 다시 쳐 보세요.'; },
      ontimeout: function () { if (my === seq) msg.textContent = '작업실 응답이 늦어요. 잠시 뒤 다시 쳐 보세요.'; },
    });
  }

  // '채팅 참여 인원' 창(#list_viewer)이 생기면 제목 줄 아래에 검색칸을 붙인다 (창이 다시 만들어지면 다시 붙임)
  function attach() {
    var lv = document.getElementById('list_viewer');
    if (!lv) return;
    var old = lv.querySelector('#lsq-box');
    if (old) { old.classList.toggle('lsq-dark', isDark(lv)); return; } // 모드를 바꿔도 1.5초 안에 따라감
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
    box.classList.toggle('lsq-dark', isDark(lv));
    var input = box.querySelector('input');
    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { search(box, input.value); }, 250);
    });
    // SOOP 채팅 단축키(예: 채팅창으로 이동)가 검색칸 입력을 가로채지 않게
    input.addEventListener('keydown', function (e) { e.stopPropagation(); });
    box.querySelector('.lsq-x').addEventListener('click', function () { input.value = ''; search(box, ''); input.focus(); });
    // 닉·ID 버튼: 복사만 하고 SOOP 메뉴는 띄우지 않는다
    box.querySelector('.lsq-list').addEventListener('click', function (e) {
      var b = e.target.closest('.lsq-cp');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      var t = b.getAttribute('data-copy');
      copyText(t);
      box.querySelectorAll('.lsq-cp.done').forEach(function (x) { x.classList.remove('done'); });
      b.classList.add('done');
      box.querySelector('.lsq-msg').textContent = '“' + t + '” 복사했어요';
    });
    search(box, '');
  }
  attach();
  setInterval(attach, 1500);

  // ---- 매크로 돌리는 매니저 🤖 ----
  // 작업실이 최근 채팅으로 찾은 '매크로 돌리는 매니저'(매장 대상 · 중계 · 시네티 채팅 공지)를
  // '채팅 참여 인원' 창의 매니저 줄에 🤖 매크로 로 표시한다. 창이 열려 있을 때만 30초마다 받아 온다.
  // SOOP 목록은 스크롤할 때마다 줄을 다시 그려서, 줄이 바뀔 때마다 다시 붙인다.
  var macro = {}; // 아이디 → { reason, at, sample }
  function realId(id) { return String(id || '').replace(/\(\d+\)$/, ''); }
  function markMacro() {
    var ul = document.getElementById('userList');
    if (!ul) return;
    ul.querySelectorAll('a[user_id]').forEach(function (a) {
      var m = macro[realId(a.getAttribute('user_id'))];
      var tag = a.querySelector('.lsq-mac');
      if (!m) { if (tag) tag.remove(); return; }
      var tip = '매크로 돌리는 중 (' + m.reason + ', ' + new Date(m.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) + ')' + (m.sample ? '\n' + m.sample : '');
      if (!tag) { tag = document.createElement('span'); tag.className = 'lsq-mac'; tag.textContent = '🤖 매크로'; a.appendChild(tag); }
      tag.title = tip;
    });
  }
  function panelOpen() {
    var lv = document.getElementById('list_viewer');
    return Boolean(lv && lv.classList.contains('on'));
  }
  function loadMacro() {
    if (!panelOpen()) return;
    GM_xmlhttpRequest({
      method: 'GET',
      url: ORIGIN + '/api/soop/macro',
      headers: { 'X-Soop-Token': TOKEN },
      timeout: 15000,
      onload: function (r) {
        if (r.status !== 200) return;
        try {
          var next = {};
          JSON.parse(r.responseText).list.forEach(function (m) { next[m.id] = m; });
          macro = next;
          markMacro();
        } catch (e) {}
      },
    });
  }
  var macroObserved = null;
  var macroMo = new MutationObserver(function () { markMacro(); });
  var wasOpen = false;
  setInterval(function () {
    var ul = document.getElementById('userList');
    if (ul && ul !== macroObserved) { macroMo.disconnect(); macroMo.observe(ul, { childList: true, subtree: true }); macroObserved = ul; }
    var open = panelOpen();
    if (open && !wasOpen) loadMacro(); // 창을 열면 바로 한 번
    wasOpen = open;
  }, 1000);
  setInterval(loadMacro, 30 * 1000);
})();
