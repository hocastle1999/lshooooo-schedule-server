// tools.js — 🧰 편의 도구 (작업실 롤 티어 칸 아래): 🧮 계산기 · ⏱️ 타이머 · 📋 문구 · 🗳️ 투표 · 👥 팀·사다리 · 📅 D-day
//
// 작업실은 20초마다 화면을 통째로 다시 그리므로, 이 칸은 한 번 만든 요소(root)를 계속 들고 있다가
// 다시 그릴 때마다 그 자리에 도로 끼운다 (place). 그래서 쓰던 숫자 · 이름 · 사다리가 지워지지 않는다.
// 계산기 · 팀 나누기 · 사다리는 브라우저 안에서만 돌고, 타이머 · 문구 · 투표는 매니저 모두가 같이 본다 (서버 tools.js).
(function(){
  'use strict';
  var H = { api: null, toast: function(){}, events: function(){ return {}; }, setEvents: function(){} }; // index.html 이 넣어 주는 것
  var D = { timers: [], phrases: [], poll: null, live: false }, REV = 0, SKEW = 0, LOADED = false, LOAD_ERR = '';

  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function num(n){ return Number(n||0).toLocaleString('ko-KR'); }
  function pad(n){ return String(n).padStart(2,'0'); }
  function get(k, d){ try { var v = localStorage.getItem(k); return v === null ? d : v; } catch(e){ return d; } }
  function put(k, v){ try { localStorage.setItem(k, v); } catch(e){} }
  function toNum(s){ var v = parseFloat(String(s==null?'':s).replace(/[,\s]/g,'')); return isFinite(v) ? v : NaN; }
  function now(){ return Date.now() + SKEW; } // 서버 시계 기준 (매니저마다 컴퓨터 시계가 달라도 같은 시간이 보이게)
  // 고르게 뽑는 0 ~ n-1
  function rnd(n){
    var lim = Math.floor(4294967296 / n) * n, a = new Uint32Array(1);
    do { crypto.getRandomValues(a); } while(a[0] >= lim);
    return a[0] % n;
  }
  function shuffle(list){
    var a = list.slice();
    for(var i=a.length-1;i>0;i--){ var j = rnd(i+1), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function legacyCopy(text){
    var t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    var ok = false; try { ok = document.execCommand('copy'); } catch(e){}
    t.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error('복사 실패'));
  }
  function copy(text){
    var p = navigator.clipboard && window.isSecureContext ? navigator.clipboard.writeText(text).catch(function(){ return legacyCopy(text); }) : legacyCopy(text);
    p.then(function(){ H.toast('복사했어요'); }, function(){ H.toast('복사하지 못했어요'); });
  }

  var TABS = [['calc','🧮 계산기'], ['timer','⏱️ 타이머'], ['phrase','📋 문구'], ['poll','🗳️ 투표'], ['team','👥 팀 · 사다리'], ['dday','📅 D-day']];
  var OPEN = get('tb-open','1') !== '0', TAB = get('tb-tab','calc'), HELP = false, POP = false, MOBILE = false;
  if(!TABS.some(function(t){ return t[0]===TAB; })) TAB = 'calc';
  var root = document.createElement('section');
  root.className = 'card tb'; root.id = 'tools-card';
  function $(sel){ return root.querySelector(sel); }
  // 여러 개 중 하나 고르는 버튼 줄
  function seg(name, list, on){
    return '<div class="tb-seg" data-seg="'+name+'">'+list.map(function(x){ return '<button type="button" data-tb="seg" data-v="'+x[0]+'" class="'+(x[0]===on?'on':'')+'">'+x[1]+'</button>'; }).join('')+'</div>';
  }

  // ---- 🧮 계산기 ----
  // 식을 직접 읽어서 셈한다 (eval 안 씀). '200 + 10%' 는 휴대폰 계산기처럼 200의 10%를 더한다.
  function calc(src){
    var s = String(src).replace(/[,\s]/g,'').replace(/[×xX]/g,'*').replace(/÷/g,'/').replace(/[−–]/g,'-'), i = 0;
    function fail(m){ throw new Error(m || '식을 다시 확인해 주세요'); }
    function expr(){
      var v = term().v;
      while(s[i]==='+' || s[i]==='-'){
        var sign = s[i++]==='+' ? 1 : -1, r = term();
        v += sign * (r.pct ? v * r.v : r.v);
      }
      return v;
    }
    function term(){
      var a = factor(), v = a.v, pct = a.pct;
      while(s[i]==='*' || s[i]==='/' || s[i]==='('){
        var op = s[i]==='(' ? '*' : s[i++], r = factor().v;
        if(op==='/' && r===0) fail('0으로 나눌 수 없어요');
        v = op==='*' ? v*r : v/r; pct = false;
      }
      return { v: v, pct: pct };
    }
    function factor(){
      if(s[i]==='-'){ i++; var f = factor(); return { v: -f.v, pct: f.pct }; }
      if(s[i]==='+'){ i++; return factor(); }
      var v;
      if(s[i]==='('){ i++; v = expr(); if(s[i]===')') i++; else if(i < s.length) fail(); } // 닫는 괄호는 빼먹어도 봐준다
      else { var m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i)); if(!m) fail(); i += m[0].length; v = parseFloat(m[0]); }
      var pct = false;
      while(s[i]==='%'){ i++; v /= 100; pct = true; }
      return { v: v, pct: pct };
    }
    if(!s) fail('');
    var out = expr();
    if(i < s.length || !isFinite(out)) fail();
    return Number(out.toPrecision(13));
  }
  function show(n){ return n.toLocaleString('ko-KR', { maximumFractionDigits: 8 }); }
  var CALC_MODE = get('tb-calc','normal'), HIST = [];
  try { HIST = JSON.parse(get('tb-hist','[]')) || []; } catch(e){ HIST = []; }
  var KEYS = ['C','⌫','%','÷','7','8','9','×','4','5','6','−','1','2','3','+','0','00','.','='];
  function calcPane(){
    return seg('calc', [['normal','일반'],['balloon','🎈 별풍선'],['split','➗ 나누기']], CALC_MODE)+
      '<div data-calc="normal" class="tb-two">'+
        '<div><input type="text" class="tb-in tb-expr" id="tb-expr" inputmode="decimal" autocomplete="off" placeholder="예: (1200+300)×3" aria-label="계산식">'+
          '<div class="tb-res" id="tb-res" data-tb="copy-res" title="눌러서 복사">0</div>'+
          '<div class="tb-keys">'+KEYS.map(function(k){ return '<button type="button" data-tb="key" data-k="'+k+'" class="'+(k==='='?'eq':/[0-9.]/.test(k)?'':'op')+'">'+k+'</button>'; }).join('')+'</div></div>'+
        '<div class="tb-hist"><div class="tb-sub"><b>계산 기록</b><button type="button" class="btn tb-sm" data-tb="hist-clear">지우기</button></div><div id="tb-hist"></div></div>'+
      '</div>'+
      '<div data-calc="balloon">'+seg('bdir', [['toWon','개수 → 원'],['toCnt','원 → 개수']], get('tb-bdir','toWon'))+
        '<label class="tb-f"><span id="tb-b-label">별풍선 개수</span><input type="text" class="tb-in big" id="tb-b-in" inputmode="numeric" autocomplete="off" placeholder="예: 1000"></label>'+
        '<div class="tb-rows" id="tb-b-out"></div>'+
        '<div class="tb-row3">'+
          '<label class="tb-f"><span>1개 살 때 (원)</span><input type="text" class="tb-in" id="tb-b-buy" inputmode="decimal" value="'+esc(get('tb-b-buy','110'))+'"></label>'+
          '<label class="tb-f"><span>1개 정산 기준 (원)</span><input type="text" class="tb-in" id="tb-b-base" inputmode="decimal" value="'+esc(get('tb-b-base','100'))+'"></label>'+
          '<label class="tb-f"><span>수수료 (%)</span><input type="text" class="tb-in" id="tb-b-fee" inputmode="decimal" placeholder="직접 입력" value="'+esc(get('tb-b-fee',''))+'"></label>'+
        '</div><p class="tb-note">금액과 수수료는 직접 고칠 수 있고 이 브라우저에 기억해요. 받는 돈은 세금을 빼기 전 금액이에요.</p></div>'+
      '<div data-calc="split">'+seg('smode', [['even','똑같이'],['ratio','비율대로']], get('tb-smode','even'))+
        '<div class="tb-row3"><label class="tb-f tb-grow"><span>나눌 전체</span><input type="text" class="tb-in big" id="tb-s-total" inputmode="numeric" autocomplete="off" placeholder="예: 10000"></label>'+
          '<label class="tb-f"><span>단위</span><select class="tb-in" id="tb-s-unit"><option>개</option><option>원</option><option>점</option></select></label>'+
          '<label class="tb-f" data-smode="even"><span>인원</span><input type="text" class="tb-in" id="tb-s-n" inputmode="numeric" autocomplete="off" placeholder="예: 4"></label></div>'+
        '<label class="tb-f" data-smode="ratio"><span>한 줄에 한 명 · 이름 뒤에 비율 (안 적으면 1)</span><textarea class="tb-in" id="tb-s-list" rows="4" placeholder="이상호 5&#10;하늘 3&#10;바다 2"></textarea></label>'+
        '<div class="tb-rows" id="tb-s-out"></div></div>';
  }
  function pickSeg(name, v){
    root.querySelectorAll('[data-seg="'+name+'"] button').forEach(function(b){ b.classList.toggle('on', b.getAttribute('data-v')===v); });
  }
  function segVal(name){ var b = $('[data-seg="'+name+'"] button.on'); return b ? b.getAttribute('data-v') : ''; }
  function showCalcMode(){
    root.querySelectorAll('[data-calc]').forEach(function(d){ d.hidden = d.getAttribute('data-calc')!==CALC_MODE; });
    root.querySelectorAll('[data-smode]').forEach(function(d){ d.hidden = d.getAttribute('data-smode')!==segVal('smode'); });
  }
  function drawExpr(){
    var v = $('#tb-expr').value, r = $('#tb-res');
    if(!v.trim()){ r.textContent = '0'; r.classList.remove('dim'); return; }
    try { r.textContent = show(calc(v)); r.classList.remove('dim'); } catch(e){ r.classList.add('dim'); } // 치는 중이면 앞의 답을 흐리게
  }
  function drawHist(){
    $('#tb-hist').innerHTML = HIST.length ? HIST.map(function(h, i){ return '<button type="button" data-tb="hist" data-i="'+i+'" title="누르면 답을 식에 넣어요"><span>'+esc(h[0])+'</span><b>= '+esc(show(h[1]))+'</b></button>'; }).join('') : '<div class="empty">아직 없어요</div>';
  }
  function equal(){
    var el = $('#tb-expr'), v = el.value.trim(); if(!v) return;
    try {
      var r = calc(v);
      if(/[+\-−×÷*\/%(xX]/.test(v)){ HIST.unshift([v, r]); HIST = HIST.slice(0, 12); put('tb-hist', JSON.stringify(HIST)); drawHist(); }
      el.value = String(r); drawExpr();
    } catch(e){ $('#tb-res').textContent = e.message; $('#tb-res').classList.add('dim'); }
  }
  function key(k){
    var el = $('#tb-expr');
    if(k==='='){ equal(); return; }
    if(k==='C') el.value = '';
    else {
      // 칸에 커서가 있으면 그 자리에, 아니면 맨 뒤에
      var on = document.activeElement===el, a = on ? el.selectionStart : el.value.length, b = on ? el.selectionEnd : el.value.length;
      if(k==='⌫'){ if(a===b && a>0) a--; k = ''; }
      el.value = el.value.slice(0, a)+k+el.value.slice(b);
      if(on) el.setSelectionRange(a+k.length, a+k.length);
    }
    drawExpr();
  }
  function rowHTML(label, val, sub){
    return '<button type="button" class="tb-r" data-tb="copy" data-v="'+esc(val)+'" title="눌러서 복사"><span>'+esc(label)+(sub?'<small>'+esc(sub)+'</small>':'')+'</span><b>'+esc(val)+'</b></button>';
  }
  function balloon(dir, x, buy, base, fee){
    var get1 = isFinite(fee) ? base*(1-fee/100) : NaN, eps = 1e-9; // 소수 오차로 1개가 모자라지 않게
    if(dir==='toWon') return { pay: Math.round(x*buy), got: isFinite(get1) ? Math.floor(x*get1+eps) : NaN };
    var c = buy>0 ? Math.floor(x/buy+eps) : NaN;
    return { cnt: c, left: Math.round(x-c*buy), need: get1>0 ? Math.ceil(x/get1-eps) : NaN };
  }
  function drawBalloon(){
    var dir = segVal('bdir'), x = toNum($('#tb-b-in').value), buy = toNum($('#tb-b-buy').value), base = toNum($('#tb-b-base').value), fee = toNum($('#tb-b-fee').value);
    $('#tb-b-label').textContent = dir==='toWon' ? '별풍선 개수' : '금액 (원)';
    $('#tb-b-in').placeholder = dir==='toWon' ? '예: 1000' : '예: 100000';
    put('tb-b-buy', $('#tb-b-buy').value); put('tb-b-base', $('#tb-b-base').value); put('tb-b-fee', $('#tb-b-fee').value);
    var out = $('#tb-b-out');
    if(!(x>=0) || !(buy>0) || !(base>=0) || (isFinite(fee) && (fee<0 || fee>100))){ out.innerHTML = '<div class="empty">'+(isFinite(x) ? '금액과 수수료를 다시 확인해 주세요' : '숫자를 넣으면 바로 계산해요')+'</div>'; return; }
    var r = balloon(dir, x, buy, base, fee), no = '<div class="tb-note">수수료 %를 적으면 '+(dir==='toWon'?'스트리머가 받는 돈':'그만큼 받으려면 몇 개가 필요한지')+'도 나와요.</div>';
    out.innerHTML = dir==='toWon'
      ? rowHTML('후원한 사람이 낸 돈', num(r.pay)+'원')+(isFinite(r.got) ? rowHTML('스트리머가 받는 돈', num(r.got)+'원', '수수료 '+fee+'% 빼고, 세금 빼기 전') : no)
      : rowHTML('이 돈으로 살 수 있는 별풍선', num(r.cnt)+'개', r.left ? num(r.left)+'원 남음' : '')+(isFinite(r.need) ? rowHTML('이만큼 받으려면 필요한 별풍선', num(r.need)+'개', '수수료 '+fee+'% 빼고, 세금 빼기 전') : no);
  }
  // 비율대로 나누기: 내림한 뒤 남는 것은 소수점 아래가 큰 사람부터 1씩 (합계가 전체와 꼭 맞게)
  function splitRatio(total, list){
    var sum = list.reduce(function(a, x){ return a+x.r; }, 0);
    if(!(sum>0)) return [];
    var rows = list.map(function(x, i){ var e = total*x.r/sum, f = Math.floor(e+1e-9); return { i: i, name: x.name, r: x.r, v: f, rest: e-f }; });
    var left = total-rows.reduce(function(a, x){ return a+x.v; }, 0);
    rows.slice().sort(function(a, b){ return b.rest-a.rest || a.i-b.i; }).slice(0, left).forEach(function(x){ x.v++; });
    return rows;
  }
  function splitLines(text){
    return String(text).split('\n').map(function(l){
      l = l.trim(); if(!l) return null;
      var m = /^(.*?)[\s:]+(\d+(?:\.\d+)?)\s*%?$/.exec(l);
      return m && m[1].trim() ? { name: m[1].trim(), r: parseFloat(m[2]) } : { name: l, r: 1 };
    }).filter(Boolean);
  }
  function drawSplit(){
    var total = Math.floor(toNum($('#tb-s-total').value)), unit = $('#tb-s-unit').value, out = $('#tb-s-out');
    if(!(total>0)){ out.innerHTML = '<div class="empty">나눌 전체를 넣어 주세요</div>'; return; }
    if(segVal('smode')==='even'){
      var n = Math.floor(toNum($('#tb-s-n').value));
      if(!(n>0)){ out.innerHTML = '<div class="empty">인원을 넣어 주세요</div>'; return; }
      var each = Math.floor(total/n), left = total-each*n;
      out.innerHTML = rowHTML('한 명당', num(each)+unit, num(n)+'명')+(left ? rowHTML('남는 것', num(left)+unit) : '');
      return;
    }
    var rows = splitRatio(total, splitLines($('#tb-s-list').value).slice(0, 100));
    if(!rows.length){ out.innerHTML = '<div class="empty">이름과 비율을 넣어 주세요</div>'; return; }
    out.innerHTML = rows.map(function(x){ return rowHTML(x.name, num(x.v)+unit, '비율 '+x.r); }).join('')+
      '<button type="button" class="btn tb-sm" data-tb="copy" data-v="'+esc(rows.map(function(x){ return x.name+' '+num(x.v)+unit; }).join(', '))+'">📋 전체 복사</button>';
  }

  // ---- ⏱️ 타이머 · 스톱워치 (매니저 모두 같이) ----
  var SOUND = get('tb-sound','1') !== '0', AC = null, SEEN = {};
  function timerPane(){
    return '<div class="tb-form"><input type="text" class="tb-in" id="tb-t-label" maxlength="30" autocomplete="off" placeholder="이름 (선택) 예: 벌칙, 방송 시작까지">'+
        '<div class="tb-chips">'+[1,3,5,10,30,60].map(function(m){ return '<button type="button" class="btn tb-sm" data-tb="t-go" data-sec="'+m*60+'">'+m+'분</button>'; }).join('')+'</div>'+
        '<div class="tb-hms"><input type="text" class="tb-in" id="tb-t-h" inputmode="numeric" placeholder="0" aria-label="시간"><span>시간</span><input type="text" class="tb-in" id="tb-t-m" inputmode="numeric" placeholder="0" aria-label="분"><span>분</span><input type="text" class="tb-in" id="tb-t-s" inputmode="numeric" placeholder="0" aria-label="초"><span>초</span>'+
          '<button type="button" class="btn primary" data-tb="t-go">▶ 시작</button><button type="button" class="btn" data-tb="t-up">⏱️ 스톱워치</button></div></div>'+
      '<div class="tb-sub"><b>지금 타이머</b><button type="button" class="btn tb-sm" data-tb="sound" id="tb-sound"></button></div><div id="tb-timers"></div>';
  }
  function tElapsed(t){ var e = t.acc+(t.running ? Math.max(0, now()-t.startAt) : 0); return t.mode==='down' ? Math.min(e, t.dur) : e; }
  function tOver(t){ return t.mode==='down' && tElapsed(t) >= t.dur; }
  function tEnd(t){ return t.startAt+t.dur-t.acc; } // 카운트다운이 끝나는(끝난) 시각
  function clock(ms, up){
    var s = up ? Math.floor(ms/1000) : Math.ceil(ms/1000), h = Math.floor(s/3600), m = Math.floor(s%3600/60);
    return (h ? h+':'+pad(m) : m)+':'+pad(s%60);
  }
  function tText(t){ return t.mode==='up' ? clock(tElapsed(t), true) : tOver(t) ? '끝!' : clock(t.dur-tElapsed(t)); }
  function drawTimers(){
    var el = $('#tb-timers'); if(!el) return;
    el.innerHTML = D.timers.map(function(t){
      var over = tOver(t), id = esc(t.id), op = function(o, txt, tip){ return '<button type="button" class="btn tb-sm" data-tb="t-op" data-op="'+o+'" data-id="'+id+'" title="'+tip+'">'+txt+'</button>'; };
      return '<div class="tb-t'+(over?' over'+(t.running && now()-tEnd(t) < 10000 ? ' ring' : ''):t.running?'':' stop')+'" data-tid="'+id+'"><div class="tb-t-main"><b class="tb-clock">'+tText(t)+'</b>'+
        '<span>'+esc(t.label || (t.mode==='up'?'스톱워치':'타이머'))+'<small>'+(t.mode==='up' ? '스톱워치' : clock(t.dur))+(t.by ? ' · '+esc(t.by) : '')+(!t.running && !over ? ' · 멈춤' : '')+'</small></span></div>'+
        '<div class="tb-t-btns">'+(over ? '' : t.running ? op('pause','⏸ 멈춤','잠깐 멈추기') : op('resume','▶ 계속','이어서 가기'))+
          op('restart','↺ 처음부터','처음부터 다시 시작')+(t.mode==='down' ? op('add','+1분','1분 더하기') : '')+
          '<button type="button" class="icon-btn" data-tb="t-del" data-id="'+id+'" aria-label="지우기" title="지우기">✕</button></div></div>';
    }).join('') || '<div class="empty">켜 둔 타이머가 없어요</div>';
  }
  function drawSound(){ $('#tb-sound').textContent = SOUND ? '🔔 소리 켜짐' : '🔕 소리 꺼짐'; }
  // 소리는 브라우저가 페이지를 한 번이라도 누른 뒤에만 허락한다
  function wakeSound(){
    try { if(!AC) AC = new (window.AudioContext || window.webkitAudioContext)(); if(AC.state==='suspended') AC.resume(); } catch(e){}
  }
  document.addEventListener('pointerdown', wakeSound);
  document.addEventListener('keydown', wakeSound);
  function beep(){
    if(!SOUND || !AC || AC.state!=='running') return;
    for(var i=0;i<6;i++){
      var o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime+Math.floor(i/2)*0.7+(i%2)*0.2;
      o.frequency.value = i%2 ? 1175 : 880; o.connect(g); g.connect(AC.destination);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t+0.02); g.gain.exponentialRampToValueAtTime(0.0001, t+0.18);
      o.start(t); o.stop(t+0.2);
    }
  }
  function badge(){
    var b = $('[data-tab="timer"] i'); if(!b) return;
    var run = D.timers.filter(function(t){ return t.mode==='down' && t.running && !tOver(t); }).sort(function(a, c){ return tEnd(a)-tEnd(c); })[0], over = D.timers.some(tOver);
    var txt = run ? tText(run) : over ? '끝!' : '';
    if(b.textContent!==txt) b.textContent = txt;
    var v = $('[data-tab="poll"] i'), vt = pollOn() ? '진행 중' : '';
    if(v.textContent!==vt) v.textContent = vt;
  }
  function tick(){
    D.timers.forEach(function(t){
      var row = root.querySelector('[data-tid="'+t.id+'"]'), over = tOver(t);
      if(row){
        var c = row.querySelector('.tb-clock'), txt = tText(t);
        if(c.textContent!==txt) c.textContent = txt;
        if(over && !row.classList.contains('over')) drawTimers();
      }
      // 방금(1분 30초 안에) 끝난 것만 한 번 알린다. 작업실을 여러 탭으로 열어 두었으면 한 탭에서만.
      var k = t.id+'|'+t.startAt+'|'+t.dur;
      if(over && !SEEN[k]){
        SEEN[k] = 1;
        if(t.running && now()-tEnd(t) < 90*1000 && get('tb-rang','')!==k){
          put('tb-rang', k); beep(); H.toast('⏰ '+(t.label || '타이머')+' 끝났어요');
        }
      }
    });
    if(D.poll && $('#tb-p-left')){ var lt = pollLeft(); if($('#tb-p-left').textContent!==lt) $('#tb-p-left').textContent = lt; }
    badge();
  }
  // 다른 탭을 보고 있어도 제때 울리게 워커로 센다 (안 되는 브라우저면 보통 타이머로)
  try {
    var w = new Worker(URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},250)'], { type: 'text/javascript' })));
    w.onmessage = tick; w.onerror = function(){ w.terminate(); setInterval(tick, 250); };
  } catch(e){ setInterval(tick, 250); }

  // ---- 📋 자주 쓰는 문구 (매니저 모두 같이) ----
  function phrasePane(){
    return '<div id="tb-phrases"></div><button type="button" class="btn tb-add" data-tb="p-new">+ 문구 추가</button>'+
      '<form class="tb-form" id="tb-p-form" hidden><input type="hidden" name="id"><input type="text" class="tb-in" name="title" maxlength="40" autocomplete="off" placeholder="제목 (선택) 예: 방송 시작 공지">'+
        '<textarea class="tb-in" name="text" rows="4" maxlength="2000" placeholder="복사해서 쓸 문구"></textarea>'+
        '<div class="tb-end"><button type="button" class="btn" data-tb="p-cancel">취소</button><button type="submit" class="btn primary">저장</button></div></form>';
  }
  function drawPhrases(){
    $('#tb-phrases').innerHTML = D.phrases.map(function(p, i){
      var id = esc(p.id);
      return '<div class="tb-p"><button type="button" class="tb-p-txt" data-tb="p-copy" data-id="'+id+'" title="눌러서 복사">'+(p.title ? '<b>'+esc(p.title)+'</b>' : '')+'<span>'+esc(p.text)+'</span></button>'+
        '<div class="tb-p-btns">'+(i ? '<button type="button" class="icon-btn" data-tb="p-up" data-id="'+id+'" aria-label="위로" title="위로">▲</button>' : '')+
          '<button type="button" class="icon-btn" data-tb="p-edit" data-id="'+id+'" aria-label="수정" title="수정">✎</button><button type="button" class="icon-btn" data-tb="p-del" data-id="'+id+'" aria-label="삭제" title="삭제">✕</button></div></div>';
    }).join('') || '<div class="empty">'+(LOADED ? '저장한 문구가 없어요. 추가해 두면 눌러서 바로 복사할 수 있어요.' : LOAD_ERR ? '받지 못했어요 ('+esc(LOAD_ERR)+')' : '불러오는 중…')+'</div>';
  }
  function phraseForm(p){
    var f = $('#tb-p-form');
    f.hidden = p===null; $('[data-tb="p-new"]').hidden = p!==null;
    if(p===null) return;
    f.elements.id.value = p.id||''; f.elements.title.value = p.title||''; f.elements.text.value = p.text||'';
    f.elements.text.focus();
  }

  // ---- 🗳️ 채팅 투표 (서버가 받는 채팅을 센다) ----
  function pollOn(){ return Boolean(D.poll && !D.poll.closedAt && (!D.poll.endsAt || now() < D.poll.endsAt)); }
  function pollLeft(){
    if(!D.poll) return '';
    if(!pollOn()) return '끝난 투표';
    return D.poll.endsAt ? '남은 시간 '+clock(D.poll.endsAt-now()) : clock(now()-D.poll.startedAt, true)+' 지남';
  }
  function pollPane(){
    return '<div id="tb-poll"></div>'+
      '<form class="tb-form" id="tb-v-form"><input type="text" class="tb-in" name="q" maxlength="80" autocomplete="off" placeholder="질문 (선택) 예: 저녁 메뉴">'+
        '<label class="tb-f"><span>항목 · 한 줄에 하나씩 (2~9개)</span><textarea class="tb-in" name="opts" rows="4" placeholder="짜장면&#10;짬뽕&#10;볶음밥"></textarea></label>'+
        '<div class="tb-end"><label class="tb-inline">제한 시간 <select class="tb-in" name="min"><option value="0">없음</option><option value="1">1분</option><option value="3">3분</option><option value="5">5분</option><option value="10">10분</option></select></label><button type="submit" class="btn primary">▶ 투표 시작</button></div></form>';
  }
  function pollNotice(p){ return (p.q ? '[투표] '+p.q+' / ' : '[투표] ')+p.opts.map(function(o, i){ return (i+1)+'. '+o; }).join(' / ')+' / 채팅에 번호만 쳐 주세요'; }
  function pollResult(p){ return (p.q ? p.q+' ' : '')+'투표 결과: '+p.opts.map(function(o, i){ return o+' '+num(p.counts[i])+'표'; }).join(', ')+' (총 '+num(p.total)+'표)'; }
  function drawPoll(){
    var p = D.poll, on = pollOn(), el = $('#tb-poll');
    $('#tb-v-form').hidden = on;
    if(!p){ el.innerHTML = ''; return; }
    var max = Math.max.apply(null, p.counts);
    el.innerHTML = '<div class="tb-poll'+(on?' on':'')+'"><div class="tb-sub"><b>'+esc(p.q || '채팅 투표')+'</b><span id="tb-p-left">'+pollLeft()+'</span></div>'+
      (on && !D.live ? '<div class="tb-warn">지금 방송 채팅에 연결돼 있지 않아요. 방송이 켜지고 연결되면 그때부터 세요.</div>' : '')+
      p.opts.map(function(o, i){
        var c = p.counts[i], pct = p.total ? c/p.total*100 : 0;
        return '<div class="tb-bar'+(c && c===max?' top1':'')+'"><i style="width:'+pct.toFixed(1)+'%"></i><span><em>'+(i+1)+'</em>'+esc(o)+'</span><b>'+num(c)+'표 <small>'+Math.round(pct)+'%</small></b></div>';
      }).join('')+
      '<div class="tb-end"><span class="tb-note">총 '+num(p.total)+'명'+(p.by ? ' · '+esc(p.by) : '')+'</span>'+
        (on ? '<button type="button" class="btn tb-sm" data-tb="copy" data-v="'+esc(pollNotice(p))+'">📋 안내 문구 복사</button><button type="button" class="btn primary tb-sm" data-tb="v-stop">■ 투표 끝내기</button>'
            : '<button type="button" class="btn tb-sm" data-tb="copy" data-v="'+esc(pollResult(p))+'">📋 결과 복사</button><button type="button" class="btn tb-sm" data-tb="v-del">결과 지우기</button>')+'</div></div>';
  }

  // ---- 👥 팀 나누기 · 순서 · 사다리 (브라우저 안에서만) ----
  var LAD = null, LAD_T = null, OUT_TEXT = '';
  function teamPane(){
    return seg('team', [['team','👥 팀 나누기'],['order','🔢 순서'],['ladder','🪜 사다리']], get('tb-team','team'))+
      '<div class="tb-two even"><label class="tb-f"><span>이름 · 한 줄에 하나씩 또는 쉼표로 <b id="tb-n-cnt"></b></span><textarea class="tb-in" id="tb-names" rows="5" placeholder="이상호&#10;하늘&#10;바다&#10;구름">'+esc(get('tb-names',''))+'</textarea></label>'+
        '<div><label class="tb-f" data-team="team"><span>몇 팀으로</span><select class="tb-in" id="tb-team-n">'+[2,3,4,5,6,7,8].map(function(n){ return '<option value="'+n+'">'+n+'팀</option>'; }).join('')+'</select></label>'+
          '<label class="tb-f" data-team="ladder"><span>결과 · 한 줄에 하나씩 (모자라면 통과)</span><textarea class="tb-in" id="tb-goals" rows="5" placeholder="벌칙&#10;커피 사기">'+esc(get('tb-goals',''))+'</textarea></label></div></div>'+
      '<div class="tb-end"><button type="button" class="btn primary" data-tb="team-go" id="tb-team-go"></button></div><div id="tb-team-out"></div>';
  }
  function names(id){ return $(id).value.split(/[\n,]+/).map(function(s){ return s.trim().slice(0, 20); }).filter(Boolean); }
  function showTeamMode(){
    var m = segVal('team');
    root.querySelectorAll('[data-team]').forEach(function(d){ d.hidden = d.getAttribute('data-team')!==m; });
    $('#tb-team-go').textContent = m==='team' ? '🎲 팀 나누기' : m==='order' ? '🎲 순서 정하기' : '🪜 사다리 만들기';
    var n = names('#tb-names').length; $('#tb-n-cnt').textContent = n ? '('+n+'명)' : '';
  }
  // 사다리: 누가 어디로 갈지 먼저 고르게 섞어 정하고, 그대로 되는 가로줄을 만든다
  // (가로줄만 아무렇게나 그으면 자기 자리 근처로 갈 확률이 높아서 공평하지 않다)
  function makeLadder(n){
    var goal = shuffle(Array.from({ length: n }, function(_, i){ return i; })); // goal[사람] = 도착 칸
    var at = Array.from({ length: n }, function(_, i){ return i; }), rungs = [], last = -1, j, t;
    function swap(k){ rungs.push(k); t = at[k]; at[k] = at[k+1]; at[k+1] = t; last = k; }
    if(n > 1) for(var c=0;c<n*2;c++){ j = rnd(n-1); if(j!==last) swap(j); }
    for(;;){
      var inv = [];
      for(j=0;j<n-1;j++) if(goal[at[j]] > goal[at[j+1]]) inv.push(j);
      if(!inv.length) break;
      swap(inv[rnd(inv.length)]);
    }
    var low = Array(n).fill(0), rows = rungs.map(function(k){ var y = Math.max(low[k], low[k+1])+1; low[k] = low[k+1] = y; return [k, y]; });
    return { n: n, rungs: rows, h: Math.max.apply(null, low)+1, goal: goal };
  }
  // 그 사람이 지나가는 길 [[칸, 높이], …]
  function walk(l, i){
    var col = i, pts = [[i, 0]];
    l.rungs.slice().sort(function(a, b){ return a[1]-b[1]; }).forEach(function(r){
      if(r[0]===col){ pts.push([col, r[1]]); col++; pts.push([col, r[1]]); }
      else if(r[0]+1===col){ pts.push([col, r[1]]); col--; pts.push([col, r[1]]); }
    });
    pts.push([col, l.h]);
    return { col: col, pts: pts };
  }
  function drawLadder(){
    var l = LAD, W = 100, GAP = 22, all = l.done.every(Boolean), x = function(c){ return W*c+W/2; };
    $('#tb-team-out').innerHTML = '<div class="tb-lad-wrap"><div class="tb-lad" style="min-width:'+l.n*58+'px">'+
      '<div class="tb-lad-row">'+l.names.map(function(nm, i){ return '<button type="button" class="tb-c'+i%8+(l.done[i]?' on':'')+'" data-tb="lad" data-i="'+i+'" title="'+esc(nm)+'">'+esc(nm)+'</button>'; }).join('')+'</div>'+
      '<svg viewBox="0 0 '+W*l.n+' '+l.h*GAP+'" preserveAspectRatio="none" style="height:'+Math.min(340, l.h*GAP)+'px" aria-hidden="true">'+
        Array.from({ length: l.n }, function(_, c){ return '<line x1="'+x(c)+'" y1="0" x2="'+x(c)+'" y2="'+l.h*GAP+'"/>'; }).join('')+
        l.rungs.map(function(r){ return '<line x1="'+x(r[0])+'" y1="'+r[1]*GAP+'" x2="'+x(r[0]+1)+'" y2="'+r[1]*GAP+'"/>'; }).join('')+
        l.names.map(function(_, i){ return l.done[i] ? '<polyline class="tb-c'+i%8+(l.fresh.indexOf(i)>=0?' go':'')+'" points="'+walk(l, i).pts.map(function(p){ return x(p[0])+','+p[1]*GAP; }).join(' ')+'"/>' : ''; }).join('')+
      '</svg><div class="tb-lad-row goal">'+l.goals.map(function(g, c){
        var who = l.goal.indexOf(c), open = l.done[who];
        return '<span class="'+(open ? 'on tb-c'+who%8+(l.fresh.indexOf(who)>=0?' late':'') : '')+'" title="'+(open?esc(g):'')+'">'+(open ? esc(g) : '?')+'</span>'; }).join('')+'</div></div></div>'+
      '<div class="tb-end"><span class="tb-note">'+(all ? '' : '이름을 누르면 그 사람 길이 보여요')+'</span>'+
        (all ? '<button type="button" class="btn tb-sm" data-tb="copy" data-v="'+esc(l.names.map(function(nm, i){ return nm+' → '+l.goals[l.goal[i]]; }).join(', '))+'">📋 결과 복사</button>' : '<button type="button" class="btn tb-sm" data-tb="lad-all">모두 보기</button>')+'</div>';
    l.fresh = [];
    // 화면을 다시 그릴 때 이 칸을 뺐다 끼우면 애니메이션이 또 돌아서, 한 번 내려온 뒤엔 표시를 뗀다
    clearTimeout(LAD_T);
    LAD_T = setTimeout(function(){ root.querySelectorAll('.tb-lad .go,.tb-lad .late').forEach(function(e){ e.classList.remove('go', 'late'); }); }, 1700);
  }
  function teamGo(){
    var m = segVal('team'), list = names('#tb-names'), out = $('#tb-team-out');
    LAD = null;
    if(list.length < 2){ out.innerHTML = '<div class="empty">이름을 두 명 이상 넣어 주세요</div>'; return; }
    if(m==='ladder'){
      var goals = names('#tb-goals');
      if(list.length > 12){ out.innerHTML = '<div class="empty">사다리는 12명까지예요</div>'; return; }
      if(!goals.length){ out.innerHTML = '<div class="empty">결과를 하나 이상 넣어 주세요. 예: 벌칙</div>'; return; }
      if(goals.length > list.length){ out.innerHTML = '<div class="empty">결과가 이름보다 많아요 (이름 '+list.length+' · 결과 '+goals.length+')</div>'; return; }
      while(goals.length < list.length) goals.push('통과');
      LAD = makeLadder(list.length); LAD.names = list; LAD.goals = goals; LAD.done = list.map(function(){ return false; }); LAD.fresh = [];
      drawLadder(); return;
    }
    if(list.length > 200){ out.innerHTML = '<div class="empty">200명까지예요</div>'; return; }
    var mix = shuffle(list);
    if(m==='order'){
      out.innerHTML = '<ol class="tb-order">'+mix.map(function(n){ return '<li>'+esc(n)+'</li>'; }).join('')+'</ol>';
      OUT_TEXT = mix.map(function(n, i){ return (i+1)+'. '+n; }).join(' / ');
    } else {
      var k = +$('#tb-team-n').value, teams = Array.from({ length: k }, function(){ return []; });
      if(list.length < k){ out.innerHTML = '<div class="empty">'+k+'팀으로 나누려면 '+k+'명 이상이어야 해요</div>'; return; }
      mix.forEach(function(n, i){ teams[i%k].push(n); });
      out.innerHTML = '<div class="tb-teams">'+teams.map(function(t, i){ return '<div class="tb-c'+i%8+'"><b>'+(i+1)+'팀 <small>'+t.length+'명</small></b>'+t.map(function(n){ return '<span>'+esc(n)+'</span>'; }).join('')+'</div>'; }).join('')+'</div>';
      OUT_TEXT = teams.map(function(t, i){ return (i+1)+'팀: '+t.join(', '); }).join(' / ');
    }
    out.innerHTML += '<div class="tb-end"><button type="button" class="btn tb-sm" data-tb="copy" data-v="'+esc(OUT_TEXT)+'">📋 결과 복사</button></div>';
  }

  // ---- 📅 D-day (달력 일정 중 D-day 로 고른 것) ----
  function utc(k){ var p = k.split('-'); return Date.UTC(+p[0], +p[1]-1, +p[2]); }
  function todayKey(){ var d = new Date(); return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); }
  // 시작 날짜 · 끝나는 날 → 'D-3' · 'D-DAY' · '진행 중' (끝났으면 '')
  function ddayText(start, end){
    var t = utc(todayKey()), n = Math.round((utc(start)-t)/86400000);
    if(n > 0) return 'D-'+n;
    if(n === 0) return 'D-DAY';
    return end && utc(end) >= t ? '진행 중' : '';
  }
  function dayLabel(k){ var p = k.split('-'); return (+p[0]!==new Date().getFullYear() ? p[0]+'년 ' : '')+Number(p[1])+'월 '+Number(p[2])+'일 ('+'일월화수목금토'[new Date(utc(k)).getUTCDay()]+')'; }
  function ddayPane(){ return '<div id="tb-dday"></div>'; }
  function drawDday(){
    var on = [], off = [], ev = H.events() || {};
    Object.keys(ev).sort().forEach(function(k){ (ev[k]||[]).forEach(function(e){ var d = ddayText(k, e.end); if(d) (e.dday ? on : off).push({ k: k, e: e, d: d }); }); });
    var sel = $('#tb-d-pick'), keep = sel ? sel.value : '';
    if(sel && document.activeElement===sel) return; // 고르는 중에는 목록을 바꾸지 않는다
    $('#tb-dday').innerHTML = (on.map(function(x){
        return '<div class="tb-d'+(/^D-\d/.test(x.d) ? '' : ' now')+'"><b>'+x.d+'</b><span>'+esc(x.e.title)+'<small>'+dayLabel(x.k)+(x.e.end ? ' ~ '+dayLabel(x.e.end) : '')+(x.e.time ? ' '+esc(x.e.time) : '')+'</small></span>'+
          '<button type="button" class="icon-btn" data-tb="d-off" data-k="'+x.k+'" data-id="'+esc(x.e.id)+'" aria-label="D-day 표시 끄기" title="D-day 표시 끄기 (일정은 그대로)">✕</button></div>';
      }).join('') || '<div class="empty">D-day로 고른 일정이 없어요</div>')+
      '<div class="tb-pick"><select class="tb-in" id="tb-d-pick" aria-label="달력 일정"><option value="">'+(off.length ? '달력 일정에서 고르기' : '달력에 다가오는 일정이 없어요')+'</option>'+
        off.slice(0, 200).map(function(x){ return '<option value="'+x.k+'|'+esc(x.e.id)+'">'+esc(dayLabel(x.k)+' '+x.e.title)+'</option>'; }).join('')+'</select><button type="button" class="btn primary" data-tb="d-on">추가</button></div>';
    if(keep && $('#tb-d-pick')){ $('#tb-d-pick').value = keep; if($('#tb-d-pick').selectedIndex < 0) $('#tb-d-pick').value = ''; }
  }
  function setDday(k, id, on){
    return H.api('POST', '/api/events/'+encodeURIComponent(k)+'/'+encodeURIComponent(id)+'/dday', { on: on }).then(function(r){ H.setEvents(r.events); drawDday(); });
  }

  // ---- 칸 전체 ----
  var HELP_TEXT = '방송할 때 자주 쓰는 도구 모음이에요. <b>⏱️ 타이머 · 📋 문구 · 🗳️ 투표 · 📅 D-day</b>는 매니저 모두가 같이 보고, <b>🧮 계산기 · 👥 팀 · 사다리</b>는 내 화면에서만 돌아요. '+
    '타이머가 끝나면 작업실을 열어 둔 화면에서 소리가 나요(페이지를 연 뒤 한 번은 눌러야 소리가 나요). '+
    '투표는 채팅에 번호만 친 것(1, 1번, 111)을 한 아이디당 한 표로 세고, 다시 치면 나중 것으로 바뀌어요. '+
    'D-day는 달력 일정을 쓸 때 D-day를 체크해도 되고, 달력 칸에도 남은 날이 보여요. 팀 · 순서 · 사다리는 모두 같은 확률로 정해요.';
  function build(){
    root.innerHTML = '<h2 class="tb-h"></h2><div class="tb-body"><p class="help-text" id="tb-help" hidden>'+HELP_TEXT+'</p>'+
      '<div class="tb-tabs" role="tablist">'+TABS.map(function(t){ return '<button type="button" role="tab" class="memo-tab" data-tb="tab" data-tab="'+t[0]+'">'+t[1]+'<i></i></button>'; }).join('')+'</div>'+
      '<div data-pane="calc">'+calcPane()+'</div><div data-pane="timer">'+timerPane()+'</div><div data-pane="phrase">'+phrasePane()+'</div>'+
      '<div data-pane="poll">'+pollPane()+'</div><div data-pane="team">'+teamPane()+'</div><div data-pane="dday">'+ddayPane()+'</div></div>';
    if(['normal','balloon','split'].indexOf(CALC_MODE) < 0){ CALC_MODE = 'normal'; pickSeg('calc', 'normal'); }
    showCalcMode(); drawHist(); drawBalloon(); drawSplit(); drawSound(); showTeamMode(); drawShared(); showTab();
  }
  function drawHead(){
    var open = OPEN || POP;
    $('.tb-h').innerHTML = (POP ? '<span>🧰 편의 도구</span>' : '<button type="button" class="tb-fold" data-tb="fold">'+(open?'▾':'▸')+' 🧰 편의 도구</button>')+
      '<button type="button" class="help-btn'+(HELP?' on':'')+'" data-tb="help" aria-label="설명 보기" title="설명 보기">?</button>'+
      // ⧉ 띄워 보기는 index.html 이 처리한다 (메모장 · 롤 티어와 같은 창)
      (POP || MOBILE ? '' : '<button type="button" class="btn tb-sm tb-right" data-action="tools-panel" title="편의 도구를 화면에 겹쳐 띄우기">⧉ 띄워 보기</button>')+
      (open ? '' : '<button type="button" class="btn tb-sm'+(MOBILE?' tb-right':'')+'" data-tb="fold">보기</button>');
    $('.tb-body').hidden = !open; $('#tb-help').hidden = !HELP;
  }
  function showTab(){
    root.querySelectorAll('[data-tab]').forEach(function(b){ var on = b.getAttribute('data-tab')===TAB; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
    root.querySelectorAll('[data-pane]').forEach(function(p){ p.hidden = p.getAttribute('data-pane')!==TAB; });
    if(TAB==='dday') drawDday();
  }
  function drawShared(){ drawTimers(); drawPhrases(); drawPoll(); badge(); }
  function take(r){
    SKEW = r.now - Date.now();
    if(r.rev){ REV = r.rev; D = r; LOADED = true; LOAD_ERR = ''; drawShared(); }
    else { D.poll = r.poll; D.live = r.live; drawPoll(); badge(); }
  }
  var loading = false;
  function load(){
    if(loading) return; loading = true;
    H.api('GET', '/api/tools').then(take).catch(function(e){ LOAD_ERR = e.message || '실패'; if(!LOADED) drawPhrases(); }).then(function(){ loading = false; });
  }
  function send(method, url, body, btn){
    if(btn) btn.disabled = true;
    return H.api(method, url, body).then(function(r){ take(r); return r; }).catch(function(e){ H.toast(e.message); throw e; }).finally(function(){ if(btn) btn.disabled = false; });
  }
  var quiet = function(){};
  // 투표 탭을 보고 있고 투표가 진행 중일 때만 2초마다 표를 받는다
  setInterval(function(){
    if(document.hidden || TAB!=='poll' || !(OPEN || POP) || !D.poll || D.poll.closedAt) return;
    H.api('GET', '/api/tools/poll').then(take).catch(quiet);
  }, 2000);

  function startTimer(btn, sec, mode){
    var label = $('#tb-t-label').value;
    send('POST', '/api/tools/timers', { label: label, sec: sec, mode: mode }, btn).then(function(){
      ['#tb-t-label','#tb-t-h','#tb-t-m','#tb-t-s'].forEach(function(s){ $(s).value = ''; });
    }, quiet);
  }
  var ACT = {
    fold: function(){ OPEN = !OPEN; put('tb-open', OPEN?'1':'0'); drawHead(); },
    help: function(){ HELP = !HELP; if(HELP && !OPEN && !POP){ OPEN = true; put('tb-open','1'); } drawHead(); },
    tab: function(b){ TAB = b.getAttribute('data-tab'); put('tb-tab', TAB); showTab(); },
    seg: function(b){
      var name = b.parentNode.getAttribute('data-seg'), v = b.getAttribute('data-v');
      pickSeg(name, v);
      put('tb-'+name, v);
      if(name==='calc'){ CALC_MODE = v; showCalcMode(); }
      if(name==='bdir') drawBalloon();
      if(name==='smode'){ showCalcMode(); drawSplit(); }
      if(name==='team'){ showTeamMode(); LAD = null; $('#tb-team-out').innerHTML = ''; }
    },
    key: function(b){ key(b.getAttribute('data-k')); },
    'copy-res': function(b){ if(!b.classList.contains('dim')) copy(b.textContent.replace(/,/g,'')); },
    copy: function(b){ copy(b.getAttribute('data-v')); },
    hist: function(b){ var h = HIST[+b.getAttribute('data-i')]; if(h){ $('#tb-expr').value = String(h[1]); drawExpr(); } },
    'hist-clear': function(){ HIST = []; put('tb-hist','[]'); drawHist(); },
    't-go': function(b){
      var sec = +b.getAttribute('data-sec');
      if(!sec){
        sec = (toNum($('#tb-t-h').value)||0)*3600+(toNum($('#tb-t-m').value)||0)*60+(toNum($('#tb-t-s').value)||0);
        if(!(sec>0)){ H.toast('시간을 넣어 주세요'); return; }
      }
      startTimer(b, sec, 'down');
    },
    't-up': function(b){ startTimer(b, 0, 'up'); },
    't-op': function(b){ send('POST', '/api/tools/timers/'+encodeURIComponent(b.getAttribute('data-id')), { op: b.getAttribute('data-op'), sec: 60 }, b).catch(quiet); },
    't-del': function(b){
      var t = D.timers.filter(function(x){ return x.id===b.getAttribute('data-id'); })[0];
      if(t && t.running && !tOver(t) && !confirm('가고 있는 타이머예요. 지울까요? 다른 매니저 화면에서도 사라져요.')) return;
      send('DELETE', '/api/tools/timers/'+encodeURIComponent(b.getAttribute('data-id')), null, b).catch(quiet);
    },
    sound: function(){ SOUND = !SOUND; put('tb-sound', SOUND?'1':'0'); drawSound(); if(SOUND){ wakeSound(); setTimeout(beep, 60); } },
    'p-new': function(){ phraseForm({}); },
    'p-cancel': function(){ phraseForm(null); },
    'p-copy': function(b){ var p = phraseOf(b); if(p) copy(p.text); },
    'p-edit': function(b){ var p = phraseOf(b); if(p) phraseForm(p); },
    'p-up': function(b){ send('POST', '/api/tools/phrases/'+encodeURIComponent(b.getAttribute('data-id'))+'/up', {}, b).catch(quiet); },
    'p-del': function(b){
      var p = phraseOf(b); if(!p || !confirm('"'+(p.title || p.text.slice(0, 20))+'" 문구를 지울까요? 다른 매니저 화면에서도 사라져요.')) return;
      send('DELETE', '/api/tools/phrases/'+encodeURIComponent(p.id), null, b).catch(quiet);
    },
    'v-stop': function(b){ if(confirm('투표를 끝낼까요? 끝내면 더 이상 표를 세지 않아요.')) send('POST', '/api/tools/poll/stop', {}, b).catch(quiet); },
    'v-del': function(b){ if(confirm('투표 결과를 지울까요? 다른 매니저 화면에서도 사라져요.')) send('DELETE', '/api/tools/poll', null, b).catch(quiet); },
    'team-go': teamGo,
    lad: function(b){ var i = +b.getAttribute('data-i'); if(LAD && !LAD.done[i]){ LAD.done[i] = true; LAD.fresh = [i]; drawLadder(); } },
    'lad-all': function(){ if(!LAD) return; LAD.fresh = []; LAD.done = LAD.done.map(function(d, i){ if(!d) LAD.fresh.push(i); return true; }); drawLadder(); },
    'd-on': function(b){ var v = $('#tb-d-pick').value.split('|'); if(!v[1]){ H.toast('일정을 골라 주세요'); return; } b.disabled = true; setDday(v[0], v[1], true).catch(function(e){ b.disabled = false; H.toast(e.message); }); },
    'd-off': function(b){ b.disabled = true; setDday(b.getAttribute('data-k'), b.getAttribute('data-id'), false).catch(function(e){ b.disabled = false; H.toast(e.message); }); }
  };
  function phraseOf(b){ var id = b.getAttribute('data-id'); return D.phrases.filter(function(p){ return p.id===id; })[0]; }
  root.addEventListener('click', function(ev){
    var b = ev.target.closest('[data-tb]'); if(!b || b.disabled) return;
    var f = ACT[b.getAttribute('data-tb')]; if(f) f(b);
  });
  // 계산기 버튼을 눌러도 식 칸의 커서가 그대로 있게
  root.addEventListener('mousedown', function(ev){ if(ev.target.closest('[data-tb="key"]')) ev.preventDefault(); });
  root.addEventListener('input', function(ev){
    var id = ev.target.id;
    if(id==='tb-expr') drawExpr();
    else if(/^tb-b-/.test(id)) drawBalloon();
    else if(/^tb-s-/.test(id)) drawSplit();
    else if(id==='tb-names'){ put('tb-names', ev.target.value); showTeamMode(); }
    else if(id==='tb-goals') put('tb-goals', ev.target.value);
  });
  root.addEventListener('keydown', function(ev){
    if(ev.key!=='Enter' || ev.isComposing) return;
    if(ev.target.id==='tb-expr'){ ev.preventDefault(); equal(); }
    else if(/^tb-t-/.test(ev.target.id)){ ev.preventDefault(); ACT['t-go']($('.tb-hms [data-tb="t-go"]')); }
  });
  root.addEventListener('submit', function(ev){
    ev.preventDefault();
    var f = ev.target, btn = f.querySelector('[type=submit]');
    if(f.id==='tb-p-form'){
      if(!f.elements.text.value.trim()){ H.toast('문구를 적어 주세요'); return; }
      send('POST', '/api/tools/phrases', { id: f.elements.id.value || null, title: f.elements.title.value, text: f.elements.text.value }, btn).then(function(){ phraseForm(null); }, quiet);
    }
    if(f.id==='tb-v-form'){
      var opts = f.elements.opts.value.split('\n').map(function(s){ return s.trim(); }).filter(Boolean);
      send('POST', '/api/tools/poll', { q: f.elements.q.value, opts: opts, min: +f.elements.min.value }, btn).then(function(){ f.reset(); }, quiet);
    }
  });

  // 화면을 다시 그리기 전에 부르면 커서와 스크롤을 기억했다가, 돌려받은 함수로 되돌린다
  function hold(){
    var a = document.activeElement, sel = null, tops = [];
    if(!a || !root.contains(a)) a = null;
    if(a){ try { sel = [a.selectionStart, a.selectionEnd]; } catch(e){} }
    root.querySelectorAll('textarea,.tb-lad-wrap').forEach(function(x){ if(x.scrollTop || x.scrollLeft) tops.push([x, x.scrollTop, x.scrollLeft]); });
    return function(){
      if(a && root.contains(a) && document.activeElement!==a){
        a.focus({ preventScroll: true });
        if(sel && sel[0]!==null) try { a.setSelectionRange(sel[0], sel[1]); } catch(e){}
      }
      tops.forEach(function(t){ t[0].scrollTop = t[1]; t[0].scrollLeft = t[2]; });
    };
  }
  window.TOOLBOX = {
    init: function(h){ Object.keys(h).forEach(function(k){ H[k] = h[k]; }); build(); drawHead(); load(); },
    hold: hold,
    // 비워 둔 자리(slot)에 끼운다. pop = 띄운 창 안
    place: function(slot, pop, mobile){
      if(!slot) return;
      POP = pop; MOBILE = mobile; drawHead(); slot.replaceWith(root);
      if(TAB==='dday') drawDday();
    },
    sync: function(rev){ if(rev && rev!==REV) load(); },
    ddayText: ddayText,
    _test: { calc: calc, balloon: balloon, splitRatio: splitRatio, splitLines: splitLines, makeLadder: makeLadder, walk: walk, clock: clock }
  };
})();
