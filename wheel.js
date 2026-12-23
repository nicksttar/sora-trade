// Wheel coordinates follow the 718-unit panel in the original portrait frame.
const glyphs = [
  // whales, social chatter, momentum, launch
  'M-17 1 C-9 -16 19 -13 21 1 C20 15 -8 19 -17 1 L-26 -8 L-24 0 L-26 10 Z M3 -10 Q2 -17 -4 -18 M3 -10 Q6 -17 10 -16 M13 -1 a2 2 0 1 1 -4 0 a2 2 0 1 1 4 0',
  'M-13 -15 H11 Q16 -15 16 -10 V7 Q16 13 10 13 H-2 L-9 19 V13 H-13 Q-17 13 -17 8 V-10 Q-17 -15 -13 -15Z M-6 2 Q0 10 6 2 M-5 -4v1 M5 -4v1 M17 -23 L19 -17 L25 -15 L19 -13 L17 -7 L15 -13 L9 -15 L15 -17 Z',
  'M0 -18 A18 18 0 1 0 .1 -18 M0 -22v4 M-13 -12l-2 -2 M13 -12l2 -2 M0 1 L-2 -12 M-10 9l2 -2 M10 9l-2 -2 M0 0v1',
  'M-16 7 Q-5 -14 18 -19 Q15 2 -7 15 Z M-13 3 L-20 1 L-9 -4 M-2 12 L-1 19 L4 9 M-10 13 L-19 19 L-15 9 M7 -5 a4 4 0 1 1 -8 0 a4 4 0 1 1 8 0',
  // sniper scope, shield, scanner
  'M0 -19 A19 19 0 1 0 17 -8 M0 -19 Q13 -20 17 -8 M0 -12 A12 12 0 1 0 .1 -12 M0 -6 A6 6 0 1 0 .1 -6 M0 0h.1 M11 -15 L23 -16 L17 -10 M-19 0h-4 M0 19v4',
  'M0 -22 L18 -15 L17 2 Q16 14 0 23 Q-16 14 -17 2 L-18 -15 Z M-7 3 L-2 9 L9 -3 M-6 -7v1 M5 -7v1',
  'M-24 0 Q0 -22 24 0 Q0 22 -24 0 Z M-15 -6 L-19 -12 M-6 -10 L-8 -17 M6 -10 L8 -17 M15 -6 L19 -12 M0 -8 A8 8 0 1 0 .1 -8 M-2 -3l1 1',
  // contract, volume, holders
  'M-12 -4 V-10 A12 12 0 0 1 12 -10 V-4 M-12 -4 H12 Q18 -4 18 2 V15 Q18 21 12 21 H-12 Q-18 21 -18 15 V2 Q-18 -4 -12 -4 Z M-6 4v1 M6 4v1 M0 10v4 M-1 10h2',
  'M-14 -18 H14 Q20 -18 20 -12 V11 Q20 17 14 17 H-14 Q-20 17 -20 11 V-12 Q-20 -18 -14 -18 Z M0 -22v4 M-8 17v4 M8 17v4 M-10 9v-6 M-3 9v-13 M4 9v-20 M11 9v-11',
  'M0 -10 a8 8 0 1 1 -.1 0 M-12 11 Q-11 5 -6 5 M12 11 Q11 5 6 5 M-12 11H12 M-3 -3h.1 M3 -3h.1 M-9 -8 a6 6 0 1 0 -3 8 M9 -8 a6 6 0 1 1 3 8 M-19 -1l-4 6h10 M19 -1l4 6h-10 M-3 15l3 4 3 -4'
].map(d => new Path2D(d));
const soraLogoA = new Path2D('M46 27 C27 31 20 43 27 49 C32 54 42 48 48 45 C39 43 34 37 39 31 C41 28 44 27 46 27 Z');
const soraLogoB = new Path2D('M19 67 Q39 55 53 45 L65 36 L55 39 L66 33 L62 26 L70 31 L83 23 L72 34 L73 44 L68 37 L57 44 C69 47 71 57 63 65 C58 70 52 73 48 74 C55 68 59 61 57 55 C56 50 49 52 42 55 C33 59 26 63 19 67 Z');

