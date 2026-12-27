// tools.js — 🧰 편의 도구 (작업실 롤 티어 칸 아래): 🧮 계산기 · 🗳️ 투표 · 🪜 사다리
//
// 작업실은 20초마다 화면을 통째로 다시 그리므로, 이 칸은 한 번 만든 요소(root)를 계속 들고 있다가
// 다시 그릴 때마다 그 자리에 도로 끼운다 (place). 그래서 쓰던 숫자 · 이름 · 사다리가 지워지지 않는다.
// 계산기 · 사다리는 브라우저 안에서만 돌고, 투표는 매니저 모두가 같이 본다 (서버 tools.js).
(function(){
  'use strict';
  var H = { api: null, toast: function(){}, unfull: function(){} }; // index.html 이 넣어 주는 것
  var D = { poll: null, live: false }, REV = 0, SKEW = 0;

  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function num(n){ return Number(n||0).toLocaleString('ko-KR'); }
  function pad(n){ return String(n).padStart(2,'0'); }
  function get(k, d){ try { var v = localStorage.getItem(k); return v === null ? d : v; } catch(e){ return d; } }
  function put(k, v){ try { localStorage.setItem(k, v); } catch(e){} }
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
    p.then(function(){ say('복사했어요'); }, function(){ say('복사하지 못했어요'); });
  }
  // 전체 화면일 때는 바깥 알림이 안 보여서 이 칸 안에 띄운다
  function say(msg){
    if(!FULL){ H.toast(msg); return; }
    var t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; root.appendChild(t);
    setTimeout(function(){ t.remove(); }, 2600);
  }

  var TABS = [['calc','🧮 계산기'], ['poll','🗳️ 투표'], ['ladder','🪜 사다리']];
  var OPEN = get('tb-open','1') !== '0', TAB = get('tb-tab','calc'), HELP = false, POP = false, MOBILE = false;
  if(!TABS.some(function(t){ return t[0]===TAB; })) TAB = 'calc';
  var root = document.createElement('section');
  root.className = 'card tb'; root.id = 'tools-card';
  function $(sel){ return root.querySelector(sel); }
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
  var HIST = [];
  try { HIST = JSON.parse(get('tb-hist','[]')) || []; } catch(e){ HIST = []; }
  var KEYS = ['C','⌫','%','÷','7','8','9','×','4','5','6','−','1','2','3','+','0','00','.','='];
  function calcPane(){
    return '<div class="tb-two">'+
        '<div><input type="text" class="tb-in tb-expr" id="tb-expr" inputmode="decimal" autocomplete="off" placeholder="예: (1200+300)×3" aria-label="계산식">'+
          '<div class="tb-res" id="tb-res" data-tb="copy-res" title="눌러서 복사">0</div>'+
          '<div class="tb-keys">'+KEYS.map(function(k){ return '<button type="button" data-tb="key" data-k="'+k+'" class="'+(k==='='?'eq':/[0-9.]/.test(k)?'':'op')+'">'+k+'</button>'; }).join('')+'</div></div>'+
        '<div class="tb-hist"><div class="tb-sub"><b>계산 기록</b><button type="button" class="btn tb-sm" data-tb="hist-clear">지우기</button></div><div id="tb-hist"></div></div>'+
      '</div>';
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
  // 남은 시간 글자. up = 지난 시간
  function clock(ms, up){
    var t = up ? Math.floor(ms/1000) : Math.ceil(ms/1000), h = Math.floor(t/3600), m = Math.floor(t%3600/60);
    return (h ? h+':'+pad(m) : m)+':'+pad(t%60);
  }
  function badge(){
    var v = $('[data-tab="poll"] i'), vt = pollOn() ? '진행 중' : '';
    if(v && v.textContent!==vt) v.textContent = vt;
  }
  setInterval(function(){
    if(!D.poll) return;
    var el = $('#tb-p-left'); if(el){ var lt = pollLeft(); if(el.textContent!==lt) el.textContent = lt; }
    badge();
  }, 500);

  // ---- 🗳️ 채팅 투표 (서버가 받는 채팅을 센다) ----
  function pollOn(){ return Boolean(D.poll && !D.poll.closedAt && (!D.poll.endsAt || now() < D.poll.endsAt)); }
  function pollLeft(){
    if(!D.poll) return '';
    if(!pollOn()) return '끝난 투표';
    return D.poll.endsAt ? '남은 시간 '+clock(D.poll.endsAt-now()) : clock(now()-D.poll.startedAt, true)+' 지남';
  }
  var VMIN = 2, VMAX = 9, VO = ['', ''], NEWP = false; // VO = 새 투표 항목 칸, NEWP = 전체 화면에서 지난 결과 대신 새 투표 칸 보기
  function pollPane(){
    return '<div id="tb-poll"></div>'+
      '<form class="tb-form" id="tb-v-form"><div class="tb-sub" id="tb-v-head"><b>새 투표</b><button type="button" class="btn tb-sm tb-right" data-tb="v-back" id="tb-v-back">← 지난 결과</button>'+fullBtn().replace(' tb-right', '')+'</div>'+
        '<input type="text" class="tb-in tb-v-q" name="q" maxlength="80" autocomplete="off" placeholder="질문 (선택) 예: 저녁 메뉴" aria-label="투표 질문">'+
        '<div id="tb-v-opts"></div>'+
        '<div class="tb-end"><label class="tb-inline">제한 시간 <select class="tb-in" name="min"><option value="0">없음</option><option value="1">1분</option><option value="3">3분</option><option value="5">5분</option><option value="10">10분</option></select></label><button type="submit" class="btn primary">▶ 투표 시작</button></div></form>';
  }
  function drawOpts(focus){
    $('#tb-v-opts').innerHTML = VO.map(function(v, i){
      return '<div class="tb-opt"><em>'+(i+1)+'</em><input type="text" class="tb-in" data-opt="'+i+'" maxlength="40" autocomplete="off" value="'+esc(v)+'" placeholder="항목 '+(i+1)+'" aria-label="항목 '+(i+1)+'">'+
        '<button type="button" data-tb="v-opt-del" data-i="'+i+'" title="이 항목 빼기" aria-label="항목 '+(i+1)+' 빼기"'+(VO.length<=VMIN?' disabled':'')+'>✕</button></div>';
    }).join('')+(VO.length<VMAX ? '<button type="button" class="btn tb-sm" data-tb="v-opt-add">+ 항목 추가</button>' : '');
    if(focus!==undefined){ var el = $('[data-opt="'+focus+'"]'); if(el) el.focus(); }
  }
  function addOpt(){ if(VO.length<VMAX){ VO.push(''); drawOpts(VO.length-1); } }
  function pollNotice(p){ return (p.q ? '[투표] '+p.q+' / ' : '[투표] ')+p.opts.map(function(o, i){ return (i+1)+'. '+o; }).join(' / ')+' / 채팅에 번호만 쳐 주세요'; }
  function pollResult(p){ return (p.q ? p.q+' ' : '')+'투표 결과: '+p.opts.map(function(o, i){ return o+' '+num(p.counts[i])+'표'; }).join(', ')+' (총 '+num(p.total)+'표)'; }
  // 끝내기 · 지우기 확인. 전체 화면에서 확인 창을 띄우면 전체 화면이 풀려서, 그때는 버튼을 두 번 누르게 한다
  var SURE = '', SURE_T = 0, POLL_HTML = null;
  function sure(key, msg){
    if(!FULL) return confirm(msg);
    if(SURE===key && Date.now() < SURE_T){ SURE = ''; return true; }
    SURE = key; SURE_T = Date.now()+4000; drawPoll();
    setTimeout(function(){ if(SURE && Date.now() >= SURE_T){ SURE = ''; drawPoll(); } }, 4100);
    return false;
  }
  function drawPoll(){
    var p = D.poll, on = pollOn(), el = $('#tb-poll'), html;
    if(on || !p) NEWP = false;
    // 전체 화면에서는 결과와 새 투표 칸 중 하나만 크게 보인다
    el.hidden = FULL && NEWP; $('#tb-v-form').hidden = on || Boolean(FULL && p && !NEWP);
    $('#tb-v-head').hidden = Boolean(p && !NEWP); $('#tb-v-back').hidden = !NEWP;
    if(!p){ el.innerHTML = POLL_HTML = ''; return; }
    var max = Math.max.apply(null, p.counts);
    html = '<div class="tb-poll'+(on?' on':'')+'"><div class="tb-sub"><b>'+esc(p.q || '채팅 투표')+'</b><span id="tb-p-left"></span>'+fullBtn()+'</div>'+
      (on ? '<p class="tb-p-how">채팅에 번호만 쳐 주세요</p>' : '')+
      (on && !D.live ? '<div class="tb-warn">지금 방송 채팅에 연결돼 있지 않아요. 방송이 켜지고 연결되면 그때부터 세요.</div>' : '')+
      p.opts.map(function(o, i){
        var c = p.counts[i], pct = p.total ? c/p.total*100 : 0;
        return '<div class="tb-bar'+(c && c===max?' top1':'')+'"><i style="width:'+pct.toFixed(1)+'%"></i><span><em>'+(i+1)+'</em>'+esc(o)+'</span><b>'+num(c)+'표 <small>'+Math.round(pct)+'%</small></b></div>';
      }).join('')+
      '<div class="tb-end"><span class="tb-note">총 '+num(p.total)+'명'+(p.by ? ' · '+esc(p.by) : '')+'</span>'+
        (on ? '<button type="button" class="btn tb-sm" data-tb="copy" data-v="'+esc(pollNotice(p))+'">📋 안내 문구 복사</button><button type="button" class="btn primary tb-sm" data-tb="v-stop">'+(SURE==='stop' ? '한 번 더 누르면 끝나요' : '■ 투표 끝내기')+'</button>'
            : '<button type="button" class="btn tb-sm" data-tb="copy" data-v="'+esc(pollResult(p))+'">📋 결과 복사</button><button type="button" class="btn tb-sm" data-tb="v-del">'+(SURE==='del' ? '한 번 더 누르면 지워져요' : '결과 지우기')+'</button>'+(FULL ? '<button type="button" class="btn primary tb-sm" data-tb="v-new">+ 새 투표</button>' : ''))+'</div></div>';
    if(html!==POLL_HTML) el.innerHTML = POLL_HTML = html; // 바뀐 게 없으면 그대로 (누르는 중에 버튼이 바뀌지 않게)
    $('#tb-p-left').textContent = pollLeft();
  }

  // ---- 🪜 사다리 (브라우저 안에서만). 인원 → 이름 · 결과 적기 → 시작 → 캐릭터를 누르면 내려가기 ----
  var LMIN = 2, LMAX = 20, FACES = ['🐶','🐱','🐰','🦊','🐻','🐼','🐯','🦁','🐮','🐷','🐸','🐵','🐔','🐧','🐨','🐹','🦄','🐙','🐢','🐳'];
  var L = { n: 4, names: [], goals: [], play: false, lad: null, done: [], run: 0, token: 0 }, FULL = false, NATIVE = false;
  try { var lsv = JSON.parse(get('tb-lad','null')); if(lsv){ L.n = Math.min(LMAX, Math.max(LMIN, +lsv.n||4)); L.names = lsv.names||[]; L.goals = lsv.goals||[]; } } catch(e){}
  function ladSave(){ put('tb-lad', JSON.stringify({ n: L.n, names: L.names.slice(0, L.n), goals: L.goals.slice(0, L.n) })); }
  function nameOf(i){ return (L.names[i]||'').trim() || (i+1)+'번'; }
  function goalOf(c){ return (L.goals[c]||'').trim() || '통과'; }
  // 누가 어디로 갈지 먼저 고르게 섞어 정하고, 그대로 되는 가로줄을 만든다
  // (가로줄만 아무렇게나 그으면 자기 자리 근처로 갈 확률이 높아서 공평하지 않다)
  function makeLadder(n){
    var goal = shuffle(Array.from({ length: n }, function(_, i){ return i; })); // goal[사람] = 도착 칸
    var at = Array.from({ length: n }, function(_, i){ return i; }), rungs = [], last = -1, j, t;
    function swap(k){ rungs.push(k); t = at[k]; at[k] = at[k+1]; at[k+1] = t; last = k; }
    for(var c=0;c<Math.min(n*2, 16);c++){ j = rnd(n-1); if(j!==last) swap(j); }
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
      if(r[0]!==col && r[0]+1!==col) return;
      pts.push([col, r[1]]); col = r[0]===col ? col+1 : col-1; pts.push([col, r[1]]);
    });
    pts.push([col, l.h]);
    return { col: col, pts: pts };
  }
  function lx(c){ return (c+0.5)/L.n*1000; }
  function drawLadder(){
    var cols = Array.from({ length: L.n }, function(_, k){ return k; }), l = L.lad;
    function field(kind, k, ph){ return '<input type="text" class="tb-in" data-lad="'+kind+'" data-i="'+k+'" maxlength="20" autocomplete="off" value="'+esc(L[kind][k]||'')+'" placeholder="'+ph+'">'; }
    var lines = cols.map(function(c){ return '<line x1="'+lx(c)+'" y1="0" x2="'+lx(c)+'" y2="1000"/>'; }).join('');
    if(L.play) lines += l.rungs.map(function(r){ var y = r[1]/l.h*1000; return '<line x1="'+lx(r[0])+'" y1="'+y+'" x2="'+lx(r[0]+1)+'" y2="'+y+'"/>'; }).join('');
    $('#tb-ladder').innerHTML = '<div class="tb-l-top">'+
        (L.play ? '<b>캐릭터를 누르면 내려가요</b>'
                : '<b>참여 인원</b><span class="tb-step"><button type="button" data-tb="l-n" data-d="-1" aria-label="한 명 줄이기"'+(L.n<=LMIN?' disabled':'')+'>−</button><em>'+L.n+'명</em><button type="button" data-tb="l-n" data-d="1" aria-label="한 명 늘리기"'+(L.n>=LMAX?' disabled':'')+'>+</button></span>')+
        fullBtn()+'</div>'+
      '<div class="tb-l-box"><div class="tb-lw"><div class="tb-l" style="min-width:'+L.n*66+'px">'+
        '<div class="tb-l-row">'+cols.map(function(k){
          return '<div class="tb-c'+k%8+'"><button type="button" class="tb-face" data-tb="l-go" data-i="'+k+'"'+(L.play?'':' disabled')+' aria-label="'+esc(nameOf(k))+' 내려가기">'+FACES[k]+'</button>'+
            (L.play ? '<span title="'+esc(nameOf(k))+'">'+esc(nameOf(k))+'</span>' : field('names', k, (k+1)+'번'))+'</div>'; }).join('')+'</div>'+
        '<div class="tb-l-board" style="--h:'+(L.play ? Math.max(320, l.h*13) : 320)+'px"><svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">'+lines+'<g></g></svg></div>'+
        '<div class="tb-l-row goal">'+cols.map(function(c){ return '<div data-goal="'+c+'">'+(L.play ? '<span title="'+esc(goalOf(c))+'">'+esc(goalOf(c))+'</span><i></i>' : field('goals', c, '통과'))+'</div>'; }).join('')+'</div>'+
      '</div></div>'+(L.play ? '' : '<button type="button" class="btn primary tb-l-start" data-tb="l-start">사다리 타기 시작</button>')+'</div>'+
      (L.play ? '<div class="tb-end"><button type="button" class="btn" data-tb="l-again">↺ 다시 하기</button><button type="button" class="btn primary" data-tb="l-all" id="tb-l-all">전체 결과 보기</button></div><div id="tb-l-res"></div>'
              : '<p class="tb-note" id="tb-l-msg">위에는 이름, 아래에는 결과를 적어 주세요. 결과를 비워 둔 칸은 "통과"가 돼요.</p>');
  }
  function setLadN(n){ L.n = Math.min(LMAX, Math.max(LMIN, n)); ladSave(); drawLadder(); }
  function ladSetup(){ L.token++; L.play = false; L.lad = null; L.run = 0; drawLadder(); }
  function ladStart(){
    if(!L.goals.slice(0, L.n).some(function(g){ return (g||'').trim(); })){
      var m = $('#tb-l-msg'); m.textContent = '아래 칸에 결과를 하나 이상 적어 주세요. 예: 벌칙'; m.classList.add('warn');
      var f = root.querySelector('[data-lad="goals"]'); if(f) f.focus();
      return;
    }
    L.token++; L.lad = makeLadder(L.n); L.done = Array(L.n).fill(false); L.run = 0; L.play = true;
    drawLadder();
  }
  function ladGo(list, all){
    if(!L.play) return;
    list = list.filter(function(i){ return !L.done[i]; });
    if(!list.length) return;
    var board = $('.tb-l-board'), g = $('.tb-l-board g'), token = L.token, slow = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    var W = board.clientWidth/1000, H = board.clientHeight/1000;
    if(!all) g.querySelectorAll('polyline').forEach(function(p){ p.classList.add('old'); }); // 앞사람 길은 흐리게
    else g.querySelectorAll('polyline').forEach(function(p){ p.classList.remove('old'); });
    list.forEach(function(i){
      L.done[i] = true; L.run++;
      var fb = root.querySelector('.tb-face[data-i="'+i+'"]'); fb.disabled = true; fb.classList.add('done');
      var w = walk(L.lad, i), pts = w.pts.map(function(p){ return [lx(p[0]), p[1]/L.lad.h*1000]; }), seg = [], sum = 0;
      for(var k=1;k<pts.length;k++){ var d = Math.abs(pts[k][0]-pts[k-1][0])*W+Math.abs(pts[k][1]-pts[k-1][1])*H; seg.push(d); sum += d; }
      var line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline'); line.setAttribute('class', 'tb-c'+i%8); g.appendChild(line);
      var face = document.createElement('i'); face.className = 'tb-run'; face.textContent = FACES[i]; board.appendChild(face);
      var from = performance.now(), dur = slow ? Math.min(6000, Math.max(2200, sum*3)) : 0;
      (function step(now){
        if(token!==L.token) return; // 다시 하기를 눌렀으면 그만
        var t = dur ? Math.min(1, Math.max(0, (now-from)/dur)) : 1, left = t*sum, out = [pts[0]], k = 0, at = pts[0];
        while(k < seg.length && left >= seg[k]){ left -= seg[k]; k++; out.push(at = pts[k]); }
        if(k < seg.length){ var r = seg[k] ? left/seg[k] : 1; at = [pts[k][0]+(pts[k+1][0]-pts[k][0])*r, pts[k][1]+(pts[k+1][1]-pts[k][1])*r]; out.push(at); }
        if(t >= 1) out = pts;
        line.setAttribute('points', out.map(function(p){ return p[0]+','+p[1]; }).join(' '));
        face.style.left = at[0]/10+'%'; face.style.top = at[1]/10+'%';
        if(t < 1){ requestAnimationFrame(step); return; }
        face.remove(); L.run--;
        var goal = root.querySelector('[data-goal="'+w.col+'"]'); goal.className = 'on tb-c'+i%8; goal.querySelector('i').textContent = FACES[i]+' '+nameOf(i);
        if(!L.run && L.done.every(Boolean)) ladResult();
      })(from);
    });
    if(L.done.every(Boolean)) $('#tb-l-all').disabled = true;
  }
  function ladResult(){
    var ord = Array.from({ length: L.n }, function(_, i){ return i; });
    $('.tb-l-board g').querySelectorAll('polyline').forEach(function(p){ p.classList.remove('old'); });
    $('#tb-l-res').innerHTML = '<div class="tb-l-res">'+ord.map(function(i){ return '<div class="tb-c'+i%8+'"><span>'+FACES[i]+' '+esc(nameOf(i))+'</span><b>'+esc(goalOf(L.lad.goal[i]))+'</b></div>'; }).join('')+'</div>'+
      '<div class="tb-end"><button type="button" class="btn tb-sm" data-tb="copy" data-v="'+esc(ord.map(function(i){ return nameOf(i)+' → '+goalOf(L.lad.goal[i]); }).join(', '))+'">📋 결과 복사</button></div>';
  }
  // ⛶ 전체 화면 (사다리 · 투표): 이 칸을 통째로 키운다. 브라우저 전체 화면이 안 되는 기기(아이폰)는 창 가득으로.
  function fullText(){ return FULL ? '✕ 전체 화면 닫기' : '⛶ 전체 화면'; }
  function fullBtn(){ return '<button type="button" class="btn tb-sm tb-right" data-tb="full">'+fullText()+'</button>'; }
  function setFull(on){
    if(on===FULL) return;
    FULL = on; root.classList.toggle('tb-full', on);
    document.documentElement.style.overflow = on ? 'hidden' : '';
    root.querySelectorAll('[data-tb="full"]').forEach(function(b){ b.textContent = fullText(); });
    SURE = ''; NEWP = false; POLL_HTML = null; drawPoll();
    if(on){
      NATIVE = false;
      if(root.requestFullscreen) root.requestFullscreen().then(function(){ if(FULL) NATIVE = true; else document.exitFullscreen(); }).catch(function(){});
    } else {
      if(document.fullscreenElement===root) document.exitFullscreen().catch(function(){});
      NATIVE = false; H.unfull(); // 그동안 미뤄 둔 화면 다시 그리기
    }
  }
  document.addEventListener('fullscreenchange', function(){ if(!document.fullscreenElement && FULL && NATIVE) setFull(false); });
  document.addEventListener('keydown', function(ev){ if(ev.key==='Escape' && FULL && !document.fullscreenElement) setFull(false); });

  // ---- 칸 전체 ----
  var HELP_TEXT = '방송할 때 자주 쓰는 도구 모음이에요. <b>🗳️ 투표</b>는 매니저 모두가 같이 보고, <b>🧮 계산기 · 🪜 사다리</b>는 내 화면에서만 돌아요. '+
    '투표는 채팅에 번호만 친 것(1, 1번, 111)을 한 아이디당 한 표로 세고, 다시 치면 나중 것으로 바뀌어요. '+
    '사다리는 이름과 결과를 적고 시작을 누른 뒤 캐릭터를 누르면 내려가요. 누가 어디로 갈지는 모두 같은 확률이에요. '+
    '투표와 사다리는 ⛶ 전체 화면으로 크게 볼 수 있어요 (Esc 로 나가기).';
  function build(){
    root.innerHTML = '<h2 class="tb-h"></h2><div class="tb-body"><p class="help-text" id="tb-help" hidden>'+HELP_TEXT+'</p>'+
      '<div class="tb-tabs" role="tablist">'+TABS.map(function(t){ return '<button type="button" role="tab" class="memo-tab" data-tb="tab" data-tab="'+t[0]+'">'+t[1]+'<i></i></button>'; }).join('')+'</div>'+
      '<div data-pane="calc">'+calcPane()+'</div>'+
      '<div data-pane="poll">'+pollPane()+'</div><div data-pane="ladder" id="tb-ladder"></div></div>';
    drawHist(); drawLadder(); drawOpts(); drawShared(); showTab();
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
  }
  function drawShared(){ drawPoll(); badge(); }
  function take(r){
    SKEW = r.now - Date.now();
    if(r.rev){ REV = r.rev; D = r; drawShared(); }
    else { D.poll = r.poll; D.live = r.live; drawPoll(); badge(); }
  }
  var loading = false;
  function load(){
    if(loading) return; loading = true;
    H.api('GET', '/api/tools').then(take).catch(quiet).then(function(){ loading = false; });
  }
  function send(method, url, body, btn){
    if(btn) btn.disabled = true;
    return H.api(method, url, body).then(function(r){ take(r); return r; }).catch(function(e){ say(e.message); throw e; }).finally(function(){ if(btn) btn.disabled = false; });
  }
  var quiet = function(){};
  // 투표 탭을 보고 있고 투표가 진행 중일 때만 2초마다 표를 받는다
  setInterval(function(){
    if(document.hidden || !root.isConnected || TAB!=='poll' || !(OPEN || POP) || !D.poll || D.poll.closedAt) return;
    H.api('GET', '/api/tools/poll').then(take).catch(quiet);
  }, 2000);

  var ACT = {
    fold: function(){ OPEN = !OPEN; put('tb-open', OPEN?'1':'0'); drawHead(); },
    help: function(){ HELP = !HELP; if(HELP && !OPEN && !POP){ OPEN = true; put('tb-open','1'); } drawHead(); },
    tab: function(b){ TAB = b.getAttribute('data-tab'); put('tb-tab', TAB); showTab(); },
    key: function(b){ key(b.getAttribute('data-k')); },
    'copy-res': function(b){ if(!b.classList.contains('dim')) copy(b.textContent.replace(/,/g,'')); },
    copy: function(b){ copy(b.getAttribute('data-v')); },
    hist: function(b){ var h = HIST[+b.getAttribute('data-i')]; if(h){ $('#tb-expr').value = String(h[1]); drawExpr(); } },
    'hist-clear': function(){ HIST = []; put('tb-hist','[]'); drawHist(); },
    'v-stop': function(b){ if(sure('stop', '투표를 끝낼까요? 끝내면 더 이상 표를 세지 않아요.')) send('POST', '/api/tools/poll/stop', {}, b).catch(quiet); },
    'v-del': function(b){ if(sure('del', '투표 결과를 지울까요? 다른 매니저 화면에서도 사라져요.')) send('DELETE', '/api/tools/poll', null, b).catch(quiet); },
    'v-new': function(){ NEWP = true; drawPoll(); root.scrollTop = 0; $('.tb-v-q').focus(); },
    'v-back': function(){ NEWP = false; drawPoll(); },
    'v-opt-add': addOpt,
    'v-opt-del': function(b){ var i = +b.getAttribute('data-i'); VO.splice(i, 1); drawOpts(Math.min(i, VO.length-1)); },
    'l-n': function(b){ setLadN(L.n + (+b.getAttribute('data-d'))); },
    'l-start': ladStart,
    'l-go': function(b){ ladGo([+b.getAttribute('data-i')]); },
    'l-all': function(){ var rest = []; L.done.forEach(function(d, i){ if(!d) rest.push(i); }); ladGo(rest, true); },
    'l-again': function(){ ladSetup(); },
    full: function(){ setFull(!FULL); }
  };
  root.addEventListener('click', function(ev){
    var b = ev.target.closest('[data-tb]'); if(!b || b.disabled) return;
    var f = ACT[b.getAttribute('data-tb')]; if(f) f(b);
  });
  // 계산기 버튼을 눌러도 식 칸의 커서가 그대로 있게
  root.addEventListener('mousedown', function(ev){ if(ev.target.closest('[data-tb="key"]')) ev.preventDefault(); });
  root.addEventListener('input', function(ev){
    var id = ev.target.id;
    if(id==='tb-expr') drawExpr();
    else if(ev.target.hasAttribute('data-opt')) VO[+ev.target.getAttribute('data-opt')] = ev.target.value;
    else if(ev.target.hasAttribute('data-lad')){ L[ev.target.getAttribute('data-lad')][+ev.target.getAttribute('data-i')] = ev.target.value; ladSave(); var lm = $('#tb-l-msg.warn'); if(lm){ lm.classList.remove('warn'); lm.textContent = '결과를 비워 둔 칸은 "통과"가 돼요.'; } }
  });
  root.addEventListener('keydown', function(ev){
    if(ev.key!=='Enter' || ev.isComposing) return;
    if(ev.target.id==='tb-expr'){ ev.preventDefault(); equal(); }
    // 투표: 엔터를 치면 다음 항목으로, 마지막 칸이면 새 칸
    else if(ev.target.classList.contains('tb-v-q')){ ev.preventDefault(); $('[data-opt="0"]').focus(); }
    else if(ev.target.hasAttribute('data-opt')){
      ev.preventDefault();
      var oi = +ev.target.getAttribute('data-opt'), on = $('[data-opt="'+(oi+1)+'"]');
      if(on){ on.focus(); on.select(); } else if(ev.target.value.trim()) addOpt();
    }
    // 사다리: 엔터를 치면 다음 칸으로
    else if(ev.target.hasAttribute('data-lad')){
      ev.preventDefault();
      var all = Array.from(root.querySelectorAll('[data-lad]')), nx = all[all.indexOf(ev.target)+1];
      if(nx){ nx.focus(); nx.select(); }
    }
  });
  // 여러 줄을 붙여넣으면 한 줄씩 항목 칸에 나눠 넣는다
  root.addEventListener('paste', function(ev){
    if(!ev.target.hasAttribute || !ev.target.hasAttribute('data-opt')) return;
    var rows = ev.clipboardData.getData('text').split(/\r?\n/).map(function(x){ return x.trim().slice(0, 40); }).filter(Boolean);
    if(rows.length < 2) return;
    ev.preventDefault();
    var i = +ev.target.getAttribute('data-opt');
    rows.slice(0, VMAX-i).forEach(function(x, k){ VO[i+k] = x; });
    drawOpts(Math.min(i+rows.length, VO.length)-1);
  });
  root.addEventListener('submit', function(ev){
    ev.preventDefault();
    var f = ev.target, btn = f.querySelector('[type=submit]');
    if(f.id==='tb-v-form'){
      var opts = VO.map(function(x){ return x.trim(); }).filter(Boolean);
      if(opts.length < VMIN){
        say('항목을 '+VMIN+'개 이상 적어 주세요');
        for(var k=0;k<VO.length;k++) if(!VO[k].trim()){ $('[data-opt="'+k+'"]').focus(); break; }
        return;
      }
      send('POST', '/api/tools/poll', { q: f.elements.q.value, opts: opts, min: +f.elements.min.value }, btn).then(function(){ f.reset(); VO = ['', '']; drawOpts(); }, quiet);
    }
  });

  // 화면을 다시 그리기 전에 부르면 커서와 스크롤을 기억했다가, 돌려받은 함수로 되돌린다
  function hold(){
    var a = document.activeElement, sel = null, tops = [];
    if(!a || !root.contains(a)) a = null;
    if(a){ try { sel = [a.selectionStart, a.selectionEnd]; } catch(e){} }
    root.querySelectorAll('textarea,.tb-lw').forEach(function(x){ if(x.scrollTop || x.scrollLeft) tops.push([x, x.scrollTop, x.scrollLeft]); });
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
    },
    sync: function(rev){ if(rev && rev!==REV) load(); },
    isFull: function(){ return FULL; },
    _test: { calc: calc, makeLadder: makeLadder, walk: walk, clock: clock }
  };
})();
