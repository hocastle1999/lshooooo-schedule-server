// lol-bet.js — 롤 점수판 설정 화면의 '2 솔랭 내기' 탭 (서버는 저장소 맨 위의 lol-bet.js)
(function(){
  "use strict";
  var $ = function(id){ return document.getElementById(id); };
  var esc = LOL.esc, toast = LOL.toast, tierText = LOL.tierText, api = LOL.caller('/api/lol-bet');
  var D = null, timer = null, optTimer = null, open = {}; // open: '결과 고치기'를 펼쳐 둔 사람
  var STATE = { ready: '준비 중', on: '내기 중', done: '끝남' };

  // ---- 탭 (주소 뒤 #bet 으로 기억) ----
  function tab(name){
    document.querySelectorAll('#tabs [data-tab]').forEach(function(b){ b.setAttribute('aria-selected', String(b.dataset.tab === name)); });
    $('tab-rank').hidden = name !== 'rank'; $('tab-bet').hidden = name !== 'bet';
    if (name === 'bet') { fit(); load(); } else clearTimeout(timer);
  }
  $('tabs').addEventListener('click', function(e){
    var b = e.target.closest('[data-tab]'); if (!b) return;
    history.replaceState(null, '', b.dataset.tab === 'bet' ? '#bet' : location.pathname);
    tab(b.dataset.tab);
  });
  window.addEventListener('hashchange', function(){ tab(location.hash === '#bet' ? 'bet' : 'rank'); });

  // ---- 팀 칸 ----
  document.querySelectorAll('.team').forEach(function(el){
    var t = Number(el.dataset.team);
    el.innerHTML = '<h2><input type="text" maxlength="16" data-tname="' + t + '" aria-label="팀 이름"><span class="tot"></span></h2>' +
      '<form class="addrow"><input type="text" aria-label="스트리머 이름" placeholder="' + (t ? '서도일, 앰비션, 룰러' : '클리드, 이상호, 괴물쥐') + '"><button class="btn main">넣기</button></form>' +
      '<div class="note" role="status"></div><div class="list" style="margin-top:8px;"></div>';
    var form = el.querySelector('form');
    LOL.finder({ form: form, input: form.querySelector('input'), btn: form.querySelector('button'), note: el.querySelector('.note'),
      post: function(p, b){ return api('POST', p, Object.assign({ team: t }, b)); }, done: draw });
  });
  function plus(n){ return (n > 0 ? '+' : '') + n; }
  function rowHTML(m){
    var ready = D.status === 'ready', id = esc(m.id), acc = m.accounts || [];
    return '<div class="p"><div class="who"><input type="text" maxlength="20" data-blabel="' + id + '" value="' + esc(m.label) + '" aria-label="방송에 보일 이름">' +
      (ready && acc.length > 1 ? '<select data-bpick="' + id + '" aria-label="' + esc(m.label) + ' 롤 계정 고르기">' + acc.map(function(a){
        return '<option value="' + esc(a.pid) + '"' + (a.pid === m.pid ? ' selected' : '') + '>' + esc(a.acc + ' · ' + tierText(a)) + '</option>';
      }).join('') + '</select>' : '<small>' + esc(m.acc) + '</small>') +
      (ready ? '' : '<details data-id="' + id + '"' + (open[m.id] ? ' open' : '') + '><summary>결과 고치기</summary><div class="fix">' +
        '<label>승<input type="number" min="0" max="99" data-fix="w" value="' + m.r.w + '"></label><label>패<input type="number" min="0" max="99" data-fix="l" value="' + m.r.l + '"></label>' +
        '<label>점수<input type="number" min="-9999" max="9999" data-fix="lp" value="' + m.r.lp + '"></label><button type="button" class="btn" data-fixsave="' + id + '">고치기</button></div></details>') +
      '</div><div class="sc">' + esc(tierText(m.now)) +
      (ready ? '<button type="button" class="btn" data-bdel="' + id + '">빼기</button>' : '<small>' + m.r.w + '승 ' + m.r.l + '패 · ' + plus(m.r.lp) + '점' + (m.done ? ' · 다 했어요' : '') + '</small>') + '</div></div>';
  }
  function time(t){ var d = new Date(t); return d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2); }
  function url(){ return location.origin + '/lol-overlay.html?t=bet&k=' + encodeURIComponent(D.key); }
  function draw(d){
    var keyWas = D && D.key, a = document.activeElement;
    D = d;
    $('bState').textContent = STATE[d.status];
    document.querySelectorAll('[data-mode]').forEach(function(b){ var on = b.dataset.mode === d.mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('bGoalBox').hidden = d.mode !== 'race'; $('bGamesBox').hidden = d.mode === 'race';
    if (a !== $('bGames')) $('bGames').value = d.games || '';
    if (a !== $('bGoal')) $('bGoal').value = d.goal;
    $('bStart').hidden = d.status !== 'ready'; $('bEnd').hidden = d.status !== 'on'; $('bReset').hidden = d.status === 'ready';
    var race = d.mode === 'race' ? '팀 승수를 더해 ' + d.goal + '승에 먼저 도달한 팀이 이기고, 내기가 저절로 끝나요. ' : '';
    $('bHint').textContent = (d.status === 'done' ? '' : race) + (d.status === 'ready' ? '시작을 누르면 지금 점수를 적어 두고, 그 뒤에 한 솔랭만 세요. 시작한 뒤에는 명단을 바꿀 수 없어요.' :
      d.status === 'on' ? time(d.startedAt) + '에 시작했어요. 1분마다 자동으로 새로 받고, 이 화면을 닫아도 계속돼요.' + (d.lastAt ? ' 마지막 확인 ' + time(d.lastAt) + '.' : '') :
      time(d.startedAt) + ' ~ ' + time(d.endedAt) + ' 내기가 끝났어요. 결과는 새 내기를 준비할 때까지 방송에 남아 있어요.');
    document.querySelectorAll('.team').forEach(function(el){
      var t = Number(el.dataset.team), nm = el.querySelector('[data-tname]'), list = el.querySelector('.list');
      if (a !== nm) nm.value = d.teams[t].name;
      el.querySelector('.tot').textContent = d.status === 'ready' ? '' : (d.mode === 'lp' ? plus(d.teams[t].total) + '점' : d.teams[t].total + (d.mode === 'race' ? ' / ' + d.goal : '') + '승') + (d.teams[t].end === 'win' ? ' 🏆' : '');
      el.querySelector('.addrow').hidden = el.querySelector('.note').hidden = d.status !== 'ready';
      if (list.contains(a) && a.matches('input,select')) return; // 고치는 중이면 그대로 둔다
      var ms = d.members.filter(function(m){ return m.team === t; });
      list.innerHTML = ms.length ? ms.map(rowHTML).join('') : '<div class="empty">아직 아무도 없어요.</div>';
    });
    if (!optTimer) { $('bSize').value = d.opt.size; $('bBg').value = d.opt.bg; }
    paint();
    $('bOpen').href = url();
    var w = $('bFrame').contentWindow;
    if (keyWas !== d.key) $('bFrame').src = url(); else if (w && w.__poll) w.__poll();
  }
  function paint(){
    $('bSizeV').textContent = $('bSize').value + '%'; $('bBgV').textContent = $('bBg').value + '%';
    document.querySelectorAll('[data-bshape]').forEach(function(b){ var on = D && b.dataset.bshape === D.opt.shape; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    document.querySelectorAll('[data-show]').forEach(function(b){ var on = Boolean(D && D.opt[b.dataset.show]); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.querySelector('span').textContent = on ? '켬' : '끔'; });
    fit();
  }
  // 미리보기: 방송에 넣을 크기(나란히 1200 × 400 · 위아래 620 × 700)로 그린 뒤 칸에 맞게 줄인다
  function fit(){
    var v = $('bView'), stack = D && D.opt.shape === 'stack', w = stack ? 620 : 1200, s;
    if (!v.clientWidth) return;
    s = Math.min(1, v.clientWidth / w);
    v.style.setProperty('--w', w + 'px'); v.style.setProperty('--s', s);
    v.style.height = Math.round((stack ? 700 : 400) * s) + 'px';
  }
  window.addEventListener('resize', fit);

  async function load(){
    clearTimeout(timer);
    try { draw(await api('GET', '')); } catch(e) { if (!D) $('bHint').textContent = e.message; }
    clearTimeout(timer);
    timer = setTimeout(function again(){ if ($('tab-bet').hidden) return; if (document.hidden) timer = setTimeout(again, 5000); else load(); }, 20000);
  }
  async function send(method, path, body, ok){
    try { draw(await api(method, path, body)); if (ok) toast(ok); return true; }
    catch(e) { toast(e.message); return false; }
  }
  async function press(btn, label, path, ok){
    var was = btn.textContent;
    btn.disabled = true; btn.textContent = label;
    await send('POST', path, {}, ok);
    btn.disabled = false; btn.textContent = was;
  }

  // ---- 누르기 ----
  // 숫자 칸: 다 쓰고 칸을 벗어나거나 Enter 를 누르면 저장한다 (판수를 비우면 제한 없음)
  function number(id, key, empty){
    var el = $(id);
    el.addEventListener('change', async function(){
      var b = {}; b[key] = el.value === '' ? empty : el.value;
      el.blur();
      if (b[key] === undefined || !(await send('POST', '/opt', b, '저장했어요'))) load();
    });
    el.addEventListener('keydown', function(e){ if (e.key === 'Enter') el.blur(); });
  }
  number('bGames', 'games', 0); number('bGoal', 'goal');
  $('bMode').addEventListener('click', function(e){ var b = e.target.closest('[data-mode]'); if (b) send('POST', '/opt', { mode: b.dataset.mode }); });
  $('bStart').addEventListener('click', function(){ press(this, '점수 받는 중…', '/start', '내기를 시작했어요'); });
  $('bEnd').addEventListener('click', function(){ if (confirm('내기를 끝낼까요? 마지막 점수를 받고 결과를 정해요.')) press(this, '점수 받는 중…', '/end', '내기를 끝냈어요'); });
  $('bReset').addEventListener('click', function(){ if (confirm('지금 결과를 지우고 새 내기를 준비할까요? 명단은 그대로 남아요.')) send('POST', '/reset', {}, '새 내기를 준비해요'); });
  function opt(change, wait){
    clearTimeout(optTimer);
    optTimer = setTimeout(async function(){ optTimer = null; await send('POST', '/opt', Object.assign({ size: $('bSize').value, bg: $('bBg').value }, change)); }, wait);
  }
  ['bSize','bBg'].forEach(function(id){ $(id).addEventListener('input', function(){ paint(); opt({}, 400); }); });
  $('bShapes').addEventListener('click', function(e){ var b = e.target.closest('[data-bshape]'); if (b && D) { D.opt.shape = b.dataset.bshape; paint(); opt({ shape: b.dataset.bshape }, 0); } });
  $('bShow').addEventListener('click', function(e){
    var b = e.target.closest('[data-show]'), c = {};
    if (b && D) { c[b.dataset.show] = !D.opt[b.dataset.show]; send('POST', '/opt', c); }
  });
  $('bCopy').addEventListener('click', function(){ if (D) LOL.copy(url()); });

  $('tab-bet').addEventListener('change', function(e){
    var el = e.target, g = function(n){ return el.getAttribute(n); };
    if (el.hasAttribute('data-tname')) { var ts = [null, null]; ts[g('data-tname')] = el.value; el.blur(); send('POST', '/opt', { teams: ts }, '팀 이름을 바꿨어요'); }
    else if (g('data-blabel')) { el.blur(); send('POST', '/label', { id: g('data-blabel'), label: el.value }, '이름을 바꿨어요').then(function(ok){ if (!ok) load(); }); }
    else if (g('data-bpick')) { el.blur(); el.disabled = true; send('POST', '/pick', { id: g('data-bpick'), pid: el.value }, '계정을 바꿨어요').then(function(ok){ if (!ok) load(); }); }
  });
  $('tab-bet').addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.isComposing && e.target.matches('[data-tname],[data-blabel]')) e.target.blur(); });
  $('tab-bet').addEventListener('toggle', function(e){ if (e.target.matches('details[data-id]')) open[e.target.dataset.id] = e.target.open; }, true);
  $('tab-bet').addEventListener('click', function(e){
    var del = e.target.closest('[data-bdel]'), fix = e.target.closest('[data-fixsave]');
    if (del) { del.disabled = true; send('DELETE', '/names?id=' + encodeURIComponent(del.dataset.bdel)).then(function(ok){ if (!ok) del.disabled = false; }); }
    if (fix) {
      var box = fix.closest('.fix'), v = function(k){ return box.querySelector('[data-fix="' + k + '"]').value; };
      open[fix.dataset.fixsave] = false;
      send('POST', '/fix', { id: fix.dataset.fixsave, w: v('w'), l: v('l'), lp: v('lp') }, '결과를 고쳤어요');
    }
  });

  if (location.hash === '#bet') tab('bet');
})();
