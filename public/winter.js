// ❄️ 작업실 · 시청자 검색 · 후원 룰렛에 내리는 눈. 버튼으로 끄고 켜며, 이 브라우저에만 기억한다.
//   transform 만 움직여서 가볍다. 다른 탭을 보고 있으면 브라우저가 저절로 멈춘다.
(function(){
  if(document.documentElement.getAttribute('data-season') !== 'winter') return;
  var KEY = 'winter-snow', saved = null;
  try { saved = localStorage.getItem(KEY); } catch(e) {}
  // 처음에는 켜 둔다. 컴퓨터에서 '움직임 줄이기'를 켠 사람은 꺼 둔다.
  var calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var on = saved === null ? !calm : saved === '1';
  // 겨울 디자인 자체를 끈 브라우저 (작업실 ⚙ 설정). 화면이 그려지기 전에 표시를 떼서 깜빡이지 않는다
  var THEME = 'winter-theme', theme = true;
  try { theme = localStorage.getItem(THEME) !== '0'; } catch(e) {}
  if(!theme) document.documentElement.removeAttribute('data-season');
  function rnd(a, b){ return a + Math.random() * (b - a); }
  function draw(){
    var box = document.getElementById('snow');
    if(!on || !theme){ if(box) box.remove(); return; }
    if(box) return;
    box = document.createElement('div');
    box.id = 'snow'; box.setAttribute('aria-hidden', 'true');
    var n = window.innerWidth <= 600 ? 22 : 48;
    for(var i = 0; i < n; i++){
      var f = document.createElement('i'), star = i % 7 === 0, t = rnd(12, 26);
      if(star){ f.className = 'star'; f.textContent = '\u2744\uFE0E'; }
      f.style.cssText = '--x:'+rnd(0, 100).toFixed(1)+'%;--s:'+(star ? rnd(11, 18) : rnd(2.5, 6)).toFixed(1)+'px;--o:'+rnd(.35, .9).toFixed(2)+
        ';--w:'+rnd(-60, 60).toFixed(0)+'px;--t:'+t.toFixed(1)+'s;--d:-'+rnd(0, t).toFixed(1)+'s';
      box.appendChild(f);
    }
    document.body.appendChild(box);
  }
  window.WINTER = {
    isOn: function(){ return on; },
    themeOn: function(){ return theme; },
    setTheme: function(v){
      theme = !!v; try { localStorage.setItem(THEME, theme ? '1' : '0'); } catch(e) {}
      if(theme) document.documentElement.setAttribute('data-season', 'winter'); else document.documentElement.removeAttribute('data-season');
      draw();
    },
    toggle: function(){ on = !on; try { localStorage.setItem(KEY, on ? '1' : '0'); } catch(e) {} draw(); return on; }
  };
  draw();
  // 시청자 검색 · 후원 룰렛의 끄기 버튼 (작업실은 ⚙ 설정 창에서)
  document.addEventListener('DOMContentLoaded', function(){
    var btn = document.querySelector('[data-snow-toggle]');
    if(!btn) return;
    function label(){ btn.textContent = on ? '❄️ 눈 끄기' : '❄️ 눈 내리기'; }
    label(); btn.hidden = !theme;
    btn.addEventListener('click', function(){ window.WINTER.toggle(); label(); });
  });
})();
