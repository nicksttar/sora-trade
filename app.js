const $ = id => document.getElementById(id);
const root = document.documentElement;
const solScanEnabled=root.dataset.solScanEnabled==='true';
const narrow = matchMedia('(max-aspect-ratio: 1/1)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let original = false;
let paused = reduced.matches;
if (solScanEnabled && !document.querySelector('#marketSwitch [data-market="solana"]')) {
  const solModeButton=document.createElement('button');solModeButton.type='button';
  solModeButton.dataset.market='solana';solModeButton.setAttribute('aria-pressed','false');
  const dot=document.createElement('i');solModeButton.append(dot,document.createTextNode('SOL SCAN'));
  document.querySelector('#marketSwitch').append(solModeButton);
}
let activeMarket=document.querySelector('#marketSwitch button.active')?.dataset.market||'normal';
let marketMode = solScanEnabled&&activeMarket==='solana'?'solana':'normal';
let index = 0, elapsed = 0, time = 0;
let wheel, chart, pointer;
let priorTick = -1, lastFrame = 0;
let animationFrame;

const normalReasons = {
  BUY: ['7/10 direction score · paper entry', 'VWAP and trend checks passed', 'Taker flow and open interest confirmed'],
  PARTIAL: ['1R target reached · half closed', 'Partial exit · stop moved to break-even'],
  SELL: ['Opposite direction confirmed · paper close', 'Trailing stop · paper exit'],
  STOP: ['Initial stop · 1.5 ATR', 'Trailing stop · 2 ATR'],
  BLOCK: ['Funding crowding filter · skip', 'Spread or 24h turnover filter · skip']
};

function reasonFor(type, raw, rowIndex) {
  if (marketMode !== 'normal') return raw;
  const list = normalReasons[type] || normalReasons.BUY;
  return list[rowIndex % list.length];
}

function activeCoins() {
  return marketMode === 'normal' ? normalCoins : coins;
}

function activeAgents() {
  return marketMode === 'normal' ? normalWarriors : agents;
}

function ticker(i, suffix = false) {
  const {name, color} = activeCoins()[i];
  const quote = marketMode === 'normal' ? '/USDT' : '/SOL';
  return '<span class="coin" style="--coin:'+color+'"><span>'+name.slice(0,2)+'</span></span>' +
    (suffix ? name+quote : '$'+name);
}

function showFeed(step) {
  const list = $('feed');
  const unit = parseFloat(getComputedStyle(list).fontSize);
  const rowHeight = root.classList.contains('portrait') ? 3.42 : 3.03;
  const rows = clamp(Math.floor(list.clientHeight / (unit*rowHeight)),1,step.rows.length);
  list.innerHTML = step.rows.slice(0,rows).map(([m,type,coin,amount,reason], idx) => {
    const result = type==='BUY' ? 'size '+amount+'%' : type==='BLOCK' ? 'skip' : signed(amount);
    return '<li data-type="'+type+'"><div class="line"><time>'+timeOf(m)+'</time><span class="tag">'+
      type+'</span><span class="pair">'+ticker(coin)+'</span><span class="result">'+result+
      '</span></div><div class="detail">↳ '+reasonFor(type, reason, idx)+'</div></li>';
  }).join('');
}

function slidePair() {
  const plot = $('chart');
  const heading = document.querySelector('.chartHead');
  const previous = document.createElement('div');
  previous.className = 'last-market';
  previous.setAttribute('aria-hidden','true');
  const title = heading.cloneNode(true);
  title.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
  const copy = plot.cloneNode();
  copy.removeAttribute('id');
  copy.getContext('2d').drawImage(plot,0,0);
  previous.append(title,copy);
  plot.parentNode.append(previous);
  const options = {duration:540, easing:'cubic-bezier(.44,.03,.24,1)'};
  previous.animate([{transform:'none'},{transform:'translateX(-100%)'}],options)
    .finished.then(()=>previous.remove());
  for (const layer of [plot,heading]) {
    layer.animate([{transform:'translateX(100%)'},{transform:'none'}],options);
  }
}

function decision(animate = false) {
  const step = replay[index];
  const { type, coin, amount, balance, wins, losses, best, blocked, holding, trade } = step;
  if (animate && !reduced.matches && trade.coin !== replay.at(index-1).trade.coin) slidePair();
  const trades = wins+losses;
  const entryDisplay = marketMode === 'normal' ? normalCoins[trade.coin].entry : trade.entry;
  $('count').textContent = (292 + index*5)+' lines';
  $('trades').textContent = trades;
  $('wins').textContent = wins+'W';
  $('losses').textContent = losses+'L';
  $('rate').textContent = Math.round(100*wins/trades)+'%';
  $('best').textContent = '+$'+Math.round(best/100);
  $('growth').textContent = $('multiple').textContent = (balance/5000).toFixed(1)+'×';
  $('balance').textContent = dollars(balance);
  $('balance').className = type==='STOP' ? 'red' : 'green';
  $('passed').textContent = trades + Number(holding);
  $('blocked').textContent = blocked;
  $('consensus').textContent = (step.consensus/100).toFixed(2);
  $('action').textContent = type;
  $('action').dataset.type = type;
  $('symbol').innerHTML = ticker(coin);
  $('reason').textContent = reasonFor(type, step.reason, index);
  $('empty').hidden = holding;
  $('open').hidden = !holding;
  $('open').parentNode.classList.toggle('active',holding);
  $('held').innerHTML = ticker(trade.coin);
  $('entry').textContent = marketMode === 'normal' ? priceText(entryDisplay) : entryDisplay.toFixed(7).replace(/0$/, '');
  $('size').textContent = trade.size+'%';
  $('status').innerHTML = holding ? '<i></i>HOLDING' : 'FLAT';
  $('status').classList.toggle('long', holding);
  $('marketPair').innerHTML = ticker(trade.coin,true);
  showFeed(step);
  if (!animate || reduced.matches) return;
  const pop = [{opacity:.5,transform:'scale(.97)'},{opacity:1,transform:'scale(1)'}];
  $('action').animate(pop,240);
  $('feed').firstChild.animate([{transform:'translateY(-50%)',opacity:0},{transform:'none',opacity:1}],280);
  if (type!=='BLOCK' && type!=='BUY') {
    $('balance').animate([{transform:'translateY(-.1em)',opacity:.4},{transform:'none',opacity:1}],330);
    if (amount<0) document.querySelector('.stage').animate([{borderColor:'#fa174e'},{borderColor:'#26171d'}],1300);
  }
}

function normalScaledBars(bars, step) {
  const base = normalCoins[step.trade.coin].entry;
  const orig = step.trade.entry;
  const mapVal = v => base * (1 + (v / orig - 1) * .18);
  return bars.map(b => ({
    ...b,
    open: mapVal(b.open),
    price: mapVal(b.price),
    high: mapVal(b.high),
    low: mapVal(b.low),
    fast: mapVal(b.fast),
    slow: mapVal(b.slow)
  }));
}

function paint(force = false) {
  const step = replay[index];
  const fraction = elapsed / step.duration;
  const seconds = step.start + (step.end-step.start)*fraction;
  const list = activeAgents();
  const agent = (index + Math.floor(elapsed/2.5)) % list.length;
  const wheelStep = marketMode === 'normal'
    ? { ...step, live: true, tokens: normalCoins, warriors: normalWarriors }
    : step;
  wheel(wheelStep,time,elapsed,agent);
  const tick = Math.floor(time*12);
  if (priorTick===tick && !force) return;
  priorTick = tick;
  const [name,color,signal] = list[agent];
  $('agent').parentNode.style.setProperty('--signal',color);
  $('agent').textContent = name;
  $('message').textContent = signal;
  $('clock').textContent = 'Dec 16 '+timeOf(Math.floor(seconds/60))+':'+two(Math.floor(seconds%60));
  $('pairs').textContent = marketMode === 'normal'
    ? normalCoins.length
    : Math.floor(1964+(seconds-7405)*.117).toLocaleString('en-US');
  $('signals').textContent = Math.round((marketMode === 'normal' ? 140 : 270) + 25*Math.cos(Math.floor(time*1.6)*3.9) + 35*Math.sin(Math.floor(time*1.6)*.52));
  $('progress').style.width = (100*fraction)+'%';
  const rawBars = frameAt(step,seconds);
  const bars = marketMode === 'normal' ? normalScaledBars(rawBars, step) : rawBars;
  const chartStep = marketMode === 'normal'
    ? { ...step, trade: { ...step.trade, entry: normalCoins[step.trade.coin].entry }, levels: [[1,'ENTRY','#dacfd5'],[1.045,'TP','#abf6ae'],[.976,'SL','#ff4569']] }
    : step;
  const price = chart(bars,chartStep,seconds,pointer);
  $('last').textContent = priceText(price);
  const change = (price/bars.at(-2).price-1)*100;
  const gain = (price/chartStep.trade.entry-1)*100;
  for (const [id,value] of [['change',change],['pnl',gain]]) {
    $(id).textContent = (value>=0?'+':'')+value.toFixed(2)+'%';
    $(id).className = value>=0?'green':'red';
  }
}

function setMarketMode(mode) {
  if (mode==='solana'&&!solScanEnabled) return;
  if (mode !== 'solana' && mode !== 'normal') return;
  marketMode = mode;
  $('wheelTitle').textContent = mode==='normal' ? 'Wheel · 10 checks' : 'Wheel · 10 agents';
  for (const btn of document.querySelectorAll('#marketSwitch button')) {
    const active = btn.dataset.market === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  const session = document.querySelector('.session');
  if (session) {
    session.innerHTML = '<i></i><time id="clock"></time> · ' +
      (mode === 'normal' ? 'Binance USDⓈ-M · futures scenario' : 'Solana · legacy scenario') +
      ' · demo · <a id="paperLink" href="http://127.0.0.1:4173/" title="Run Start Nova.cmd first">Paper ↗</a> · <a href="landing.html">Landing</a>';
  }
  const chartSpan = document.querySelector('.chartHead > span');
  if (chartSpan) chartSpan.textContent = mode === 'normal' ? '1m · DEMO PERP' : '1m · SOL DEMO';
  decision();
  paint(true);
}

for (const btn of document.querySelectorAll('#marketSwitch button')) {
  btn.addEventListener('click', () => setMarketMode(btn.dataset.market));
}

function layout() {
  root.classList.toggle('portrait', original || narrow.matches);
  $('aspect').disabled = narrow.matches;
  $('aspect').setAttribute('aria-pressed',String(original || narrow.matches));
  wheel = createWheel($('wheel'));
  chart = createChart($('chart'));
  pointer = null;
  decision();
  paint(true);
}
function advance(direction) {
  index = (index+direction+replay.length) % replay.length;
  elapsed = 0;
  if (!index) time = 0;
  decision(!paused);
  paint(true);
}
function frame(now) {
  if (paused) return;
  if (now-lastFrame>=1000/60-.5) {
    const delta = lastFrame ? Math.min((now-lastFrame)/1000,.12) : 0;
    lastFrame = now;
    elapsed += delta;
    time += delta;
    if (elapsed>=replay[index].duration) advance(1);
    else paint();
  }
  animationFrame = requestAnimationFrame(frame);
}
function setPlaying(playing) {
  cancelAnimationFrame(animationFrame);
  paused = !playing;
  $('toggle').setAttribute('aria-pressed',String(paused));
  $('toggle').lastElementChild.textContent = paused?'paused':'spinning';
  if (playing) {
    lastFrame = 0;
    animationFrame = requestAnimationFrame(frame);
  } else {
    document.getAnimations().forEach(a=>a.finish());
  }
}
$('toggle').onclick = () => setPlaying(paused);
$('aspect').onclick = () => {
  original = !original;
  layout();
};
document.addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  switch (event.code) {
    case 'Space':
      if (!event.repeat) setPlaying(paused);
      break;
    case 'ArrowLeft':
    case 'ArrowRight':
      setPlaying(false);
      advance(event.code==='ArrowLeft'?-1:1);
      break;
    case 'KeyR':
      if (!event.repeat) $('aspect').click();
      break;
    default: return;
  }
  event.preventDefault();
});
$('chart').addEventListener('pointermove', e => {
  pointer = { x:e.offsetX };
  if (paused) paint(true);
});
$('chart').addEventListener('pointerleave', () => {
  pointer = null;
  if (paused) paint(true);
});
window.addEventListener('resize',layout);
layout();
setMarketMode(marketMode);
setPlaying(!paused);
