// lol-find.js — 롤 점수판의 이름 넣기 칸 (점수 순위 · 솔랭 내기 탭이 같이 쓴다)
// 이름을 넣으면 딥롤에서 찾고, 못 찾으면 비슷한 이름이나 '스트리머 이름 + 롤 닉네임' 칸을 띄운다.
//   LOL.finder({ form, input, btn, note, post(주소, 내용) → 서버 답, done(서버 답) })
window.LOL = (function(){
  "use strict";
  var TIERS = { IRON:'아이언', BRONZE:'브론즈', SILVER:'실버', GOLD:'골드', PLATINUM:'플래티넘', EMERALD:'에메랄드', DIAMOND:'다이아몬드', MASTER:'마스터', GRANDMASTER:'그랜드마스터', CHALLENGER:'챌린저' };
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
  function toast(msg){
    var old = document.querySelector('.toast'); if (old) old.remove();
    var t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t); setTimeout(function(){ t.remove(); }, 2600);
  }
  // base: '/api/lol-board' 처럼 앞에 붙는 주소
  function caller(base){
    return async function(method, path, body){
      var res = await fetch(base + path, { method: method, headers: body ? {'Content-Type':'application/json'} : {}, body: body ? JSON.stringify(body) : undefined });
      var d = await res.json().catch(function(){ return {}; });
      if (!res.ok) throw new Error(d.error || '오류 ' + res.status);
      return d;
    };
  }
  function tierText(a){ return a.tier ? (TIERS[a.tier] || a.tier) + (a.div ? ' ' + a.div : '') + ' ' + a.lp + '점' : '배치 전'; }
  async function copy(text){
    try { await navigator.clipboard.writeText(text); toast('송출 주소를 복사했어요'); } catch(e) { toast('복사하지 못했어요. 새 창으로 열어서 주소를 복사해 주세요'); }
  }

  function finder(o){
  var note = o.note, CANDS = [];
  function report(d){
    var h = [];
    CANDS = [];
    if (d.added.length) h.push('<div><b>' + esc(d.added.join(', ')) + '</b> 넣었어요.</div>');
    if (d.dup.length) h.push('<div>' + esc(d.dup.join(', ')) + ' 이미 있어요.</div>');
    d.missing.forEach(function(m){
      h.push('<div class="miss"><div><b>' + esc(m.text) + '</b> ' + (m.cands.length ? '똑같은 이름이 없어요. 이 중에 있으면 눌러 주세요.' : '딥롤에 없는 이름이에요.') + '</div>' + (m.cands.length ? '<div class="actions">' + m.cands.map(function(c){
        // 프로는 딥롤에 영어 이름으로 있어서, 방송에는 친 이름(룰러)을 그대로 보여 준다
        CANDS.push({ q: c.q, st: c.st, label: c.st === 'pro' ? m.text : c.name });
        return '<button type="button" class="btn" data-cand="' + (CANDS.length - 1) + '">' + esc(c.name) + (c.st === 'pro' ? ' (프로)' : '') + '</button>';
      }).join('') + '</div>' : '') +
        '<div style="margin-top:8px;">' + (m.cands.length ? '없으면 ' : '') + '롤 닉네임으로 직접 넣어 주세요.</div>' +
        '<form><label>스트리머 이름<input type="text" name="label" maxlength="20" required value="' + esc(m.text) + '"></label>' +
        '<label>롤 닉네임#태그<input type="text" name="riot" maxlength="40" required placeholder="이상호93#KR1" autocomplete="off"></label>' +
        '<button class="btn main">찾아서 넣기</button></form><div class="msg" role="status"></div></div>');
    });
    if (d.failed.length) h.push('<div><b>' + esc(d.failed.join(', ')) + '</b> 딥롤이 대답하지 않아 넣지 못했어요. 잠시 뒤 다시 넣어 주세요.</div>');
    note.innerHTML = h.join('');
  }
  async function add(body){
    var was = o.btn.textContent;
    o.btn.disabled = true; o.btn.textContent = '찾는 중…';
    try {
      var d = await o.post('/names', body);
      o.input.value = d.failed.join(', ');
      report(d); o.done(d);
    } catch(e) { note.textContent = e.message; }
    o.btn.disabled = false; o.btn.textContent = was;
  }
  o.form.addEventListener('submit', function(e){ e.preventDefault(); add({ text: o.input.value }); });
  o.input.addEventListener('keydown', function(e){ if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); o.form.requestSubmit(); } });
  // 못 찾은 이름 칸: 하나를 넣어도 다른 이름의 칸은 그대로 남는다
  function missDone(box, name){ box.innerHTML = '<div><b>' + esc(name) + '</b> 넣었어요.</div>'; }
  async function addAccount(box, riot){
    var f = box.querySelector('form'), msg = box.querySelector('.msg'), btn = f.querySelector('button'), label = f.label.value.trim();
    btn.disabled = true; btn.textContent = '찾는 중…'; msg.textContent = '';
    try {
      var d = await o.post('/account', { label: label, riot: riot });
      if (d.accounts) {
        msg.innerHTML = '같은 닉네임이 여러 개예요. 맞는 계정을 눌러 주세요.<div class="actions">' + d.accounts.map(function(a){
          return '<button type="button" class="btn" data-acc="' + esc(a.riot) + '">' + esc(a.riot) + ' · ' + esc(tierText(a)) + (a.who ? ' · ' + esc(a.who) : '') + '</button>';
        }).join('') + '</div>';
      } else { missDone(box, label); o.done(d); return; }
    } catch(e) { msg.textContent = e.message; }
    btn.disabled = false; btn.textContent = '찾아서 넣기';
  }
  note.addEventListener('submit', function(e){ e.preventDefault(); var box = e.target.closest('.miss'); if (box) addAccount(box, e.target.riot.value); });
  note.addEventListener('click', async function(e){
    var a = e.target.closest('[data-acc]'), b = e.target.closest('[data-cand]');
    if (a) { addAccount(a.closest('.miss'), a.dataset.acc); return; }
    if (!b) return;
    var box = b.closest('.miss'), c = CANDS[b.dataset.cand];
    b.disabled = true;
    try {
      var d = await o.post('/names', c);
      if (d.added.length) missDone(box, d.added[0]);
      else box.querySelector('.msg').textContent = d.dup.length ? '이미 명단에 있어요.' : '딥롤이 대답하지 않아 넣지 못했어요. 잠시 뒤 다시 눌러 주세요.';
      o.done(d);
    } catch(err) { box.querySelector('.msg').textContent = err.message; }
    b.disabled = false;
  });
  }
  return { TIERS: TIERS, esc: esc, toast: toast, caller: caller, tierText: tierText, copy: copy, finder: finder };
})();