function circle(c, x, y, radius, fill, stroke, weight = 1) {
  c.beginPath();
  c.arc(x, y, radius, 0, TAU);
  if (fill) { c.fillStyle = fill; c.fill() }
  if (stroke) { c.lineWidth = weight; c.strokeStyle = stroke; c.stroke() }
}
function line(c, x1, y1, x2, y2, color, weight) {
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.strokeStyle = color;
  c.lineWidth = weight;
  c.stroke();
}
function halo(c, x, y, radius, color, alpha) {
  const gradient = c.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color + alpha);
  gradient.addColorStop(1, color + '00');
  circle(c, x, y, radius, gradient);
}

// Cache the glowing line art separately so labels and faces stay upright in orbit.
function sprite(draw) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 192;
  const g = tile.getContext('2d');
  g.translate(96, 96);
  g.scale(1.7, 1.7);
  g.lineJoin = g.lineCap = 'round';
  draw(g);
  return tile;
}
function makePortraits(list, glyphList = glyphs) {
  return list.map(([, color], i) => sprite(g => {
    const glyph = glyphList[i % glyphList.length];
    halo(g, 0, 0, 54, color, '66');
    if (![3,9].includes(i)) {
      circle(g, 0, 0, 35, color + '12', color + 'ad', 1.65);
      g.strokeStyle = color + '99';
      g.stroke(new Path2D('M-3 30 L0 35 L3 30 M-3 -30 L0 -35 L3 -30'));
    }
    g.shadowColor = color;
    g.shadowBlur = 12;
    g.lineWidth = 3.8;
    g.strokeStyle = color;
    g.stroke(glyph);
    g.shadowBlur = 0;
    g.lineWidth = 1.6;
    g.strokeStyle = '#ffffffbe';
    g.stroke(glyph);
    if (glyphList === glyphs && i === 6) {
      circle(g, 0, 0, 8, '#280215', color, 1);
      circle(g, -2, -3, 2.4, 'white');
    }
    if (glyphList === glyphs && i === 5) {
      line(g, -7, 3, -2, 9, '#85ffbf', 3);
      line(g, -2, 9, 9, -3, '#85ffbf', 3);
    }
    if (glyphList === glyphs && i === 8) for (let k = 0; k < 4; k++) line(g, -10+7*k, 9, -10+7*k, [3,-4,-11,-2][k], '#c5e1ff', 3.4);
  }));
}
const portraits = makePortraits(agents);
function makeBadges(tokens) {
  return tokens.map(({name, color}) => sprite(g => {
  halo(g, 0, 0, 43, color, 'b0');
  circle(g, 0, 0, 22, color, 'white', 2.6);
  circle(g, 0, 0, 19.5, '#ffffff0d', '#16111142');
  circle(g, 10, -11, 4, '#ffffffef');
  g.font = 'bold 14px Arial';
  g.fillStyle = 'white';
  g.textAlign = 'center';
  g.fillText(name.slice(0,2), 0, 5);
  }));
}

