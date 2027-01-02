// segu.js — 🏆 쇠구컵 칸 (작업실 달력 아래). 서버 쪽은 /segu.js
// 방송 일지(diary.js)처럼 한 번 만든 요소를 들고 있다가, 작업실이 화면을 다시 그릴 때마다 그 자리에 도로 끼운다.
(function(){
  'use strict';
  var EVERY = 60 * 1000, SITE = 'https://segucup.com/schedule/';
  var api = null, modal = null, VS = 0, ONE = 0, CH = 0, VSTOP = 0, D = null, ERR = '', HELP = false, LAST = 0, BUSY = false, PRESS = '';
  var OPEN = get('segu-open', '1') !== '0', TAB = get('segu-tab', 'br');
  var TABS = [['br','대진'], ['team','팀'], ['day','일정']];
  var LANES = [['top','탑'], ['jungle','정글'], ['mid','미드'], ['adc','원딜'], ['support','서폿']];
  if(!TABS.some(function(t){ return t[0] === TAB; })) TAB = 'br';
  var root = document.createElement('section');
  root.className = 'card sg'; root.id = 'segu-card';

  function get(k, d){ try { var v = localStorage.getItem(k); return v === null ? d : v; } catch(e){ return d; } }
  function put(k, v){ try { localStorage.setItem(k, v); } catch(e){} }
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
  function two(n){ return (n<10?'0':'')+n; }
  function today(){ var d = new Date(); return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate()); }
  function md(k){ if(!k) return '날짜 미정'; var d = new Date(+k.slice(0,4), +k.slice(5,7)-1, +k.slice(8,10)); return (d.getMonth()+1)+'/'+d.getDate()+'('+'일월화수목금토'[d.getDay()]+')'; }
  function team(seat){ return D.teams.filter(function(t){ return t.seat === seat; })[0] || null; }
  function mine(){ return D.teams.filter(function(t){ return t.mine; })[0] || null; }
  function sideName(s){ var t = s.seat && team(s.seat); return t ? t.name : s.from ? s.from.no+'경기 '+(s.from.win ? '승자' : '패자') : '미정'; }
  function person(name, id){ return id ? '<a href="https://www.sooplive.com/station/'+encodeURIComponent(id)+'" target="_blank" rel="noopener">'+esc(name)+'</a>' : esc(name); }
  function boText(m){ return m.bo === 1 ? '단판' : m.bo+'판 '+Math.ceil(m.bo/2)+'선승'; }

  // ---- 이상호 팀 한 줄: 다음 경기 · 끝났으면 순위 ----
  function mineHTML(){
    var t = mine();
    if(!t || !D.matches.length) return '';
    var has = function(m){ return m.sides.some(function(s){ return s.seat === t.seat; }); };
    var next = D.matches.filter(function(m){ return m.winner === null && has(m); })[0];
    var lost = D.matches.filter(function(m){ return m.winner !== null && m.winner !== t.seat && has(m) && m.place; })[0];
    var fin = D.matches.filter(function(m){ return m.group === 'final'; })[0], msg;
    if(fin && fin.winner === t.seat) msg = '🏆 <b>우승</b>했어요!';
    else if(lost) msg = '<b>'+lost.place+'위</b>로 대회를 마쳤어요';
    else if(next){
      var other = next.sides[0].seat === t.seat ? next.sides[1] : next.sides[0];
      msg = '다음 경기 <b>'+next.no+'경기 '+esc(next.round)+'</b> · 상대 <b>'+esc(sideName(other))+'</b> · '+md(next.date)+' '+(next.time || '시각 미정')+' · '+boText(next);
    } else msg = '다음 경기 상대와 자리는 아직 정해지지 않았어요';
    return '<div class="sg-me"><b>'+esc(t.name)+'</b> '+msg+'</div>';
  }

  // ---- 대진 ----
  function matchHTML(m, area){
    var open = m.sides.some(function(s){ return s.seat && team(s.seat); }); // 한 팀이라도 정해진 경기는 눌러서 두 팀 멤버 보기
    return '<div class="sg-m" style="grid-area:'+area+'"><div class="sg-mt"><b>'+m.no+'경기 '+esc(m.round)+'</b><span>'+md(m.date)+(m.time ? ' '+m.time : '')+' · '+boText(m)+'</span></div>'+
      m.sides.map(function(s){
        var t = s.seat && team(s.seat), end = m.winner !== null, win = end && s.seat === m.winner;
        return '<'+(open ? 'button type="button" data-sg="vs" data-no="'+m.no+'" title="눌러서 두 팀 멤버 보기"' : 'div')+' class="sg-t'+(t ? '' : ' tbd')+(t && t.mine ? ' mine' : '')+(win ? ' win' : end ? ' lose' : '')+'"><span class="nm">'+esc(sideName(s))+'</span>'+
          '<span class="sc">'+(s.score !== null ? s.score : win ? '승' : end ? '패' : '-')+'</span></'+(open ? 'button' : 'div')+'>';
      }).join('')+
      (m.group === 'final' && m.winner !== null && team(m.winner) ? '<div class="sg-win">🏆 '+esc(team(m.winner).name)+' 우승</div>' : '')+'</div>';
  }
  function bracketHTML(){
    if(!D.matches.length) return '<div class="empty">대진이 아직 나오지 않았어요.</div>';
    // 쇠구컵 대진 자리: 승자조 1 · 2 → 3 → 결승 6, 패자조 4 → 5 → 결승 6
    if(D.matches.length !== 6) return '<div class="sg-list">'+D.matches.map(function(m){ return matchHTML(m, 'auto'); }).join('')+'</div>';
    return '<div class="sg-br"><div class="sg-z" style="grid-area:zw">승자조</div><div class="sg-z" style="grid-area:zf">결승</div><div class="sg-z" style="grid-area:zl">패자조</div>'+
      D.matches.map(function(m){ return matchHTML(m, 'm'+m.no); }).join('')+'</div>';
  }

  // ---- 대진 상세 창: 같은 경기의 두 팀 멤버를 라인끼리 마주 보게 ----
  //   작업실은 창 안에 .gv-top 이 있으면 메모장을 창 위로 올리고 창을 메모장 옆으로 비킨다 (index.html 의 placeGvModal)
  function avatar(id, cls){ return '<span class="'+cls+'">'+(/^[a-z0-9_]+$/i.test(id || '') ? '<img src="https://profile.img.sooplive.com/LOGO/'+id.slice(0,2)+'/'+id+'/'+id+'.jpg" alt="" loading="lazy" onerror="this.remove()">' : '')+'</span>'; }
  function maybe(s){ // 아직 안 정해진 자리: 올 수 있는 두 팀
    var m = s.from && D.matches.filter(function(x){ return x.no === s.from.no; })[0];
    var n = m ? m.sides.map(function(x){ var t = x.seat && team(x.seat); return t ? t.name : ''; }).filter(Boolean) : [];
    return n.length === 2 ? n.join(' 또는 ') : '아직 정해지지 않았어요';
  }
  function vsTop(s){
    var t = s.seat && team(s.seat);
    if(!t) return '<div class="sg-vt">'+avatar('', 'sg-av big')+'<b>'+esc(sideName(s))+'</b><small>'+esc(maybe(s))+'</small></div>';
    return '<div class="sg-vt'+(t.mine ? ' mine' : '')+'">'+avatar(t.mgrId, 'sg-av big')+'<b>'+esc(t.name)+'</b><small>'+(t.mgr ? '감독 '+person(t.mgr, t.mgrId) : '')+(t.coaches.length ? ' · 코치 '+esc(t.coaches.join(', ')) : '')+'</small></div>';
  }
  // 신청 때 적은 주 챔피언 가운데 그림이 있는 것 (쇠구컵 홈페이지도 앞에서부터 셋을 모스트로 보여 준다)
  function champsOf(p){ return p.champs.filter(function(c){ return c.i; }); }
  function champImg(c, size){ return '<img src="'+esc(D.champImg+c.i+'.png')+'" alt="'+esc(c.n)+'" title="'+esc(c.n)+'" width="'+size+'" height="'+size+'" loading="lazy">'; }
  function nameBtn(p){ return '<button type="button" class="sg-nb" title="'+esc(p.name)+' 자세히 보기">'+esc(p.name)+'</button>'; } // 누르는 일은 바깥 칸(data-sg="p")이 맡는다
  function vsPlayer(p){
    var three = champsOf(p).slice(0, 3);
    return '<div class="sg-vp" data-sg="p" data-slot="'+p.slot+'">'+avatar(p.id, 'sg-av')+'<div><div class="nm">'+nameBtn(p)+'</div>'+
      '<div class="in">'+esc([p.tier, p.games].filter(Boolean).join(' · '))+'</div>'+
      (p.rec ? '<div class="in"><a href="'+esc(p.rec.url)+'" target="_blank" rel="noopener" title="전적 보기">'+esc(p.rec.name || '전적 보기')+' ↗</a></div>' : '')+
      '<div class="sg-pk" title="모스트 챔피언">'+(three.length ? three.map(function(c){ return champImg(c, 30); }).join('') : p.champs.slice(0, 3).map(function(c){ return '<span>'+esc(c.n)+'</span>'; }).join(''))+'</div></div></div>';
  }
  function vsHTML(m){
    var ts = m.sides.map(function(s){ return s.seat && team(s.seat); }), end = m.sides.every(function(s){ return s.score !== null; });
    var cell = function(t, lane){ return '<div class="sg-vc'+(t && t.mine ? ' mine' : '')+'">'+(t ? D.players.filter(function(p){ return p.lane === lane && t.slots.indexOf(p.slot) >= 0; }).map(vsPlayer).join('') : '')+'</div>'; };
    var some = ts.some(function(t){ return t && t.slots.length; });
    return '<button type="button" class="modal-x" data-action="close-modal" aria-label="닫기" title="닫기">✕</button>'+
      '<div class="sg-vh"><h3>'+m.no+'경기 '+esc(m.round)+'</h3><small>'+md(m.date)+(m.time ? ' '+m.time : '')+' · '+boText(m)+'</small>'+
        '<button type="button" class="btn sg-memo" data-action="memo-panel" title="메모장을 옆에 띄워 이 창과 같이 쓰기">📝 메모장 같이 보기</button></div>'+
      '<div class="gv-top">'+vsTop(m.sides[0])+'<div class="sg-vv">'+(end ? m.sides[0].score+' : '+m.sides[1].score : 'VS')+'</div>'+vsTop(m.sides[1])+'</div>'+
      (some ? '<div class="sg-vg">'+LANES.map(function(l){ return cell(ts[0], l[0])+'<span class="sg-vl">'+l[1]+'</span>'+cell(ts[1], l[0]); }).join('')+'</div>' : '<div class="empty">선수가 아직 정해지지 않았어요.</div>');
  }
  // ---- 선수 상세 (쇠구컵 홈페이지의 선수 카드처럼): 사진 · 챔피언 그림 · 방송국 · 전적 · 판수 · 대회 이력 · 어필 ----
  function player(slot){ return D.players.filter(function(p){ return p.slot === slot; })[0] || null; }
  function laneName(k){ var l = LANES.filter(function(x){ return x[0] === k; })[0]; return l ? l[1] : k; }
  function splash(c){ return c && /^\w+$/.test(c.i) ? 'url(https://ddragon.leagueoflegends.com/cdn/img/champion/splash/'+c.i+'_0.jpg)' : 'none'; }
  function oneHTML(p){
    var cs = champsOf(p), c = cs[CH] || cs[0], t = D.teams.filter(function(x){ return x.slots.indexOf(p.slot) >= 0; })[0], m = VS && D.matches.filter(function(x){ return x.no === VS; })[0];
    var row = function(k, v){ return v ? '<dt>'+k+'</dt><dd>'+v+'</dd>' : ''; };
    return '<i class="gv-top" style="display:none"></i>'+ // 메모장과 같이 쓰기 표시 (위 설명)
      '<button type="button" class="modal-x" data-action="close-modal" aria-label="닫기" title="닫기">✕</button>'+
      '<div class="sg-hero" style="background-image:'+splash(c)+'">'+(p.photo ? '<img class="ph" src="'+esc(p.photo)+'" alt="" referrerpolicy="no-referrer" onerror="this.remove()">' : '')+
        (m ? '<button type="button" class="sg-back" data-sg="back">← 두 팀 보기</button>' : '')+
        '<div class="tx"><small class="cn">'+esc(c ? c.n : '')+'</small><h3>'+esc(p.name)+'</h3><div>'+esc(laneName(p.lane))+(p.tier ? ' <b>'+esc(p.tier)+'</b>' : '')+'</div>'+(t ? '<small>'+esc(t.name)+'</small>' : '')+'</div></div>'+
      '<div class="sg-ob">'+(p.id ? '<a class="btn" href="https://www.sooplive.com/station/'+encodeURIComponent(p.id)+'" target="_blank" rel="noopener">방송국 ↗</a>' : '')+
        (p.rec ? '<a class="btn" href="'+esc(p.rec.url)+'" target="_blank" rel="noopener"'+(p.rec.name ? ' title="'+esc(p.rec.name)+'"' : '')+'>전적 ↗</a>' : '')+'</div>'+
      (cs.length ? '<div class="sg-oc">'+cs.map(function(x, i){ return '<button type="button" data-sg="champ" data-i="'+i+'" aria-pressed="'+(x === c)+'">'+champImg(x, 52)+'</button>'; }).join('')+'</div>' : '')+
      '<dl class="sg-od">'+row('롤 아이디', p.rec && esc(p.rec.name))+row('랭겜 판수', esc(p.games))+(cs.length < p.champs.length ? row(cs.length ? '다른 챔피언' : '주 챔피언', p.champs.filter(function(x){ return !x.i; }).map(function(x){ return esc(x.n); }).join(', ')) : '')+
        row('대회 이력', p.career.map(esc).join('<br>'))+row('자유 어필', esc(p.appeal).replace(/\n/g, '<br>'))+'</dl>'+
      '<button type="button" class="btn sg-memo" data-action="memo-panel" title="메모장을 옆에 띄워 이 창과 같이 쓰기">📝 메모장 같이 보기</button>';
  }
  // 창 하나로 두 화면을 쓴다: ONE(선수 자리 번호)이 있으면 선수 상세, 없으면 VS 번 경기의 두 팀
  function paint(){
    var box = document.querySelector('#modal-slot .sg-vs'); if(!box) return null;
    var p = ONE && player(ONE), m = D.matches.filter(function(x){ return x.no === VS; })[0];
    if(!p && !m) return box;
    if(!p) ONE = 0;
    box.innerHTML = p ? oneHTML(p) : vsHTML(m);
    box.parentNode.classList.toggle('sg-one', !!p);
    return box;
  }
  function openVs(no){
    if(!D || !modal) return;
    VS = no; ONE = 0; modal('<div class="sg-vs"><i class="gv-top"></i></div>'); paint();
  }
  function openOne(slot, inVs){
    if(!D || !modal || !player(slot)) return;
    var win = document.querySelector('#modal-slot .modal');
    if(inVs) VSTOP = win.scrollTop; else { VS = 0; modal('<div class="sg-vs"><i class="gv-top"></i></div>'); win = document.querySelector('#modal-slot .modal'); }
    ONE = slot; CH = 0;
    var box = paint(); win.scrollTop = 0;
    if(inVs) box.querySelector('.sg-back').focus({ preventScroll: true });
  }
  function back(){
    var slot = ONE; ONE = 0;
    var box = paint(), b = box && box.querySelector('[data-slot="'+slot+'"] .sg-nb');
    document.querySelector('#modal-slot .modal').scrollTop = VSTOP;
    if(b) b.focus({ preventScroll: true });
  }
  function pickChamp(i){ // 챔피언을 누르면 뒤 그림을 그 챔피언으로
    var box = document.querySelector('#modal-slot .sg-vs'), p = player(ONE), c = p && champsOf(p)[i]; if(!c) return;
    CH = i;
    box.querySelector('.sg-hero').style.backgroundImage = splash(c); box.querySelector('.cn').textContent = c.n;
    box.querySelectorAll('.sg-oc button').forEach(function(b, n){ b.setAttribute('aria-pressed', String(n === i)); });
  }

  // ---- 팀 ----
  function playerHTML(p){
    var names = p.champs.map(function(c){ return c.n; }).join(', ');
    return '<div class="sg-p" data-sg="p" data-slot="'+p.slot+'"><span class="ln">'+esc(laneName(p.lane))+'</span><div><div class="nm">'+nameBtn(p)+(p.tier ? '<span class="tr">'+esc(p.tier)+'</span>' : '')+'</div>'+
      (names ? '<div class="ch" title="'+esc(names)+'">'+esc(names)+'</div>' : '')+'</div></div>';
  }
  function byLane(a, b){ var f = function(p){ return LANES.map(function(l){ return l[0]; }).indexOf(p.lane); }; return f(a) - f(b) || a.slot - b.slot; }
  function teamsHTML(){
    if(!D.teams.length) return '<div class="empty">팀이 아직 나오지 않았어요.</div>';
    var used = {};
    var h = D.teams.slice().sort(function(a, b){ return (b.mine ? 1 : 0) - (a.mine ? 1 : 0) || a.seat - b.seat; }).map(function(t){
      var ps = D.players.filter(function(p){ return t.slots.indexOf(p.slot) >= 0; }).sort(byLane);
      ps.forEach(function(p){ used[p.slot] = 1; });
      return '<div class="sg-tm'+(t.mine ? ' mine' : '')+'"><div class="hd"><b>'+esc(t.name)+'</b><span>'+(t.mgr ? '감독 '+person(t.mgr, t.mgrId) : '')+(t.coaches.length ? ' · 코치 '+esc(t.coaches.join(', ')) : '')+'</span></div>'+
        (ps.length ? ps.map(playerHTML).join('') : '<div class="empty">선수가 아직 정해지지 않았어요.</div>')+'</div>';
    }).join('');
    var rest = D.players.filter(function(p){ return !used[p.slot]; }).sort(byLane);
    return '<div class="sg-tms">'+h+'</div>'+(rest.length ? '<div class="sg-tm" style="margin-top:10px;"><div class="hd"><b>아직 팀이 없는 선수</b></div>'+rest.map(playerHTML).join('')+'</div>' : '');
  }

  // ---- 일정: 행사 + 경기 날짜 ----
  function daysHTML(){
    var by = {}, rows = D.events.map(function(e){ return { date: e.date, time: e.time, name: e.name, note: e.note }; });
    D.matches.forEach(function(m){ if(m.date) (by[m.date] = by[m.date] || []).push(m); });
    Object.keys(by).sort().forEach(function(k, i){
      var ms = by[k];
      rows.push({ date: k, time: ms.map(function(m){ return m.time; }).filter(Boolean).sort()[0] || '', name: '대회 '+(i+1)+'일차', note: ms.map(function(m){ return m.no+'경기 '+m.round+(m.time ? ' '+m.time : ''); }).join(' · '),
        end: ms.every(function(m){ return m.winner !== null; }) });
    });
    if(!rows.length) return '<div class="empty">일정이 아직 나오지 않았어요.</div>';
    var key = function(r){ return (r.date || '9999')+' '+(r.time || '99:99'); }, now = today();
    return rows.sort(function(a, b){ return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0; }).map(function(r){
      return '<div class="sg-d'+(r.date === now ? ' now' : r.date && r.date < now ? ' past' : '')+'"><span class="dt">'+md(r.date)+(r.time ? '<br>'+r.time : '')+'</span><div><b>'+esc(r.name)+'</b>'+
        (r.date === now ? '<span class="tg">오늘</span>' : '')+(r.end ? '<span class="tg off">끝남</span>' : '')+(r.note ? '<div class="nt">'+esc(r.note)+'</div>' : '')+'</div></div>';
    }).join('');
  }

  // ---- 그리기 ----
  function draw(){
    var h = '<h2 class="sg-h"><button type="button" class="di-fold" data-sg="fold">'+(OPEN?'▾':'▸')+' 🏆 쇠구컵</button>'+
      '<button type="button" class="help-btn'+(HELP?' on':'')+'" data-sg="help" aria-label="설명 보기" title="설명 보기">?</button>'+
      '<span class="sg-hr">'+(OPEN ? (D ? '<small>'+hm(D.at)+'에 받음</small>' : '')+'<button type="button" class="btn" data-sg="reload" title="쇠구컵 홈페이지에서 바로 다시 받기"'+(PRESS === 'wait' ? ' disabled' : '')+'>'+(PRESS === 'wait' ? '받는 중…' : PRESS === 'done' ? '✓ 받았어요' : '⟳ 새로고침')+'</button><a class="btn" href="'+SITE+'" target="_blank" rel="noopener">홈페이지 ↗</a>' : '<button type="button" class="btn" data-sg="fold">보기</button>')+'</span></h2>'+
      (HELP ? '<p class="help-text">쇠구컵 홈페이지(segucup.com)의 대진 · 팀 · 일정을 1분마다 저절로 받아 와요. <b>⟳ 새로고침</b>을 누르면 바로 다시 받아요. 이상호 팀은 색이 달라요. 대진에서 팀을 누르면 그 경기 두 팀의 멤버가 나란히 떠요 (<b>📝 메모장 같이 보기</b>를 누르면 메모장이 옆에 떠서 같이 쓸 수 있어요). 선수를 누르면 사진 · 챔피언 · 방송국 · 전적 · 대회 이력 · 자유 어필이 나와요. 선수 정보는 선수가 신청할 때 적은 내용이에요.</p>' : '');
    if(OPEN){
      h += '<div class="tier-tabs" role="tablist">'+TABS.map(function(t){ return '<button type="button" role="tab" data-sg="tab" data-v="'+t[0]+'" aria-selected="'+(TAB===t[0])+'"'+(TAB===t[0]?' class="on"':'')+'>'+t[1]+'</button>'; }).join('')+'</div>';
      h += !D ? '<div class="empty">'+(ERR ? '쇠구컵 정보를 받지 못했어요 ('+esc(ERR)+')' : '받는 중…')+'</div>' :
        (D.stale || ERR ? '<p class="sg-old">지금은 새로 받지 못해서 '+hm(D.at)+'에 받은 내용을 보여 줘요.</p>' : '')+mineHTML()+(TAB === 'team' ? teamsHTML() : TAB === 'day' ? daysHTML() : bracketHTML());
    }
    root.innerHTML = h;
  }
  function hm(t){ var d = new Date(t); return two(d.getHours())+':'+two(d.getMinutes()); }
  async function load(force){
    if(BUSY) return;
    BUSY = true; LAST = Date.now();
    try {
      var d = await api('GET', '/api/segu?v='+(D ? D.v : '')+(force ? '&force=1' : '')), was = (D ? D.v+D.stale : '')+ERR;
      ERR = '';
      if(d.same){ D.at = d.at; var w = root.querySelector('.sg-hr small'); if(w) w.textContent = hm(D.at)+'에 받음'; D.stale = d.stale; } else { D = d; paint(); }
      if(was !== D.v+D.stale) draw();
    } catch(e){ var old = ERR; ERR = (e && e.message) || '실패'; if(old !== ERR) draw(); }
    BUSY = false;
  }
  async function reload(){
    if(PRESS === 'wait') return;
    PRESS = 'wait'; draw();
    while(BUSY) await new Promise(function(r){ setTimeout(r, 100); }); // 저절로 받던 중이면 끝난 뒤에
    await load(true);
    PRESS = ERR || (D && D.stale) ? '' : 'done'; draw();
    if(PRESS) setTimeout(function(){ if(PRESS === 'done'){ PRESS = ''; draw(); } }, 1500);
  }
  function tick(){ if(OPEN && root.isConnected && !document.hidden && Date.now() - LAST >= EVERY) load(); }

  root.addEventListener('click', function(e){
    var b = e.target.closest('[data-sg]'); if(!b) return;
    var k = b.getAttribute('data-sg');
    if(k === 'reload'){ reload(); return; }
    if(k === 'p'){ openOne(+b.getAttribute('data-slot')); return; }
    if(k === 'vs'){ openVs(+b.getAttribute('data-no')); return; }
    if(k === 'fold'){ OPEN = !OPEN; put('segu-open', OPEN ? '1' : '0'); }
    else if(k === 'help') HELP = !HELP;
    else if(k === 'tab'){ TAB = b.getAttribute('data-v'); put('segu-tab', TAB); }
    draw(); tick();
  });

  // 창 안의 단추 (창은 이 칸 밖 #modal-slot 에 있다). 칸 안의 링크는 링크대로
  document.addEventListener('click', function(e){
    var b = e.target.closest && e.target.closest('#modal-slot .sg-vs [data-sg]'); if(!b || e.target.closest('a')) return;
    var k = b.getAttribute('data-sg');
    if(k === 'p') openOne(+b.getAttribute('data-slot'), true);
    else if(k === 'back') back();
    else if(k === 'champ') pickChamp(+b.getAttribute('data-i'));
  });

  window.SEGU = {
    init: function(o){ api = o.api; modal = o.modal; draw(); setInterval(tick, 5000); document.addEventListener('visibilitychange', tick); tick(); },
    place: function(slot){ if(slot){ slot.replaceWith(root); if(api) tick(); } }
  };
})();
