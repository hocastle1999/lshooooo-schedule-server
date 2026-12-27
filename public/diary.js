// diary.js — 📒 방송 일지 · 타임라인 (작업실 달력 아래). 서버 쪽은 /diary.js
//
// 작업실은 20초마다 화면을 통째로 다시 그리므로, 편의 도구(tools.js)처럼 한 번 만든 요소(root)를 들고 있다가
// 다시 그릴 때마다 그 자리에 도로 끼운다 (place). 그래서 적던 글과 목록 스크롤이 그대로 남는다.
(function(){
  'use strict';
  var H = { api: null, toast: function(){} };
  var D = null, SKEW = 0, PICK = '', EDIT = '', BUSY = false, HELP = false, BINS = [];
  var OPEN = get('diary-open', '1') !== '0', ONLY = get('diary-only', '0') === '1';
  var root = document.createElement('section');
  root.className = 'card di'; root.id = 'diary-card';

  function get(k, d){ try { var v = localStorage.getItem(k); return v === null ? d : v; } catch(e){ return d; } }
  function put(k, v){ try { localStorage.setItem(k, v); } catch(e){} }
  function $(q){ return root.querySelector(q); }
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function num(n){ return Math.round(n||0).toLocaleString('ko-KR'); }
  function two(n){ return (n<10?'0':'')+n; }
  function now(){ return Date.now() + SKEW; }
  function gap(ms){ var s = Math.max(0, Math.floor(ms/1000)); return Math.floor(s/3600)+':'+two(Math.floor(s/60)%60)+':'+two(s%60); }
  function hm(t){ var d = new Date(t); return two(d.getHours())+':'+two(d.getMinutes()); }
  function md(t){ var d = new Date(t); return (d.getMonth()+1)+'/'+d.getDate()+' ('+'일월화수목금토'[d.getDay()]+')'; }
  // '3:24:10' · '24:10' → 초, 모르겠으면 -1
  function secOf(v){
    var p = String(v).trim().split(':');
    if(p.length < 2 || p.length > 3 || !p.every(function(x){ return /^\d{1,2}$/.test(x); })) return -1;
    var n = p.map(Number); if(n.length === 2) n.unshift(0);
    return n[1] > 59 || n[2] > 59 ? -1 : n[0]*3600 + n[1]*60 + n[2];
  }
  function live(){ return Boolean(D && D.live); }
  function liveCast(){ return live() ? D.casts.filter(function(c){ return c.bno === D.live; })[0] : null; }
  function isLiveView(){ return live() && D.cast && D.cast.bno === D.live; }

  // ---- 받기 ----
  var LAST = 0; // 마지막으로 받은 때
  async function load(force){
    LAST = Date.now();
    try {
      var d = await H.api('GET', '/api/diary?bno='+encodeURIComponent(PICK)+(D && !force ? '&rev='+D.rev : ''));
      SKEW = d.now - Date.now();
      if(!d.same) take(d);
    } catch(e){ if(!D && OPEN) $('.di-body').innerHTML = '<div class="empty">방송 일지를 받지 못했어요 ('+esc(e.message)+')</div>'; }
  }
  function take(d){
    var newLive = D && d.live && d.live !== D.live;
    D = d; SKEW = d.now - Date.now();
    if(newLive && PICK && PICK !== d.live && !EDIT){ PICK = ''; if(d.cast.bno !== d.live){ load(true); return; } } // 새 방송이 켜지면 그 방송으로
    draw();
  }
  async function send(method, url, body){
    if(BUSY) return null;
    BUSY = true;
    try { return await H.api(method, url, body); }
    catch(e){ H.toast(e.message); return null; }
    finally { BUSY = false; }
  }

  // ---- 그리기 ----
  function build(){
    root.innerHTML = '<h2 class="di-h"></h2><p class="help-text" hidden><b>📌 지금 표시</b>를 누르면 방송이 켜진 뒤 지난 시간(3:24:10)이 적혀요. 내용은 바로 이어서 적으면 되고, ✎ 로 시각과 내용을 고칠 수 있어요. '+
      '방송 시작 · 종료, 제목 변경, 최고 시청자, 🔥 채팅 폭발(1분 채팅이 평소의 2.5배를 넘은 순간)은 자동으로 적혀요. 매니저 모두가 같이 보고, 최근 방송 60개까지 남아요.</p><div class="di-body"></div>';
    head(); body();
  }
  function head(){
    var c = liveCast();
    $('.di-h').innerHTML = '<button type="button" class="di-fold" data-di="fold">'+(OPEN?'▾':'▸')+' 📒 방송 일지</button>'+
      '<button type="button" class="help-btn'+(HELP?' on':'')+'" data-di="help" aria-label="설명 보기" title="설명 보기">?</button>'+
      '<span class="di-hr">'+(c ? '<span class="di-clock" title="방송이 켜진 뒤 지난 시간"><i></i><b>'+gap(now()-c.start)+'</b></span><button type="button" class="btn primary di-pin" data-di="pin">📌 지금 표시</button>' : '')+
      (OPEN ? '' : '<button type="button" class="btn di-sm" data-di="fold">보기</button>')+'</span>';
    $('.help-text').hidden = !HELP;
  }
  function body(){
    var b = $('.di-body');
    b.hidden = !OPEN;
    if(!OPEN) return;
    if(!D){ b.innerHTML = '<div class="empty">받는 중…</div>'; return; }
    if(!D.cast){ b.innerHTML = '<div class="empty">아직 적힌 방송이 없어요. 다음 방송부터 자동으로 적어요.</div>'; return; }
    b.innerHTML = '<select class="di-pick" aria-label="방송 고르기"></select><div class="di-sum"></div><div class="di-chart"></div>'+
      '<div class="di-bar"><div class="di-chips"><button type="button" data-di="all">전체</button><button type="button" data-di="only">📌 표시만</button></div>'+
      '<span><button type="button" class="btn di-sm" data-di="add">＋ 시각 적어 넣기</button> <button type="button" class="btn di-sm" data-di="copy">📋 보이는 줄 복사</button></span></div>'+
      '<div class="di-list" role="list"></div>';
    pick(); sum(); chart(); rows(true);
  }
  function draw(){
    head();
    if(!OPEN) return;
    if(!$('.di-list') || !D.cast) return body();
    if(document.activeElement !== $('.di-pick')) pick();
    sum(); chart();
    if(!EDIT) rows(false); // 적는 중이면 목록은 그대로 두고, 다 적은 뒤에 다시 그린다
  }
  function pick(){
    $('.di-pick').innerHTML = D.casts.map(function(c){
      return '<option value="'+esc(c.bno)+'"'+(c.bno===D.cast.bno?' selected':'')+'>'+esc(md(c.start)+' '+hm(c.start)+' ~ '+(c.end ? hm(c.end) : (c.bno===D.live ? '방송 중' : '?'))+(c.title ? ' · '+c.title : ''))+'</option>';
    }).join('');
  }
  function endOf(c){ return c.end || (c.bno === D.live ? Math.max(c.seen, now()) : c.seen); }
  function sum(){
    var c = D.cast, chat = c.g.reduce(function(a, x){ return a + x[0]; }, 0), out = [];
    out.push(['방송 시간', gap(endOf(c)-c.start).replace(/:\d\d$/, '').replace(':', '시간 ')+'분']);
    out.push(['최고 시청자', c.peak[0] ? num(c.peak[0])+'명' : '—']);
    out.push(['채팅', num(chat)+'개']);
    var don = c.don || {};
    Object.keys(don).forEach(function(k){ if(don[k]) out.push([k, num(don[k])+'개']); });
    $('.di-sum').innerHTML = out.map(function(x){ return '<span>'+esc(x[0])+' <b>'+esc(x[1])+'</b></span>'; }).join('');
  }
  // 5분 칸이 너무 많으면 묶어서 60칸 안으로 (채팅은 1분 평균, 시청자는 그 사이 가장 많을 때)
  function chart(){
    var c = D.cast, box = $('.di-chart');
    if(c.g.length < 2){ BINS = []; box.innerHTML = '<p class="di-info">그래프는 방송이 10분쯤 지나면 보여요.</p>'; return; }
    var k = Math.ceil(c.g.length/60), step = c.step*k, span = Math.ceil(c.g.length/k)*step, end = endOf(c) - c.start;
    BINS = [];
    for(var i=0;i<c.g.length;i+=k){
      var part = c.g.slice(i, i+k), from = i*c.step, to = Math.min(from+step, Math.max(end, from+60000));
      BINS.push({ from: from, to: to, chat: part.reduce(function(a, x){ return a+x[0]; }, 0)/((to-from)/60000), view: Math.max.apply(null, part.map(function(x){ return x[1]; })) });
    }
    var mc = Math.max.apply(null, BINS.map(function(b){ return b.chat; })) || 1, mv = Math.max.apply(null, BINS.map(function(b){ return b.view; }));
    var n = BINS.length, seg = [], cur = [];
    BINS.forEach(function(b, i){ if(b.view) cur.push((i+.5)/n*100+','+(100-b.view/mv*96)); else if(cur.length){ seg.push(cur); cur = []; } });
    if(cur.length) seg.push(cur);
    var hours = Math.floor(span/3600000), every = Math.max(1, Math.ceil(hours/6)), ticks = '';
    for(var h=0;h<=hours;h+=every) if(h*3600000/span < .96) ticks += '<i style="left:'+(h*3600000/span*100)+'%">'+h+'시간</i>';
    box.innerHTML = '<div class="di-g"><div class="di-gt">채팅 <small>1분에 · 가장 많을 때 '+num(mc)+'개</small></div><div class="di-plot bars">'+
        BINS.map(function(b){ return '<span style="height:'+(b.chat ? Math.max(2, b.chat/mc*100) : 0)+'%"></span>'; }).join('')+'</div>'+
      (mv ? '<div class="di-gt">시청자 <small>가장 많을 때 '+num(mv)+'명</small></div><div class="di-plot line"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'+
        seg.map(function(p){ return '<polyline points="'+(p.length > 1 ? p.join(' ') : p[0]+' '+p[0])+'"/>'; }).join('')+'</svg></div>' : '')+
      '<div class="di-pins">'+c.marks.map(function(m){ return '<i style="left:'+Math.min(100, (m.ts-c.start)/span*100)+'%" title="'+esc(gap(m.ts-c.start)+' '+(m.text||'표시'))+'"></i>'; }).join('')+'</div>'+
      '<div class="di-x">'+ticks+'</div><div class="di-cross" hidden></div></div><p class="di-info" aria-live="off">그래프에 마우스를 올리거나 누르면 그때 숫자가 보여요.</p>';
  }
  function hover(ev){
    var g = $('.di-g'); if(!g || !BINS.length) return;
    var r = g.getBoundingClientRect(), i = Math.floor((ev.clientX-r.left)/r.width*BINS.length);
    if(i < 0 || i >= BINS.length) return;
    var b = BINS[i], x = $('.di-cross'), c = D.cast;
    x.hidden = false; x.style.left = ((i+.5)/BINS.length*100)+'%';
    $('.di-info').innerHTML = '<b>'+gap(b.from).replace(/:\d\d$/, '')+' ~ '+gap(b.to).replace(/:\d\d$/, '')+'</b> <span>('+hm(c.start+b.from)+')</span> · 채팅 1분에 <b>'+num(b.chat)+'개</b>'+(b.view ? ' · 시청자 <b>'+num(b.view)+'명</b>' : '');
  }

  // 표시 + 자동 기록을 시간 순으로
  function items(){
    var c = D.cast, out = [];
    if(!ONLY){
      out.push({ ts: c.start, k: 0, ic: '▶', t: '방송 시작', sub: hm(c.start) });
      c.titles.forEach(function(t, i){ out.push({ ts: t[0], k: 1, ic: '✏️', t: (i ? '제목 변경: ' : '제목: ')+t[1] }); });
      c.spikes.forEach(function(s){ out.push({ ts: s.ts, k: 2, ic: '🔥', t: '채팅 폭발 · 1분에 '+num(s.n)+'개'+(s.w ? ' “'+s.w+'”' : ''), sub: '평소의 '+s.x+'배' }); });
      if(c.peak[0]) out.push({ ts: c.peak[1], k: 3, ic: '👥', t: '최고 시청자 '+num(c.peak[0])+'명' });
      if(c.end) out.push({ ts: c.end, k: 9, ic: '⏹', t: '방송 종료', sub: hm(c.end) });
    }
    c.marks.forEach(function(m){ out.push({ ts: m.ts, k: 4, ic: '📌', t: m.text, sub: m.by, m: m }); });
    return out.sort(function(a, b){ return a.ts-b.ts || a.k-b.k; });
  }
  function form(id, at, text){
    return '<form class="di-row di-edit" data-id="'+esc(id)+'"><input class="di-at" name="at" inputmode="text" autocomplete="off" maxlength="8" value="'+esc(at)+'" placeholder="3:24:10" aria-label="방송이 켜진 뒤 지난 시간">'+
      '<input class="di-tx" name="text" autocomplete="off" maxlength="120" value="'+esc(text)+'" placeholder="무슨 일이 있었나요?" aria-label="내용"><span><button type="submit" class="btn primary di-sm">저장</button> <button type="button" class="btn di-sm" data-di="cancel">취소</button></span></form>';
  }
  function rows(first){
    var box = $('.di-list'), c = D.cast, list = items();
    var bottom = box.scrollHeight - box.scrollTop - box.clientHeight < 30, top = box.scrollTop;
    root.querySelectorAll('.di-chips button').forEach(function(b){ b.classList.toggle('on', (b.getAttribute('data-di')==='only') === ONLY); });
    box.innerHTML = (EDIT === 'new' ? form('new', '', '') : '')+(list.map(function(x){
      if(x.m && x.m.id === EDIT) return form(EDIT, gap(x.ts-c.start), x.t);
      return '<div class="di-row'+(x.m ? ' pin' : '')+'" role="listitem"><time>'+gap(x.ts-c.start)+'</time><span class="ic">'+x.ic+'</span><span class="tx">'+(x.t ? esc(x.t) : '<em>내용 없음</em>')+(x.sub ? ' <small>'+esc(x.sub)+'</small>' : '')+'</span>'+
        (x.m ? '<span class="ac"><button type="button" class="icon-btn" data-di="edit" data-id="'+esc(x.m.id)+'" aria-label="수정" title="수정">✎</button><button type="button" class="icon-btn" data-di="del" data-id="'+esc(x.m.id)+'" aria-label="삭제" title="삭제">✕</button></span>' : '')+'</div>';
    }).join('') || (EDIT ? '' : '<div class="empty">아직 표시한 순간이 없어요.</div>'));
    if((first || bottom) && isLiveView()) box.scrollTop = box.scrollHeight; else box.scrollTop = top;
  }
  function edit(id, field){
    EDIT = id; rows(false);
    var f = $('.di-edit'); if(!f) return;
    var box = $('.di-list'); // 화면은 움직이지 않고 목록 안에서만 보이게
    box.scrollTop = f.offsetTop - (box.clientHeight-f.offsetHeight)/2;
    var i = f.elements[field || 'text']; i.focus({ preventScroll: true }); i.setSelectionRange(i.value.length, i.value.length);
  }
  // 적던 칸을 저장한다. 고친 게 없으면 그냥 닫는다. 실패하면 false (적던 글은 그대로)
  async function commit(){
    var f = $('.di-edit');
    if(!f) { EDIT = ''; return true; }
    var id = f.getAttribute('data-id'), at = f.elements.at.value, text = f.elements.text.value, sec = secOf(at), c = D.cast;
    var m = c.marks.filter(function(x){ return x.id === id; })[0];
    if(m && at === gap(m.ts-c.start) && text.trim() === m.text){ EDIT = ''; rows(false); return true; }
    if(id === 'new' && !at.trim() && !text.trim()){ EDIT = ''; rows(false); return true; }
    if(sec < 0){ H.toast('시각은 3:24:10 처럼 적어 주세요'); f.elements.at.focus(); return false; }
    var body = { text: text };
    if(!m || at !== gap(m.ts-c.start)) body.at = sec; // 시각을 안 고쳤으면 원래 시각 그대로
    if(id === 'new') body.bno = c.bno;
    var d = await send('POST', '/api/diary/marks'+(id === 'new' ? '' : '/'+encodeURIComponent(id)), body);
    if(!d) return false;
    EDIT = ''; take(d);
    return true;
  }
  async function pin(){
    if(BUSY) return;
    var c = liveCast(); if(!c) return;
    var at = (now()-c.start)/1000; // 누른 순간. 적던 걸 먼저 저장하느라 늦어지지 않게
    if(EDIT && !(await commit())) return;
    var d = await send('POST', '/api/diary/marks', { bno: c.bno, at: at, text: '' });
    if(!d) return;
    PICK = '';
    if(!OPEN){ OPEN = true; put('diary-open', '1'); D = d; build(); } else take(d);
    edit(d.id);
  }
  function copy(){
    var c = D.cast, text = items().filter(function(x){ return x.k !== 0 && x.k !== 9; }).map(function(x){ return gap(x.ts-c.start)+' '+(x.t || '표시'); }).join('\n');
    if(!text) return H.toast('복사할 줄이 없어요');
    function old(){
      var t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select();
      var ok = false; try { ok = document.execCommand('copy'); } catch(e){}
      t.remove(); H.toast(ok ? '복사했어요' : '복사하지 못했어요');
    }
    if(navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(function(){ H.toast('복사했어요'); }, old); else old();
  }

  // ---- 누르기 ----
  root.addEventListener('click', async function(ev){
    var el = ev.target.closest('[data-di]'); if(!el) return;
    var a = el.getAttribute('data-di'), id = el.getAttribute('data-id');
    if(a === 'fold'){ if(OPEN && EDIT && !(await commit())) return; OPEN = !OPEN; put('diary-open', OPEN ? '1' : '0'); head(); body(); if(OPEN) load(); }
    else if(a === 'help'){ HELP = !HELP; head(); }
    else if(a === 'pin') pin();
    else if(a === 'all' || a === 'only'){ if(EDIT && !(await commit())) return; ONLY = a === 'only'; put('diary-only', ONLY ? '1' : '0'); rows(true); }
    else if(a === 'add'){ if(EDIT && !(await commit())) return; edit('new', 'at'); }
    else if(a === 'copy') copy();
    else if(a === 'cancel'){ EDIT = ''; rows(false); }
    else if(a === 'edit'){ if(EDIT && !(await commit())) return; edit(id); }
    else if(a === 'del'){
      if(!confirm('이 표시를 지울까요?')) return;
      var d = await send('DELETE', '/api/diary/marks/'+encodeURIComponent(id)); if(d) take(d);
    }
  });
  root.addEventListener('submit', function(ev){ ev.preventDefault(); commit(); });
  root.addEventListener('keydown', function(ev){ if(ev.key === 'Escape' && !ev.isComposing && ev.target.closest('.di-edit')){ ev.stopPropagation(); EDIT = ''; rows(false); } });
  root.addEventListener('change', async function(ev){
    if(!ev.target.classList.contains('di-pick')) return;
    var v = ev.target.value;
    if(EDIT && !(await commit())){ pick(); return; }
    PICK = v === D.live ? '' : v; ev.target.blur(); await load(true); if($('.di-list')) $('.di-list').scrollTop = 0;
  });
  root.addEventListener('pointermove', function(ev){ if(ev.target.closest('.di-g')) hover(ev); });
  root.addEventListener('pointerdown', function(ev){ if(ev.target.closest('.di-g')) hover(ev); });

  // 1초마다 방송 시계
  setInterval(function(){ var b = $('.di-clock b'), c = b && !document.hidden && liveCast(); if(c) b.textContent = gap(now()-c.start); }, 1000);
  // 바뀐 게 있을 때만 내용을 받는다 (없으면 몇십 글자)
  setInterval(function(){ if(!document.hidden && root.isConnected) load(); }, 20*1000); // ⚙ 설정에서 숨긴 동안은 받지 않는다
  document.addEventListener('visibilitychange', function(){ if(!document.hidden && D && root.isConnected) load(); });

  window.DIARY = {
    init: function(h){ Object.keys(h).forEach(function(k){ H[k] = h[k]; }); build(); load(); },
    // 화면을 다시 그리기 전에 부르면 커서와 목록 스크롤을 기억했다가, 돌려받은 함수로 되돌린다
    hold: function(){
      var a = document.activeElement, sel = null, box = $('.di-list'), top = box ? box.scrollTop : 0;
      if(!a || !root.contains(a)) a = null;
      if(a) try { sel = [a.selectionStart, a.selectionEnd]; } catch(e){}
      return function(){
        if(a && root.contains(a) && document.activeElement !== a){ a.focus({ preventScroll: true }); if(sel && sel[0] != null) try { a.setSelectionRange(sel[0], sel[1]); } catch(e){} }
        if(box) box.scrollTop = top;
      };
    },
    place: function(slot){ if(!slot) return; slot.replaceWith(root); if(D && Date.now()-LAST > 25*1000) load(); }
  };
})();