function sweep(c, time, step) {
  const top = -Math.PI / 2;
  const end = top + TAU * (step.live ? step.consensus/100 : clamp((step.start + 1800) / 36000, 0, .98));
  const x = 335 * Math.cos(end), y = 335 * Math.sin(end);
  circle(c, 0, 0, 335, null, '#220b12', 5);
  for (let k=0; k<12; k++) {
    const a = top + k * TAU / 12;
    line(c, ...point(k ? 349 : 326, a), ...point(k ? 360 : 343, a), k ? '#e6dce76a' : 'white', 1.7);
  }
  const arc = c.createLinearGradient(0, -335, x, y);
  arc.addColorStop(0, '#29361f');
  arc.addColorStop(1, '#52ec63');
  c.beginPath();
  c.arc(0, 0, 335, top, end);
  c.strokeStyle = arc;
  c.lineWidth = 5.3;
  c.stroke();
  halo(c, x, y, 22, '#70ff77', '77');
  circle(c, x, y, 5, '#abffb8', '#fff', 2);
  const price = step.live ? step.consensus/10+'/10' : '$' + Math.round(step.balance / 100);
  const off = Math.sign(x) * (root.classList.contains('portrait') ? -35 : 35);
  c.fillStyle = step.type === 'STOP' ? '#bc1238' : '#128638';
  c.beginPath();
  c.roundRect(x + off - 27, y - 10, 54, 20, 7);
  c.fill();
  c.fillStyle = 'white';
  c.font = 'bold 16px Consolas, monospace';
  c.fillText(price, x + off, y + 5);
  const a = time * 1.32 - .3;
  c.save();
  c.rotate(a);
  const fan = c.createLinearGradient(260, -178, 285, 0);
  fan.addColorStop(0, '#51daf900');
  fan.addColorStop(1, '#90fcff24');
  c.fillStyle = fan;
  c.beginPath();
  c.moveTo(0,0);
  c.arc(0,0,331,-.68,0);
  c.fill();
  line(c, 97,0,330,0,'#c0faffc4',1.45);
  c.restore();
}

function spectrum(c, t, step) {
  const stop = step.type === 'STOP';
  const base = c.createLinearGradient(-230, 160, -45, -250);
  base.addColorStop(0, '#e3bff9');
  base.addColorStop(.4, '#a4baff');
  base.addColorStop(1, '#91ffff');
  for (let i=0; i<120; i++) {
    const a = -Math.PI / 2 + i * TAU / 120;
    const wave = Math.sin(i*.22-t*2.7) + .62*Math.cos(i*.61+t*4) + .4*Math.cos(i*1.1-t*6);
    const len = 10 + Math.pow(wave + 2.1, 2) * 2.2;
    const bright = (i<17 || (i>=45 && i<61) || (i>79 && i<86) || (i>=24 && i<29));
    const color = bright ? stop ? '#ff5271' : '#56ff95' : base;
    const inner = point(244 - len*.34,a), outer = point(244 + len*.66,a);
    if (bright) {
      c.globalAlpha = .25;
      line(c,...point(244,a), ...point(244,a+TAU/120), color, 11);
    }
    c.globalAlpha = .15;
    line(c, ...inner, ...outer, color, 8);
    c.globalAlpha = .94;
    line(c, ...inner, ...outer, color, 3.6);
    if (bright) line(c,...point(244,a), ...point(244,a+TAU/120), color, 3.5);
    c.globalAlpha = 1;
  }
}
function drawAgents(c, t, agent, boost, list = agents, art = portraits) {
  for (let i=0; i<list.length; i++) {
    const a = -2.265 + i*TAU/10 + t*.47;
    const [x,y] = point(166,a);
    const color = list[i][1];
    const active = agent === i;
    const dashed = i===3 || i===9;
    if (dashed) c.setLineDash([6,7]);
    line(c, ...point(84,a),...point(136,a),color+'33', 6);
    line(c, ...point(84,a),...point(136,a),color+'cd', active ? 3.6 : 1.85);
    c.setLineDash([]);
    const p = 135 - (t*52+i*12)%50;
    circle(c,...point(p,a),active ? 4.5 : 2.8,active ? color : '#fff');
    if (active) {
      circle(c,x,y,43+Math.sin(7*t)*3,null,color+'66',1.45);
      for (let j=1; j<=2; j++) circle(c,...point(p+6*j,a),3,color);
    }
    const size = (active ? 123 : 110) * boost;
    c.drawImage(art[i], x-size/2,y-size/2,size,size);
  }
}
function core(c, t, step, elapsed, moon) {
  const tint = step.type === 'STOP' ? '#ff3154' : step.holding ? '#f6d567' : '#55ff7a';
  const hit = step.index && elapsed < .48 ? 1 - elapsed/.48 : 0;
  if (hit) circle(c,0,0,94+40*(1-hit),null,'rgba(240,255,255,'+hit+')',9*hit);
  circle(c,0,0,97,'#06031175','#c4bbff',2.8);
  circle(c,0,0,79,'#100d10','#272028',6);
  c.beginPath();
  c.arc(0,0,78,-TAU/4, -TAU/4+TAU*(step.consensus/100+.04*Math.cos(t*2)));
  c.strokeStyle = tint;
  c.lineWidth = 5;
  c.shadowBlur = 7;
  c.shadowColor = tint;
  c.stroke();
  c.shadowBlur = 0;
  circle(c,0,0,65,'#000','#3b3136',6);
  c.save();
  const scale = moon ? 1.23 : 1 + .014*Math.sin(t*4);
  c.scale(scale,scale);
  circle(c,0,0,47,'#fffdff');
  c.lineCap = 'round';
  if (moon) {
    for (const x of [-7,13]) {
      c.beginPath();
      c.arc(x,-5,6,Math.PI,TAU);
      c.strokeStyle = '#080709';
      c.lineWidth = 5.5;
      c.stroke();
    }
  } else {
    c.rotate(.035*Math.sin(t*2));
    c.translate(-50,-50);
    c.fillStyle = '#020104';
    c.fill(soraLogoA);
    c.fill(soraLogoB);
  }
  c.restore();
}

