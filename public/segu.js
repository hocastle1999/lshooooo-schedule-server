// segu.js — 🏆 쇠구컵 칸 (작업실 달력 아래). 서버 쪽은 /segu.js
// 방송 일지(diary.js)처럼 한 번 만든 요소를 들고 있다가, 작업실이 화면을 다시 그릴 때마다 그 자리에 도로 끼운다.
(function(){
  'use strict';
  var EVERY = 60 * 1000, SITE = 'https://segucup.com/schedule/';
  var api = null, D = null, ERR = '', HELP = false, LAST = 0, BUSY = false;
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
    return '<div class="sg-m" style="grid-area:'+area+'"><div class="sg-mt"><b>'+m.no+'경기 '+esc(m.round)+'</b><span>'+md(m.date)+(m.time ? ' '+m.time : '')+' · '+boText(m)+'</span></div>'+
      m.sides.map(function(s){
        var t = s.seat && team(s.seat), end = m.winner !== null, win = end && s.seat === m.winner;
        return '<div class="sg-t'+(t ? '' : ' tbd')+(t && t.mine ? ' mine' : '')+(win ? ' win' : end ? ' lose' : '')+'"><span class="nm">'+esc(sideName(s))+'</span>'+
          '<span class="sc">'+(s.score !== null ? s.score : win ? '승' : end ? '패' : '-')+'</span></div>';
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

  // ---- 팀 ----
  function playerHTML(p){
    var lane = LANES.filter(function(l){ return l[0] === p.lane; })[0];
    return '<div class="sg-p"><span class="ln">'+esc(lane ? lane[1] : p.lane)+'</span><div><div class="nm">'+person(p.name, p.id)+(p.tier ? '<span class="tr">'+esc(p.tier)+'</span>' : '')+'</div>'+
      (p.champs ? '<div class="ch" title="'+esc(p.champs)+'">'+esc(p.champs)+'</div>' : '')+'</div></div>';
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
      '<span class="sg-hr">'+(OPEN ? '<a class="btn" href="'+SITE+'" target="_blank" rel="noopener">홈페이지 ↗</a>' : '<button type="button" class="btn" data-sg="fold">보기</button>')+'</span></h2>'+
      (HELP ? '<p class="help-text">쇠구컵 홈페이지(segucup.com)의 대진 · 팀 · 일정을 1분마다 저절로 받아 와요. 이상호 팀은 색이 달라요. 선수 이름을 누르면 SOOP 방송국이 열려요. 티어와 주 챔피언은 선수가 신청할 때 적은 내용이에요.</p>' : '');
    if(OPEN){
      h += '<div class="tier-tabs" role="tablist">'+TABS.map(function(t){ return '<button type="button" role="tab" data-sg="tab" data-v="'+t[0]+'" aria-selected="'+(TAB===t[0])+'"'+(TAB===t[0]?' class="on"':'')+'>'+t[1]+'</button>'; }).join('')+'</div>';
      h += !D ? '<div class="empty">'+(ERR ? '쇠구컵 정보를 받지 못했어요 ('+esc(ERR)+')' : '받는 중…')+'</div>' :
        (D.stale || ERR ? '<p class="sg-old">지금은 새로 받지 못해서 '+hm(D.at)+'에 받은 내용을 보여 줘요.</p>' : '')+mineHTML()+(TAB === 'team' ? teamsHTML() : TAB === 'day' ? daysHTML() : bracketHTML());
    }
    root.innerHTML = h;
  }
  function hm(t){ var d = new Date(t); return two(d.getHours())+':'+two(d.getMinutes()); }
  async function load(){
    if(BUSY) return;
    BUSY = true; LAST = Date.now();
    try {
      var d = await api('GET', '/api/segu'+(D ? '?v='+D.v : '')), was = (D ? D.v+D.stale : '')+ERR;
      ERR = '';
      if(d.same){ D.at = d.at; D.stale = d.stale; } else D = d;
      if(was !== D.v+D.stale) draw();
    } catch(e){ var old = ERR; ERR = (e && e.message) || '실패'; if(old !== ERR) draw(); }
    BUSY = false;
  }
  function tick(){ if(OPEN && root.isConnected && !document.hidden && Date.now() - LAST >= EVERY) load(); }

  root.addEventListener('click', function(e){
    var b = e.target.closest('[data-sg]'); if(!b) return;
    var k = b.getAttribute('data-sg');
    if(k === 'fold'){ OPEN = !OPEN; put('segu-open', OPEN ? '1' : '0'); }
    else if(k === 'help') HELP = !HELP;
    else if(k === 'tab'){ TAB = b.getAttribute('data-v'); put('segu-tab', TAB); }
    draw(); tick();
  });

  window.SEGU = {
    init: function(o){ api = o.api; draw(); setInterval(tick, 5000); document.addEventListener('visibilitychange', tick); tick(); },
    place: function(slot){ if(slot){ slot.replaceWith(root); if(api) tick(); } }
  };
})();
