// 🔮 구슬 레이스: 구슬이 맵을 따라 떨어지고 가장 먼저(first) 또는 마지막에(last) 도착한 구슬이 당첨 (후원 룰렛의 '룰렛 돌리기' 탭)
//   lazygyu 님의 구슬 추첨기(https://lazygyu.github.io/roulette)를 보고 떠올린 놀이. 코드 · 맵은 새로 만들었다.
//   (그쪽 이름은 상표라서 이 사이트에서는 '구슬 레이스'라고만 부른다)
//
// 당첨 확률은 돌림판과 똑같다:
//   1) 당첨자는 명단의 *숫자 확률대로 먼저 무작위로 뽑는다 (roulette.html 의 pick)
//   2) 같은 seed 로 미리 한 번 굴려서 몇 번 구슬이 당첨 자리인지 알아낸다 (같은 seed 면 늘 똑같이 굴러간다)
//   3) 그 구슬에 당첨자 이름을, 나머지 구슬에 나머지 이름을 섞어 붙인다
//   그래서 맵 모양이나 출발 자리, 구슬 수를 줄여 보여 주는 것은 확률에 영향을 주지 않는다.
(function(root){
  var DT = 1/120, G = 50, VMAX = 68, W = 100, TOP = -90;
  var MAX_BALLS = 150;  // 칸이 더 많으면 비율대로 줄여서 보여 준다
  var MAX_PEOPLE = 300; // 사람이 이보다 많으면 일부만 굴린다 (당첨자는 꼭 들어간다)

  // ---- 맵 3가지 (가로 0~100, 아래로 갈수록 y 가 커진다) ----
  // segs: 벽 [x1,y1,x2,y2] · pegs: 못 [x,y,반지름,튕김] · mills: 도는 날개 {x,y,len,arms,w(초당 라디안)}
  function pegRows(out, y0, rows, gapX, gapY, r){
    for(var i = 0; i < rows; i++)
      for(var x = 8 + (i % 2 ? gapX/2 : 0); x <= 93; x += gapX) out.push([x, y0 + i*gapY, r, 0]);
  }
  function snowMap(){
    var m = { name:'눈꽃 핀볼', goal:440, segs:[[2,8,16,20],[98,8,84,20]], pegs:[], mills:[] };
    pegRows(m.pegs, 32, 8, 12, 10.5, 1.2);
    m.mills.push({x:25,y:142,len:14,arms:6,w:1.5},{x:75,y:142,len:14,arms:6,w:-1.5},{x:50,y:176,len:14,arms:6,w:1.9});
    m.segs.push([2,192,34,214],[98,192,66,214]);
    [[50,232],[30,246],[70,246],[14,262],[50,262],[86,262],[30,280],[70,280]].forEach(function(p){ m.pegs.push([p[0],p[1],4.2,1]); });
    pegRows(m.pegs, 302, 7, 12, 10.5, 1.2);
    m.mills.push({x:50,y:392,len:15,arms:6,w:-1.7});
    m.segs.push([2,392,40,420],[98,392,60,420],[40,420,40,450],[60,420,60,450]);
    return m;
  }
  function millMap(){
    var m = { name:'바람개비 언덕', goal:389, segs:[], pegs:[], mills:[] };
    for(var i = 0; i < 7; i++){
      var y = 22 + i*47, left = i % 2 === 0; // 왼쪽에서 시작해 오른쪽으로, 다음은 반대로
      var X = function(x){ return left ? x : 100 - x; };
      m.segs.push([X(2), y, X(68), y + 17]);
      m.pegs.push([X(38), y + 1, 1.3, 0]);
      m.mills.push({ x:X(82), y:y + 25, len:10, arms:4, w:(left ? 1 : -1) * (i % 3 === 1 ? -2.4 : 2) });
    }
    m.segs.push([2,349,40,369],[98,349,60,369],[40,369,40,399],[60,369,60,399]);
    return m;
  }
  function jarMap(){
    var m = { name:'항아리 계곡', goal:424, segs:[[2,-6,41,14],[98,-6,59,14]], pegs:[], mills:[] };
    for(var i = 0; i < 4; i++){
      var y = 14 + i*100;
      m.segs.push([41,y,8,y+24],[59,y,92,y+24],[8,y+24,8,y+58],[92,y+24,92,y+58],[8,y+58,41,y+88],[92,y+58,59,y+88],[41,y+88,41,y+100],[59,y+88,59,y+100]);
      m.pegs.push([50,y+17,3.4,1]);
      if(i % 2 === 0) m.mills.push({x:50,y:y+48,len:23,arms:2,w:1.6});
      else m.mills.push({x:30,y:y+42,len:12,arms:3,w:-2},{x:70,y:y+42,len:12,arms:3,w:2});
      m.pegs.push([22,y+62,1.4,0],[78,y+62,1.4,0]);
    }
    return m;
  }
  var MAPS = { snow:snowMap(), mill:millMap(), jar:jarMap() };
  // 벽 · 못을 높이별로 나눠 두고 가까운 것만 본다
  var CELL = 8;
  Object.keys(MAPS).forEach(function(k){
    var m = MAPS[k], n = Math.ceil((m.goal + 40 - TOP) / CELL) + 1;
    m.cells = []; for(var i = 0; i < n; i++) m.cells.push({ s:[], p:[], m:[] });
    function put(kind, v, a, b){
      for(var c = Math.max(0, Math.floor((a - 4 - TOP)/CELL)); c <= Math.min(n - 1, Math.floor((b + 4 - TOP)/CELL)); c++) m.cells[c][kind].push(v);
    }
    m.segs.forEach(function(s){ put('s', s, Math.min(s[1], s[3]), Math.max(s[1], s[3])); });
    m.pegs.forEach(function(p){ put('p', p, p[1] - p[2], p[1] + p[2]); });
    m.mills.forEach(function(q){ put('m', q, q.y - q.len, q.y + q.len); });
  });

  function rng(seed){ // mulberry32: 같은 seed 면 같은 순서
    return function(){
      seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function radiusFor(n){ return n <= 40 ? 2.4 : n <= 100 ? 2 : n <= 180 ? 1.7 : 1.4; }

  function Sim(key, n, seed){
    this.map = MAPS[key]; this.t = 0; this.count = 0; this.first = -1; this.last = -1; this.rand = rng(seed);
    var r = this.r = radiusFor(n), gap = r*2.15, x0 = key === 'jar' ? 24 : 20, per = Math.floor((100 - x0*2) / gap), balls = this.balls = [];
    for(var i = 0; i < n; i++){
      var row = Math.floor(i / per), inRow = Math.min(per, n - row*per);
      balls.push({ i:i, x:50 + ((i % per) - (inRow - 1)/2)*gap + (this.rand() - .5)*.3, y:(key === 'jar' ? -14 : 2) - row*gap, vx:(this.rand() - .5)*6, vy:0, done:false, my:-999, mt:0 });
    }
    this.order = balls.slice();
  }
  // 구슬이 (px,py) 에 닿았을 때: 밖으로 밀어내고 튕긴다. svx,svy = 닿은 곳이 움직이는 속도
  function hit(b, px, py, dist, svx, svy, bounce, kick){
    var dx = b.x - px, dy = b.y - py, d = Math.sqrt(dx*dx + dy*dy);
    if(d >= dist) return;
    if(d < 1e-6){ dx = 0; dy = -1; d = 1; }
    var nx = dx/d, ny = dy/d;
    b.x = px + nx*dist; b.y = py + ny*dist;
    var vn = (b.vx - svx)*nx + (b.vy - svy)*ny;
    if(vn < 0){ var j = -(1 + bounce)*vn + kick; b.vx += nx*j; b.vy += ny*j; }
  }
  function hitSeg(b, x1, y1, x2, y2, dist, cx, cy, w, bounce){
    var ex = x2 - x1, ey = y2 - y1, u = ((b.x - x1)*ex + (b.y - y1)*ey) / (ex*ex + ey*ey);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    var px = x1 + ex*u, py = y1 + ey*u;
    hit(b, px, py, dist, -w*(py - cy), w*(px - cx), bounce, 0);
  }
  Sim.prototype.step = function(){
    var bs = this.order, n = bs.length, r = this.r, m = this.map, i, j, k, b;
    this.t += DT;
    for(i = 0; i < n; i++){
      b = bs[i]; if(b.gone) continue;
      b.vy += G*DT; b.vx *= .9985; b.vy *= .9985;
      var v = Math.sqrt(b.vx*b.vx + b.vy*b.vy);
      if(v > VMAX){ b.vx *= VMAX/v; b.vy *= VMAX/v; }
      b.x += b.vx*DT; b.y += b.vy*DT;
    }
    // 구슬끼리: 높이순으로 늘어놓고 가까운 것만 (거의 정렬된 상태라 삽입 정렬이 빠르다)
    for(i = 1; i < n; i++){ b = bs[i]; for(j = i - 1; j >= 0 && bs[j].y > b.y; j--) bs[j + 1] = bs[j]; bs[j + 1] = b; }
    var D = r*2;
    for(i = 0; i < n; i++){
      b = bs[i]; if(b.gone) continue;
      for(j = i + 1; j < n; j++){
        var c = bs[j], dy = c.y - b.y; if(dy >= D) break;
        var dx = c.x - b.x; if(c.gone || dx >= D || dx <= -D) continue;
        var d = Math.sqrt(dx*dx + dy*dy); if(d >= D) continue;
        if(d < 1e-6){ dx = .01; dy = 0; d = .01; }
        var nx = dx/d, ny = dy/d, push = (D - d)*.5;
        b.x -= nx*push; b.y -= ny*push; c.x += nx*push; c.y += ny*push;
        var vn = (c.vx - b.vx)*nx + (c.vy - b.vy)*ny;
        if(vn < 0){ var im = -vn*.72; b.vx -= nx*im; b.vy -= ny*im; c.vx += nx*im; c.vy += ny*im; }
      }
    }
    var T = this.t, rand = this.rand;
    for(i = 0; i < n; i++){
      b = bs[i]; if(b.gone) continue;
      var cell = m.cells[Math.floor((b.y - TOP)/CELL)];
      if(cell){
        for(k = 0; k < cell.p.length; k++){ var p = cell.p[k]; hit(b, p[0], p[1], p[2] + r, 0, 0, p[3] ? .8 : .42, p[3] ? 14 : 0); }
        for(k = 0; k < cell.m.length; k++){
          var q = cell.m[k]; dx = b.x - q.x; dy = b.y - q.y;
          if(dx*dx + dy*dy > (q.len + r + 1)*(q.len + r + 1)) continue;
          for(j = 0; j < q.arms; j++){
            var a = q.w*T + j*Math.PI*2/q.arms;
            hitSeg(b, q.x, q.y, q.x + Math.cos(a)*q.len, q.y + Math.sin(a)*q.len, r + .6, q.x, q.y, q.w, .3);
          }
        }
        for(k = 0; k < cell.s.length; k++){ var s = cell.s[k]; hitSeg(b, s[0], s[1], s[2], s[3], r + .4, 0, 0, 0, .35); }
      }
      if(b.x < 2 + r){ b.x = 2 + r; if(b.vx < 0) b.vx *= -.4; }
      if(b.x > 98 - r){ b.x = 98 - r; if(b.vx > 0) b.vx *= -.4; }
      if(!b.done){
        if(b.y >= m.goal){ 
          b.done = true; b.rank = ++this.count; if(this.first < 0) this.first = b.i;
          // 하나만 남으면 그 구슬이 마지막 (끝까지 내려오기를 기다리지 않는다)
          if(this.last < 0){ if(n === 1) this.last = b.i; else if(this.count === n - 1) for(k = 0; k < n; k++) if(!bs[k].done) this.last = bs[k].i; }
        }
        // 한자리에 걸리면 살짝 튕겨 준다
        else if(b.y > b.my + 1.5){ b.my = b.y; b.mt = T; }
        else if(T - b.mt > 1.6){ b.mt = T; b.my = b.y; b.vx += (rand() - .5)*50; b.vy -= 12 + rand()*22; }
      }
      if(b.y > m.goal + 30) b.gone = true;
    }
  };
  // 미리 굴려서 당첨 자리 구슬 번호를 알아낸다 (rule: 'first' | 'last'). 너무 오래 걸리는 판이면 다른 seed 로
  function plan(key, n, nextSeed, rule){
    var limit = rule === 'last' ? 80 : 75;
    for(var tries = 0; tries < 8; tries++){
      var seed = nextSeed(), sim = new Sim(key, n, seed);
      while(sim[rule] < 0 && sim.t < limit) sim.step();
      if(sim[rule] >= 0) return { seed:seed, win:sim[rule], time:sim.t };
    }
    return null;
  }
  // 이름 붙일 구슬 수 정하기: 배수만큼, 너무 많으면 비율대로 줄이되 한 사람에 하나는 꼭
  function quota(items, winner){
    var sum = items.reduce(function(s, it){ return s + it.weight; }, 0), people = items;
    if(people.length > MAX_PEOPLE){ people = items.slice(0, MAX_PEOPLE); if(winner && people.indexOf(winner) < 0) people[MAX_PEOPLE - 1] = winner; }
    var out = [];
    people.forEach(function(it){
      var c = sum <= MAX_BALLS ? it.weight : Math.max(1, Math.round(it.weight / sum * MAX_BALLS));
      for(var i = 0; i < c; i++) out.push(it);
    });
    return out;
  }
  // 당첨 자리 구슬(at)에 당첨자를, 나머지는 섞어서
  function assign(items, winner, at, rand){
    var bag = quota(items, winner);
    for(var i = bag.length - 1; i > 0; i--){ var j = Math.floor(rand()*(i + 1)), t = bag[i]; bag[i] = bag[j]; bag[j] = t; }
    if(winner && bag[at] !== winner){ var w = bag.indexOf(winner); bag[w] = bag[at]; bag[at] = winner; }
    return bag;
  }

  // ---- 그리기 ----
  // o = { w, h(화면 px), sim, bag(구슬마다 붙은 사람), color(사람→색), top(보이는 맨 위 y), c(색), win(당첨자 이름, 정해진 뒤에만), rule }
  function shortName(name, max){
    var s = String(name).replace(/\(.*\)$/, ''); return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }
  var FONT = 'px "Gothic A1","Apple SD Gothic Neo","Malgun Gothic",sans-serif';
  function layout(w){ var side = w < 420 ? 84 : 116; return { side:side, s:(w - side)/W }; }
  function draw(ctx, o){
    var L = layout(o.w), S = L.s, m = o.sim.map, r = o.sim.r, t = o.sim.t, c = o.c, vh = o.h/S, top = o.top, i;
    function Y(y){ return (y - top)*S; }
    function near(a, b){ return b > top - 6 && a < top + vh + 6; }
    ctx.clearRect(0, 0, o.w, o.h);
    ctx.fillStyle = c.back; ctx.fillRect(0, 0, W*S, o.h);
    ctx.lineCap = 'round';
    // 도착선
    if(near(m.goal, m.goal)){
      for(i = 0; i < 10; i++){ ctx.fillStyle = i % 2 ? c.text : c.warm; ctx.fillRect((40 + i*2)*S, Y(m.goal), 2*S, 1.6*S); }
      ctx.fillStyle = c.warm; ctx.font = '800 ' + 13 + FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText('도착', 63*S, Y(m.goal + 1));
    }
    // 벽
    ctx.strokeStyle = c.wall; ctx.lineWidth = Math.max(2, .8*S);
    ctx.beginPath();
    ctx.moveTo(1.6*S, 0); ctx.lineTo(1.6*S, o.h); ctx.moveTo(98.4*S, 0); ctx.lineTo(98.4*S, o.h);
    m.segs.forEach(function(q){ if(near(Math.min(q[1], q[3]), Math.max(q[1], q[3]))){ ctx.moveTo(q[0]*S, Y(q[1])); ctx.lineTo(q[2]*S, Y(q[3])); } });
    ctx.stroke();
    // 못과 튕기는 공
    m.pegs.forEach(function(p){
      if(!near(p[1] - p[2], p[1] + p[2])) return;
      ctx.beginPath(); ctx.arc(p[0]*S, Y(p[1]), p[2]*S, 0, Math.PI*2);
      ctx.fillStyle = p[3] ? c.soft : c.dim; ctx.fill();
      if(p[3]){ ctx.strokeStyle = c.accent; ctx.lineWidth = Math.max(1.5, .6*S); ctx.stroke(); }
    });
    // 도는 날개 (팔이 6개면 눈꽃 모양으로 곁가지를 붙인다)
    m.mills.forEach(function(q){
      if(!near(q.y - q.len, q.y + q.len)) return;
      ctx.strokeStyle = q.arms === 6 ? c.accent : c.warm; ctx.lineWidth = Math.max(2, 1.2*S);
      ctx.beginPath();
      for(var j = 0; j < q.arms; j++){
        var a = q.w*t + j*Math.PI*2/q.arms, ca = Math.cos(a), sa = Math.sin(a);
        ctx.moveTo(q.x*S, Y(q.y)); ctx.lineTo((q.x + ca*q.len)*S, Y(q.y + sa*q.len));
      }
      ctx.stroke();
      if(q.arms === 6){
        ctx.lineWidth = Math.max(1, .5*S); ctx.beginPath();
        for(j = 0; j < 6; j++){
          a = q.w*t + j*Math.PI/3;
          [-.7, .7].forEach(function(e){
            var bx = q.x + Math.cos(a)*q.len*.62, by = q.y + Math.sin(a)*q.len*.62;
            ctx.moveTo(bx*S, Y(by)); ctx.lineTo((bx + Math.cos(a + e)*q.len*.24)*S, Y(by + Math.sin(a + e)*q.len*.24));
          });
        }
        ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(q.x*S, Y(q.y), 1.7*S, 0, Math.PI*2); ctx.fillStyle = c.text; ctx.fill();
    });
    // 순위: 먼저 도착한 순서, 그다음은 아래에 있는 순서
    var rank = o.sim.balls.slice().sort(function(a, b){ return a.done || b.done ? (a.rank || 1e9) - (b.rank || 1e9) || b.y - a.y : b.y - a.y; });
    // 마지막 도착이 당첨이면 뒤처진 구슬부터 (이미 도착한 구슬은 탈락이라 맨 뒤로)
    var last = o.rule === 'last';
    if(last) rank = rank.filter(function(b){ return !b.done; }).reverse().concat(rank.filter(function(b){ return b.done; }).reverse());
    // 구슬
    // 이름은 겹치지 않게 사람마다 순위가 가장 높은 구슬에만 (구슬이 12개 이하면 전부, 출발 전에는 오른쪽 목록으로)
    var named = {}, nn = 0, whoSeen = [];
    if(t > 0 || o.bag.length <= 12) rank.forEach(function(b){
      if(nn >= 12 || (o.bag.length > 12 && whoSeen.indexOf(o.bag[b.i]) >= 0)) return;
      whoSeen.push(o.bag[b.i]); named[b.i] = 1; nn++;
    });
    rank.slice().reverse().forEach(function(b){
      if(b.gone || !near(b.y - r, b.y + r)) return;
      var x = b.x*S, y = Y(b.y), R = r*S;
      ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI*2); ctx.fillStyle = o.color(o.bag[b.i]); ctx.fill();
      ctx.beginPath(); ctx.arc(x - R*.3, y - R*.35, R*.28, 0, Math.PI*2); ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fill();
      if(b === rank[0] && t > 0){ ctx.beginPath(); ctx.arc(x, y, R + 2, 0, Math.PI*2); ctx.strokeStyle = c.text; ctx.lineWidth = 2; ctx.stroke(); }
    });
    ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.font = '700 11' + FONT; ctx.lineJoin = 'round';
    rank.slice().reverse().forEach(function(b){
      if(!named[b.i] || b.gone || !near(b.y - r, b.y + r)) return;
      var nm = shortName(o.bag[b.i].name, 8);
      ctx.strokeStyle = c.back; ctx.lineWidth = 3; ctx.strokeText(nm, b.x*S, Y(b.y + r) + 1);
      ctx.fillStyle = c.text; ctx.fillText(nm, b.x*S, Y(b.y + r) + 1);
    });
    // 오른쪽: 순위 (사람마다 가장 앞선 구슬 하나) + 작은 지도
    var x0 = W*S + 10, seen = [], y0 = 8;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillStyle = c.dim; ctx.font = '700 11' + FONT; ctx.fillText(!o.bag.length ? '맵 둘러보기' : t > 0 ? (last ? '뒤에서부터' : '지금 순위') : '구슬 ' + o.bag.length + '개', x0, y0); y0 += 18;
    if(t > 0) for(i = 0; i < rank.length && seen.length < 7; i++){
      var who = o.bag[rank[i].i]; if(seen.indexOf(who) >= 0) continue; seen.push(who);
      ctx.fillStyle = o.color(who); ctx.beginPath(); ctx.arc(x0 + 4, y0 + 7, 4, 0, Math.PI*2); ctx.fill();
      ctx.fillStyle = c.text; ctx.font = (seen.length === 1 ? '800 13' : '600 12') + FONT;
      ctx.fillText(shortName(who.name, L.side < 100 ? 5 : 7), x0 + 13, y0); y0 += 18;
    }
    else {
      // 출발 전: 사람마다 구슬 몇 개인지 (많은 순)
      var cnt = new Map(); o.bag.forEach(function(it){ cnt.set(it, (cnt.get(it) || 0) + 1); });
      Array.from(cnt.keys()).sort(function(a, b){ return cnt.get(b) - cnt.get(a); }).slice(0, 7).forEach(function(it){
        ctx.fillStyle = o.color(it); ctx.beginPath(); ctx.arc(x0 + 4, y0 + 7, 4, 0, Math.PI*2); ctx.fill();
        ctx.fillStyle = c.text; ctx.font = '600 12' + FONT;
        ctx.fillText(shortName(it.name, L.side < 100 ? 4 : 5) + ' ×' + cnt.get(it), x0 + 13, y0); y0 += 18;
      });
    }
    var mapTop = 160, mh = o.h - mapTop - 10, k = Math.min(mh/(m.goal + 40), (L.side - 20)/W), mx = x0, my = mapTop;
    function MY(y){ return my + (y + 30)*k; }
    ctx.strokeStyle = c.wall; ctx.lineWidth = 1; ctx.strokeRect(mx, my, W*k, (m.goal + 40)*k);
    ctx.beginPath(); m.segs.forEach(function(q){ ctx.moveTo(mx + q[0]*k, MY(q[1])); ctx.lineTo(mx + q[2]*k, MY(Math.min(q[3], m.goal + 10))); }); ctx.stroke();
    ctx.strokeStyle = c.accent; ctx.beginPath();
    m.mills.forEach(function(q){ ctx.moveTo(mx + (q.x + q.len)*k, MY(q.y)); ctx.arc(mx + q.x*k, MY(q.y), q.len*k, 0, Math.PI*2); }); ctx.stroke();
    rank.slice().reverse().forEach(function(b){
      if(b.y > m.goal + 8) return;
      ctx.fillStyle = o.color(o.bag[b.i]); ctx.fillRect(mx + b.x*k - 1.5, Math.max(my, MY(b.y) - 1.5), 3, 3);
    });
    var v0 = Math.max(my, MY(top)), v1 = Math.min(my + (m.goal + 40)*k, MY(top + vh));
    ctx.strokeStyle = c.warm; ctx.lineWidth = 1.5; ctx.strokeRect(mx - 1, v0, W*k + 2, Math.max(4, v1 - v0));
    // 당첨
    if(o.win){
      ctx.font = '800 22' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      var txt = '🎉 ' + shortName(o.win, 14), bw = Math.min(W*S - 16, ctx.measureText(txt).width + 36), bx = W*S/2, byy = o.h*.24;
      ctx.fillStyle = c.accent; ctx.beginPath();
      if(ctx.roundRect) ctx.roundRect(bx - bw/2, byy - 24, bw, 48, 24); else ctx.rect(bx - bw/2, byy - 24, bw, 48);
      ctx.fill(); ctx.fillStyle = c.onAccent; ctx.fillText(txt, bx, byy + 1, bw - 24);
    }
  }
  // 화면 맨 위가 될 y: 앞선 구슬이 가운데보다 조금 아래에 오게, 맵 끝에서는 멈춘다
  // 마지막 도착이 당첨이면 가장 뒤처진 구슬을 위쪽에 두고 따라간다
  function cameraTop(sim, w, h, rule){
    var vh = h/layout(w).s, y = -1e9;
    if(rule === 'last'){
      y = 1e9; sim.balls.forEach(function(b){ if(!b.done && b.y < y) y = b.y; });
      return Math.min(sim.map.goal + 14 - vh, y - vh*.35);
    }
    sim.balls.forEach(function(b){ if(b.y > y) y = b.y; });
    return Math.min(sim.map.goal + 14 - vh, Math.min(y, sim.map.goal) - vh*.55);
  }

  var api = { MAPS:MAPS, Sim:Sim, DT:DT, W:W, plan:plan, quota:quota, assign:assign, rng:rng, draw:draw, cameraTop:cameraTop };
  if(typeof module !== 'undefined' && module.exports) module.exports = api; else root.MarbleRace = api;
})(this);
