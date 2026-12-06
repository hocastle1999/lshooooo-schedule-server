// unicode.js — 🔤 유니코드 텍스트 변환기 (메모장 제목 옆 버튼)
//
// 글자를 Unicode에 원래 있는 꾸민 문자(굵은체·필기체·원 문자·전각 등)로 바꿔서 스타일별로 보여주고 복사한다.
// 전부 브라우저 안에서 처리하고, 서버나 다른 사이트로 아무것도 보내지 않는다.
// 영어 알파벳·숫자만 바뀌는 스타일이 대부분이고, 줄긋기·밑줄처럼 글자 위에 덧씌우는 스타일은 한글에도 된다.
(function(){
  var UP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', LO = 'abcdefghijklmnopqrstuvwxyz', DG = '0123456789';
  var cp = function(n){ return String.fromCodePoint(n); };

  // 수학용 영숫자 블록: 대문자 시작 코드(소문자는 +26), 숫자 시작 코드, 빈 자리를 채우는 예외 글자
  function mathMap(upStart, digitStart, except){
    var m = {};
    for(var i=0;i<26;i++){ m[UP[i]] = cp(upStart+i); m[LO[i]] = cp(upStart+26+i); }
    if(digitStart) for(var d=0;d<10;d++) m[DG[d]] = cp(digitStart+d);
    for(var k in (except||{})) m[k] = except[k];
    return m;
  }
  // 문자열 표 두 개로 만든 1:1 표 (Array.from 으로 서로게이트 쌍도 한 글자로)
  function tableMap(from, to){
    var a = Array.from(from), b = Array.from(to), m = {};
    a.forEach(function(ch, i){ if(b[i] && b[i] !== ' ') m[ch] = b[i]; });
    return m;
  }
  function rangeMap(chars, start){ var m = {}; Array.from(chars).forEach(function(ch, i){ m[ch] = cp(start+i); }); return m; }
  function merge(){ var m = {}; for(var i=0;i<arguments.length;i++) for(var k in arguments[i]) m[k] = arguments[i][k]; return m; }
  function upperToo(m){ var r = merge(m); for(var i=0;i<26;i++) if(!r[LO[i]] && r[UP[i]]) r[LO[i]] = r[UP[i]]; return r; }

  var mapText = function(m){ return function(s){ return Array.from(s).map(function(ch){ return m[ch] || ch; }).join(''); }; };
  // 글자마다 덧씌우는 결합 문자 (한글도 된다). 공백·줄바꿈에는 붙이지 않는다.
  var overlay = function(mark){ return function(s){ return Array.from(s).map(function(ch){ return /\s/.test(ch) ? ch : ch + mark; }).join(''); }; };

  var fullwidth = {}; for(var c=0x21;c<=0x7e;c++) fullwidth[String.fromCharCode(c)] = cp(0xff01 + c - 0x21); fullwidth[' '] = '　';

  var circled = merge(rangeMap(UP, 0x24b6), rangeMap(LO, 0x24d0), rangeMap('123456789', 0x2460), { '0': '⓪' });
  var negCircled = upperToo(merge(rangeMap(UP, 0x1f150), rangeMap('123456789', 0x2776), { '0': '⓿' }));
  var squared = upperToo(rangeMap(UP, 0x1f130));
  var negSquared = upperToo(rangeMap(UP, 0x1f170));
  var paren = merge(rangeMap(LO, 0x249c), rangeMap(UP, 0x1f110), rangeMap('123456789', 0x2474));
  var smallCaps = upperToo(tableMap(UP, 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'));
  smallCaps = merge(smallCaps, tableMap(LO, 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'));
  var superscript = merge(tableMap(LO, 'ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖqʳˢᵗᵘᵛʷˣʸᶻ'), tableMap(UP, 'ᴬᴮᶜᴰᴱᶠᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾQᴿˢᵀᵁⱽᵂˣʸᶻ'), tableMap(DG, '⁰¹²³⁴⁵⁶⁷⁸⁹'), tableMap('+-=()', '⁺⁻⁼⁽⁾'));
  var subscript = merge(tableMap('aehijklmnoprstuvx', 'ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ'), tableMap(DG, '₀₁₂₃₄₅₆₇₈₉'), tableMap('+-=()', '₊₋₌₍₎'));
  var flipped = merge(
    tableMap(LO, 'ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz'),
    tableMap(UP, '∀ᗺƆᗡƎℲ⅁HIſʞ˥WNOԀΌᴚS⊥∩ΛMX⅄Z'),
    tableMap(DG, '0ƖᄅƐㄣϛ9ㄥ86'),
    tableMap('.,?!()[]{}<>_&\'"', '˙\'¿¡)(][}{><‾⅋,„'));
  var mirrorFlip = function(s){ return Array.from(mapText(flipped)(s)).reverse().join(''); };
  var spaced = function(s){ return Array.from(s).join(' '); };

  var STYLES = [
    ['굵게', mapText(mathMap(0x1d400, 0x1d7ce))],
    ['기울임', mapText(mathMap(0x1d434, 0, { h: 'ℎ' }))],
    ['굵은 기울임', mapText(mathMap(0x1d468))],
    ['필기체', mapText(mathMap(0x1d49c, 0, { B:'ℬ', E:'ℰ', F:'ℱ', H:'ℋ', I:'ℐ', L:'ℒ', M:'ℳ', R:'ℛ', e:'ℯ', g:'ℊ', o:'ℴ' }))],
    ['굵은 필기체', mapText(mathMap(0x1d4d0))],
    ['고딕(프락투어)', mapText(mathMap(0x1d504, 0, { C:'ℭ', H:'ℌ', I:'ℑ', R:'ℜ', Z:'ℨ' }))],
    ['굵은 고딕', mapText(mathMap(0x1d56c))],
    ['이중선', mapText(mathMap(0x1d538, 0x1d7d8, { C:'ℂ', H:'ℍ', N:'ℕ', P:'ℙ', Q:'ℚ', R:'ℝ', Z:'ℤ' }))],
    ['산세리프', mapText(mathMap(0x1d5a0, 0x1d7e2))],
    ['산세리프 굵게', mapText(mathMap(0x1d5d4, 0x1d7ec))],
    ['산세리프 기울임', mapText(mathMap(0x1d608))],
    ['산세리프 굵은 기울임', mapText(mathMap(0x1d63c))],
    ['고정폭', mapText(mathMap(0x1d670, 0x1d7f6))],
    ['전각', mapText(fullwidth)],
    ['원 문자', mapText(circled)],
    ['검은 원 문자', mapText(negCircled)],
    ['네모 문자', mapText(squared)],
    ['검은 네모 문자', mapText(negSquared)],
    ['괄호 문자', mapText(paren)],
    ['스몰 캡스', mapText(smallCaps)],
    ['위 첨자', mapText(superscript)],
    ['아래 첨자', mapText(subscript)],
    ['뒤집기', mirrorFlip],
    ['줄긋기 (한글 가능)', overlay('̶')],
    ['밑줄 (한글 가능)', overlay('̲')],
    ['이중 밑줄 (한글 가능)', overlay('̳')],
    ['윗줄 (한글 가능)', overlay('̅')],
    ['빗금 (한글 가능)', overlay('̸')],
    ['물결 (한글 가능)', overlay('̴')],
    ['띄어 쓰기 (한글 가능)', spaced],
  ];

  var lastText = '';

  // ⭐ 즐겨찾기: 스타일 이름을 이 브라우저에 기억하고, 즐겨찾기한 스타일을 맨 위에 보여준다
  var favs = [];
  try { favs = JSON.parse(localStorage.getItem('ucFavs') || '[]') || []; } catch(e) { favs = []; }
  function saveFavs(){ try { localStorage.setItem('ucFavs', JSON.stringify(favs)); } catch(e) {} }
  function isFav(i){ return favs.indexOf(STYLES[i][0]) >= 0; }
  function rowsHTML(){
    var order = STYLES.map(function(_, i){ return i; });
    // 즐겨찾기는 누른 순서대로 위에, 나머지는 원래 순서대로
    var top = favs.map(function(name){ return STYLES.findIndex(function(st){ return st[0] === name; }); }).filter(function(i){ return i >= 0; });
    order = top.concat(order.filter(function(i){ return top.indexOf(i) < 0; }));
    return (top.length ? '' : '<div style="font-size:11.5px;color:var(--text-dim);padding:0 2px;">☆를 누르면 자주 쓰는 스타일이 맨 위에 고정돼요.</div>') +
      order.map(function(i){
        var on = isFav(i);
        return '<div class="uc-row'+(on?' fav':'')+'"><button type="button" class="uc-star" data-uc-fav="'+i+'" title="'+(on?'즐겨찾기 빼기':'즐겨찾기')+'">'+(on?'★':'☆')+'</button>'+
          '<div class="uc-name">'+STYLES[i][0]+'</div><div class="uc-out" id="uc-out-'+i+'"></div>'+
          '<button type="button" class="btn" data-uc-copy="'+i+'" style="padding:4px 10px;font-size:12px;">복사</button></div>';
      }).join('');
  }

  // 🔤 글자 변환은 화면 위에 떠 있는 작은 창: 뒤를 가리지 않아서 메모장과 같이 쓸 수 있고, 제목 줄을 끌어서 옮긴다 (자리는 이 브라우저에 기억)
  var POS_KEY = 'ucPos';
  // 자리·크기 {x, y, w, h}: 창 전체가 화면 안에, 너무 작아지지 않게
  var UC_MIN_W = 320, UC_MIN_H = 260;
  function ucClamp(g){
    var vw = window.innerWidth, vh = window.innerHeight;
    var w = Math.max(Math.min(g.w, vw - 16), Math.min(UC_MIN_W, vw - 16));
    var h = Math.max(Math.min(g.h, vh - 16), Math.min(UC_MIN_H, vh - 16));
    var x = Math.min(Math.max(g.x, 8), vw - w - 8), y = Math.min(Math.max(g.y, 8), vh - h - 8);
    return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  }
  function ucApply(box, g){ box.style.left = g.x+'px'; box.style.top = g.y+'px'; box.style.width = g.w+'px'; box.style.height = g.h+'px'; }
  function ucGeo(box){ var r = box.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }
  window.openUnicodeModal = function(){
    var box = document.getElementById('uc-float');
    if(box){ var t0 = document.getElementById('uc-input'); if(t0){ t0.focus(); t0.select(); } return; } // 이미 열려 있으면 입력칸으로
    box = document.createElement('div');
    box.id = 'uc-float'; box.className = 'uc-float';
    box.innerHTML =
      '<div class="uc-head" title="끌어서 옮기기">'+
        '<b>🔤 유니코드 텍스트 변환기</b>'+
        // 예전 바로가기 줄의 '유니코드 변환' 사이트 링크를 제목 옆으로 옮김
        '<a class="btn" href="https://anytexteditor.com/ko/unicode-text-converter" target="_blank" rel="noopener" title="새 창에서 유니코드 변환 사이트 열기">🔗 유니코드 변환</a>'+
        '<button type="button" class="uc-x" data-uc-close="1" aria-label="닫기" title="닫기">✕</button>'+
      '</div>'+
      '<div class="uc-body">'+
        '<p class="uc-help">글을 입력하면 스타일별로 바뀐 글자가 나와요. 복사해서 채팅·닉네임·공지에 붙여 넣으면 돼요. 대부분은 영어·숫자만 바뀌고, \'한글 가능\' 스타일은 한글에도 돼요. 일부 기기나 채팅창에서는 빈 네모로 보일 수 있어요. 창을 띄운 채로 메모장도 쓸 수 있고, 제목 줄을 끌면 옮겨지고 오른쪽 아래 모서리를 끌면 크기가 바뀌어요.</p>'+
        '<textarea id="uc-input" class="rules-edit" style="min-height:60px;" placeholder="예: Lee Sang Ho 2026"></textarea>'+
        '<div class="uc-list" id="uc-list">'+rowsHTML()+'</div>'+
      '</div>'+
      '<div class="uc-grip" data-uc-size="1" title="끌어서 크기 조절"></div>';
    document.body.appendChild(box);
    var g = null;
    try { g = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); } catch(e) {}
    var dw = Math.min(600, window.innerWidth - 16), dh = Math.min(640, window.innerHeight - 24);
    if(!g) g = { x: (window.innerWidth - dw) / 2, y: (window.innerHeight - dh) / 2 };
    if(!g.w || !g.h){ g.w = dw; g.h = dh; } // 예전에 자리만 기억한 경우
    ucApply(box, ucClamp(g));
    var ta = document.getElementById('uc-input');
    ta.value = lastText || 'Lee Sang Ho 2026';
    paint();
    ta.focus(); ta.select();
  };
  function closeFloat(){ var box = document.getElementById('uc-float'); if(box) box.remove(); }

  // 제목 줄을 끌면 옮기기, 오른쪽 아래 모서리를 끌면 크기 (마우스·터치)
  var drag = null;
  document.addEventListener('pointerdown', function(ev){
    if(ev.button !== 0) return;
    var grip = ev.target.closest && ev.target.closest('#uc-float [data-uc-size]');
    var head = ev.target.closest && ev.target.closest('#uc-float .uc-head');
    if(!grip && (!head || ev.target.closest('a,button'))) return;
    var box = document.getElementById('uc-float');
    drag = { mode: grip ? 'size' : 'move', sx: ev.clientX, sy: ev.clientY, g: ucGeo(box), id: ev.pointerId };
    (grip || head).setPointerCapture(ev.pointerId);
    box.classList.add('dragging');
    ev.preventDefault();
  });
  document.addEventListener('pointermove', function(ev){
    if(!drag || ev.pointerId !== drag.id) return;
    var box = document.getElementById('uc-float'); if(!box){ drag = null; return; }
    var dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy, g = drag.g;
    ucApply(box, ucClamp(drag.mode === 'move' ? { x: g.x + dx, y: g.y + dy, w: g.w, h: g.h } : { x: g.x, y: g.y, w: g.w + dx, h: g.h + dy }));
  });
  function endDrag(ev){
    if(!drag || ev.pointerId !== drag.id) return;
    drag = null;
    var box = document.getElementById('uc-float'); if(!box) return;
    box.classList.remove('dragging');
    try { localStorage.setItem(POS_KEY, JSON.stringify(ucGeo(box))); } catch(e) {}
  }
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);
  // 브라우저 창 크기가 바뀌어 화면 밖으로 나가면 안으로 데려오기
  window.addEventListener('resize', function(){
    var box = document.getElementById('uc-float'); if(box) ucApply(box, ucClamp(ucGeo(box)));
  });
  document.addEventListener('keydown', function(ev){
    if(ev.key === 'Escape' && document.getElementById('uc-float') && ev.target && ev.target.closest && ev.target.closest('#uc-float')) closeFloat();
  });

  function paint(){
    var ta = document.getElementById('uc-input'); if(!ta) return;
    lastText = ta.value;
    STYLES.forEach(function(st, i){
      var el = document.getElementById('uc-out-'+i);
      if(el) el.textContent = ta.value ? st[1](ta.value) : '';
    });
  }

  // 클립보드 API가 막혀 있으면(권한·포커스 문제) 옛날 방식으로 한 번 더 시도한다
  function copyText(text){
    if(navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).catch(function(){ return legacyCopy(text); });
    return legacyCopy(text);
  }
  function legacyCopy(text){
    return new Promise(function(res, rej){
      var t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { document.execCommand('copy') ? res() : rej(new Error('복사 실패')); } catch(e){ rej(e); }
      document.body.removeChild(t);
    });
  }

  document.addEventListener('input', function(ev){ if(ev.target && ev.target.id === 'uc-input') paint(); });
  document.addEventListener('click', function(ev){
    if(ev.target.closest && ev.target.closest('[data-uc-close]')){ closeFloat(); return; }
    var star = ev.target.closest && ev.target.closest('[data-uc-fav]');
    if(star){
      var name = STYLES[Number(star.getAttribute('data-uc-fav'))][0];
      var k = favs.indexOf(name);
      if(k >= 0) favs.splice(k, 1); else favs.push(name);
      saveFavs();
      var list = document.getElementById('uc-list');
      if(list){ var y = list.scrollTop; list.innerHTML = rowsHTML(); paint(); list.scrollTop = k >= 0 ? y : 0; }
      return;
    }
    var b = ev.target.closest && ev.target.closest('[data-uc-copy]'); if(!b) return;
    var i = Number(b.getAttribute('data-uc-copy'));
    var out = document.getElementById('uc-out-'+i);
    if(!out || !out.textContent) return;
    copyText(out.textContent).then(function(){
      b.textContent = '복사됨'; setTimeout(function(){ b.textContent = '복사'; }, 1200);
    }).catch(function(){ b.textContent = '실패'; setTimeout(function(){ b.textContent = '복사'; }, 1200); });
  });

  // 화면 모양
  var css = document.createElement('style');
  css.textContent =
    // 떠 있는 창: 메모장(15) 위, 다른 팝업(20) 아래
    '.uc-float{position:fixed;z-index:18;display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--border);border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.35);overflow:hidden;}'+
    '.uc-float.dragging{opacity:.92;user-select:none;}'+
    '.uc-float{position:fixed;}'+
    '.uc-head{display:flex;align-items:center;gap:8px;padding:12px 12px 10px 16px;cursor:move;touch-action:none;border-bottom:1px solid var(--border);background:var(--surface-2);}'+
    '.uc-head b{font-size:15px;font-weight:800;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}'+
    '.uc-head .btn{padding:3px 10px;font-size:12px;font-weight:700;text-decoration:none;flex:none;}'+
    '.uc-x{font:inherit;font-size:16px;line-height:1;background:none;border:none;color:var(--text-dim);cursor:pointer;padding:4px 6px;border-radius:8px;flex:none;}'+
    '.uc-x:hover{color:var(--text);background:var(--surface);}'+
    '.uc-body{display:flex;flex-direction:column;gap:10px;padding:12px 16px 16px;min-height:0;flex:1;}'+
    '.uc-help{margin:0;font-size:12px;color:var(--text-dim);line-height:1.5;}'+
    '.uc-list{display:flex;flex-direction:column;gap:6px;flex:1;min-height:0;overflow-y:auto;padding-right:2px;}'+
    '.uc-grip{position:absolute;right:0;bottom:0;width:22px;height:22px;z-index:3;cursor:nwse-resize;touch-action:none;'+
      'background:linear-gradient(135deg, transparent 0 45%, var(--accent) 45% 52%, transparent 52% 64%, var(--accent) 64% 71%, transparent 71%);}'+
    '.uc-row{display:grid;grid-template-columns:auto 118px 1fr auto;align-items:center;gap:8px;border:1px solid var(--border);border-radius:10px;padding:7px 9px;background:var(--surface-2);}'+
    '.uc-row.fav{border-color:var(--accent);}'+
    '.uc-star{background:none;border:none;padding:0 2px;font-size:17px;line-height:1;cursor:pointer;color:var(--text-dim);}'+
    '.uc-row.fav .uc-star{color:#f5c518;}'+
    '.uc-name{font-size:11.5px;color:var(--text-dim);}'+
    '.uc-out{font-size:15px;word-break:break-all;line-height:1.4;min-height:1.4em;}'+
    '@media (max-width:520px){.uc-row{grid-template-columns:auto 1fr auto;}.uc-name{grid-column:2/-1;}.uc-out{grid-column:2;}}';
  document.head.appendChild(css);
})();