function link(c,x,y,focus,t,color) {
  let prev = [0,0];
  const count = focus ? 20 : 2;
  for (let k=1; k<=count; k++) {
    const f = k/count;
    const jitter = focus ? Math.sin(58*t+k*k)*5 : 0;
    const next = [x*f+jitter, y*f-jitter];
    if (k>count*.29) {
      line(c,...prev,...next,color+'3f',7);
      line(c,...prev,...next,focus?'#e1fff7':color,2);
    }
    prev = next;
  }
}
function sparks(c, x,y,t,color, amount) {
  for (let i=0; i<amount; i++) {
    const a = i * 2.4 + Math.sin(i*3.1);
    const age = (t + i * .145) % 1;
    const len = 19 + age * (26 + (i*23 % 45));
    const dx = Math.cos(a), dy = Math.sin(a);
    c.globalAlpha = (1-age) * .96;
    line(c, x + dx*len, y+dy*len+age*age*31, x+dx*(len+8), y+dy*(len+8)+age*age*32, i%3 ? color : '#fff', 1.8);
  }
  c.globalAlpha = 1;
}

function orbit(c, step, t, elapsed, boost, coins, badges) {
  const phase = step.index ? step.index - 1 + ease(clamp(elapsed/1.1)) : 0;
  const count = coins.length;
  const slot = count ? TAU / count : TAU;
  const radius = count > 8 ? Math.min(293, Math.max(270, 130 / (2 * Math.sin(Math.PI / count)))) : 270;
  const iconGap = count > 8 ? radius * 2 * Math.sin(Math.PI / count) - 8 : Infinity;
  for (let i=0; i<coins.length; i++) {
    const {name, color} = coins[i];
    const a = -3*TAU/16 + (i-phase)*slot + Math.sin(t*.86)*.032;
    const [x,y] = point(radius,a);
    const active = step.coin === i;
    const size = Math.min((active ? 121 : 112) * boost, iconGap);
    if (active) {
      const hue = ['STOP','BLOCK'].includes(step.type) ? '#ff3659' : color;
      if (step.holding || step.type === 'STOP') link(c,x,y,true,t,hue);
      halo(c,x,y,58,hue,'76');
      for (let j=0; j<2; j++) {
        const f = (t*.74+.39+j*.5)%1;
        c.globalAlpha = 1-f;
        circle(c,x,y,25+f*42,null,'#cffff0',2.2);
      }
      c.globalAlpha = 1;
      if (elapsed < 1.35) sparks(c,x,y,elapsed,hue,18);
    } else if (i === (step.coin+count-2)%count) {
      c.setLineDash([6,5]);
      circle(c,x,y,33*boost,null,'#f596a8',1.8);
      c.setLineDash([]);
    }
    c.drawImage(badges[i],x-size/2,y-size/2,size,size);
    const textY = y + 39 * boost;
    c.font = 'bold ' + Math.round(12.4*boost*boost) + 'px Consolas, monospace';
    c.lineWidth = 4;
    c.strokeStyle = '#000';
    c.strokeText('$'+name, x, textY);
    c.fillStyle = '#fff';
    c.fillText('$'+name, x, textY);
    const pnl = step.live ? coins[i].change : Math.round(step.profits[i]/100);
    if (Number.isFinite(pnl) && (step.live || pnl)) {
      const caption = step.live ? (pnl>0?'+':'')+pnl.toFixed(1)+'%' : (pnl>0?'+$':'−$') + Math.abs(pnl);
      c.font = 'bold ' + Math.round(11*boost*boost) + 'px Consolas, monospace';
      c.strokeText(caption,x,textY+13*boost);
      c.fillStyle = pnl>0?'#dceede':'#ff7292';
      c.fillText(caption,x,textY+13*boost);
    }
  }
}

