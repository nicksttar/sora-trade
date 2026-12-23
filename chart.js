const priceText = n => n>0 && n<.0001 ? n.toExponential(3) : n >= 1000 ? n.toFixed(2) : n >= 10 ? n.toFixed(3) : n.toFixed(n >= .01 ? 5 : 6);

function createChart(canvas) {
  const { ctx:c, width:w, height:h } = prepareCanvas(canvas);
  const u = parseFloat(getComputedStyle(canvas).fontSize)/13;
  const right = w - 105*u;
  const up = '#18bf47', down = '#ff123c', muted = '#a28891';
  function text(str,x,y,color,size=12,bold=false,align='left') {
    c.fillStyle = color;
    c.font = (bold?'bold ':'') + size*u + 'px Consolas, monospace';
    c.textAlign = align;
    c.fillText(str,x,y);
  }
  function tag(str,x,y,background,size=11) {
    const width = (str.length*.58*size+11)*u;
    x = clamp(x,width/2+2*u,right-width/2-2*u);
    c.beginPath();
    c.roundRect(x-width/2,y-8*u,width,16*u,2*u);
    c.fillStyle = background;
    c.fill();
    text(str,x,y+3.7*u,'#fff',size,true,'center');
  }

  return (bars, step, seconds, pointer) => {
    c.clearRect(0,0,w,h);
    const last = bars.at(-1), live = last.price;
    const min = Math.min(...bars.map(b => b.low));
    const max = Math.max(...bars.map(b => b.high));
    const bottom = h - u*25;
    const plotH = bottom*.84 - 37*u;
    const range = Math.max(max-min, max*.00001);
    const slots = step.live ? Math.max(12,bars.length) : bars.length;
    const dx = (right-11*u)/slots;
    const x = i => 7*u+dx*(slots-bars.length+i+.5);
    const y = price => plotH*(1-(price-min)/range) + 37*u;
    const color = b => b.price >= b.open ? up : down;
    const cx = x(bars.length-1), cy = y(live);
    const labelY = clamp(cy,10*u,bottom-18*u);
    const ticks = h/u>320 ? 5 : 4;
    for (let i=0; i<=ticks; i++) {
      const by = 10*u + i*(bottom-41*u)/ticks;
      line(c,0,by,right,by,'#180f14',.75);
      if (by < labelY-17*u || by > labelY+31*u) {
        text(priceText(min+range + (37*u-by)/plotH*range),right+9*u,by+4*u,muted);
      }
    }
    const peak = Math.max(1e-12,...bars.map(b=>b.volume));
    bars.forEach((b,i) => {
      const px = x(i), tone = color(b);
      const volumeH = bottom*.137*b.volume/peak;
      c.fillStyle = b.price>=b.open ? '#25472c' : '#571021';
      c.fillRect(px-dx*.32,bottom-volumeH,dx*.64,volumeH);
      if (step.live ? i%Math.ceil(bars.length/4)===0 : b.minute%12===0) {
        text(timeOf(b.minute%1440),Math.max(21*u,px),h-7*u,muted,12,false,'center');
      }
      line(c,px,y(b.high),px,y(b.low),tone,Math.max(.7,u));
      c.fillStyle = tone;
      c.fillRect(px-dx*.31,Math.min(y(b.price),y(b.open)),dx*.62,Math.max(1,Math.abs(y(b.price)-y(b.open))));
    });

    for (const [key,tone] of [['fast','#ffe0c4'],['slow','#cabfeb']]) {
      c.beginPath();
      bars.forEach((b,i) => {
        if (i===0) c.moveTo(x(0),y(b[key]));
        else c.lineTo(x(i),y(b[key]));
      });
      c.strokeStyle = tone;
      c.lineWidth = 1.55*u;
      c.stroke();
    }
    c.setLineDash([3*u,4*u]);
    line(c,0,cy,right,cy,'#bba6ac65',.85*u);
    if (step.holding) {
      const levels = step.levels || [[1,'ENTRY','#dacfd5'],[1.3,'TP','#abf6ae'],[.88,'SL','#ff4569']];
      for (const [ratio,caption,tone] of levels) {
        const price = step.trade.entry*ratio, level = y(price);
        if (level>14*u && level<bottom*.89) {
          line(c,0,level,right,level,tone+'77',u);
          const rightFree = bars.slice(-9).every(b => Math.abs(y(b.price)-level)>13*u);
          const px = rightFree ? right-8*u : 8*u;
          text(caption+' '+priceText(price),px,level-4*u,tone,10,false,rightFree?'right':'left');
        }
      }
    }
    c.setLineDash([]);
    for (const [minute,type,coin,amount] of step.rows) {
      if (coin!==step.trade.coin || type==='BLOCK') continue;
      const i = step.live ? bars.findIndex(b=>b.minute===minute) : minute - bars[0].minute;
      if (!bars[i]) continue;
      const px = x(i), bar = bars[i];
      if (type==='BUY' || type==='LONG' || type==='SHORT') {
        const label=type==='SHORT'?'Short':type==='LONG'?'Long':'Buy';
        const tone=type==='SHORT'?'#c0183d':'#078e2a';
        tag(label,px, Math.min(bottom-9*u, y(bar.low)+16*u),tone);
      } else {
        const py = Math.max(28*u, y(bar.high)-15*u);
        tag(type==='STOP'?'Stop':type==='PARTIAL'?'Partial':'Sell',px,py-18*u,'#3166c5');
        tag(signed(amount),px,py,amount>0?'#089e28':'#cd002e',12);
      }
    }
    circle(c,cx,cy,6*u,'#060607','#fef7f9',1.4*u);
    circle(c,cx,cy,2*u,color(last));
    c.fillStyle = last.price >= last.open ? '#079421' : '#d70530';
    c.fillRect(right+4*u,labelY-10*u,94*u,20*u);
    text(priceText(live),right+11*u,labelY+4*u,'white',13,true);
    text(step.live?'USD':'0:'+two(59-Math.floor(seconds%60)),right+9*u,labelY+25*u,muted,11);

    if (pointer && pointer.x<right) {
      const i = clamp(Math.floor((pointer.x-7*u)/dx)-(slots-bars.length),0,bars.length-1);
      const px = x(i), py = y(bars[i].price);
      c.setLineDash([4,3]);
      line(c,px,0,px,bottom,'#fff8',u);
      line(c,0,py,right,py,'#fff8',u);
      c.setLineDash([]);
      tag(timeOf(bars[i].minute%1440)+' · '+priceText(bars[i].price),px,bottom+12*u,'#353041',12);
      circle(c,px,py,3*u,'white');
    }
    return live;
  };
}