function celebration(c,t,token) {
  c.save();
  c.globalAlpha = clamp((2.55-t)*2);
  for (const [j, text] of ['M O O N S H O T', '$'+token].entries()) {
    const y = j ? 119 : -136, w = j ? 134 : 263;
    c.fillStyle = j ? '#291409' : '#0a1c0c';
    c.strokeStyle = j ? '#ffce7e' : '#9dffbb';
    c.shadowColor = c.strokeStyle;
    c.shadowBlur = 12;
    c.lineWidth = 2;
    c.beginPath();
    c.roundRect(-w/2,y-(j?17:28),w,j?34:56,25);
    c.fill();
    c.stroke();
    c.fillStyle = '#fff';
    c.font = j ? 'bold 19px Consolas, monospace' : 'bold 27px Consolas, monospace';
    c.fillText(text,0,y+(j?6:9));
  }
  c.restore();
  sparks(c,0,-253,t,'#ffe7bb',65);
  sparks(c,134,-270,t+.36,'#ffb854',26);
  sparks(c,-118,-229,t+.7,'#adffcc',31);
}

function createWheel(canvas) {
  const {ctx:c,width,height} = prepareCanvas(canvas);
  const unit = Math.min(height / 728, width / (canvas.dataset.fit === 'square' ? 780 : 1118));
  c.translate(width/2, height*.52);
  c.scale(unit, unit);
  c.textAlign = 'center';
  const boost = clamp(1.37 - unit*.38,1,1.22);
  let tokens, badges, warriorRef, warriorArt = portraits;
  return (step, t, elapsed, agent) => {
    const current = step.live ? step.tokens : coins;
    if (current !== tokens) {
      tokens = current;
      badges = makeBadges(tokens);
    }
    const wList = step.warriors || agents;
    if (wList !== warriorRef) {
      warriorRef = wList;
      warriorArt = step.warriors ? makePortraits(step.warriors, step.warriors.map(w => new Path2D(w[3] || w[2]))) : portraits;
    }
    c.clearRect(-width/unit/2,-height/unit*.52,width/unit,height/unit);
    const moon = !step.live && step.amount >= 10000 && elapsed < 2.55;
    if (moon) {
      for (let i=0; i<30; i++) {
        const a = i*TAU/30 + t*.18;
        line(c,...point(92,a),...point(250+100*Math.sin(i*9+t*2),a),'#ffb44219',18);
      }
      for (let i=0; i<3; i++) {
        const r = 104 + 540*((elapsed*.65+i/3)%1);
        circle(c,0,0,r,null,['#74f88bb8','#f8db6eb0','#a4ff47b3'][i],7);
      }
    }
    sweep(c,t,step);
    spectrum(c,t,step);
    orbit(c,step,t,elapsed,boost,tokens,badges);
    drawAgents(c,t,agent,1+(boost-1)*.52,wList,warriorArt);
    core(c,t,step,elapsed,moon);
    if (moon) celebration(c,elapsed,tokens[step.coin].name);
  };
}
