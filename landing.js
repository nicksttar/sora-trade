'use strict';

const root = document.documentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const solScanEnabled=root.dataset.solScanEnabled==='true';

// Normal Futures is active. The old Sol Scan view stays dormant behind the server flag.
const marketPresets = {
  solana: {
    eyebrow: 'LEGACY MODE · SOLANA POOL SCAN',
    liveFallback: 'SOL SCAN · LEGACY PAPER',
    statLabel: 'Тестовый стенд',
    statValue: '$50.00',
    statSub: 'Legacy Sol Scan paper',
    consensus: 90,
    type: 'BUY',
    tokens: [
      { id: 'tok1', name: 'SOLX', color: '#19bf50', change: 18.4 },
      { id: 'tok2', name: 'PULS', color: '#357bf5', change: 11.2 },
      { id: 'tok3', name: 'EDGE', color: '#f3a824', change: 27.6 },
      { id: 'tok4', name: 'ORBT', color: '#9c50ec', change: -4.1 },
      { id: 'tok5', name: 'VECT', color: '#18aadd', change: 9.8 },
      { id: 'tok6', name: 'FLOW', color: '#14bd9d', change: 34.5 },
      { id: 'tok7', name: 'GUARD', color: '#ee478d', change: -7.3 },
      { id: 'tok8', name: 'CORE', color: '#f0403c', change: 14.9 }
    ],
    warriors: null, // Uses standard Solana agents & portraits from common.js / wheel.js
    signals: [
      { tag: 'BUY', msg: 'Top-3 net inflow +31% · strong buyer imbalance' },
      { tag: 'READY', msg: 'Vol accel 1.8× · +9 fresh buyers /60s' },
      { tag: 'BUY', msg: '5m impulse +14.2% inside [0..30%] gate' },
      { tag: 'HOLD', msg: 'Stage TRIM armed · stop lifted to entry' },
      { tag: 'READY', msg: 'Top wallet share 18.4% (< 45% threshold)' },
      { tag: 'READY', msg: 'Unburned LP 3.8% · reserve depth verified' },
      { tag: 'BUY', msg: '9/10 rules passed · 6/6 mandatory checks' },
      { tag: 'READY', msg: 'Mint & freeze authority revoked' },
      { tag: 'READY', msg: '5m turnover $42.8k · 89% sample coverage' },
      { tag: 'HOLD', msg: 'Dynamic review +5m · demand sustained' }
    ],
    feed: [
      { tag: 'BUY', pair: '$SOLX', detail: '9/10 · Pulse READY · $7.50' },
      { tag: 'PARTIAL', pair: '$SOLX', detail: 'TRIM 1.25× · 20% locked' },
      { tag: 'BLOCK', pair: '$GUARD', detail: 'Risk veto · unburned LP ≥20%' }
    ]
  },
  normal: {
    eyebrow: 'PRIMARY MODE · BINANCE USDⓈ-M FUTURES PAPER',
    liveFallback: 'NORMAL FUTURES · SCENARIO DEMO',
    statLabel: 'Виртуальный баланс',
    statValue: '$50.00',
    statSub: 'Normal futures paper',
    consensus: 70,
    type: 'WAIT',
    tokens: [
      { id: 'btc', name: 'BTC', color: '#f7931a', change: 0.4 },
      { id: 'eth', name: 'ETH', color: '#627eea', change: -0.2 },
      { id: 'sol', name: 'SOL', color: '#14f195', change: 0.8 },
      { id: 'bnb', name: 'BNB', color: '#f3ba2f', change: 0.1 },
      { id: 'xrp', name: 'XRP', color: '#4b84ff', change: -0.3 },
      { id: 'doge', name: 'DOGE', color: '#c3a634', change: 0.5 },
      { id: 'ada', name: 'ADA', color: '#2a7de1', change: -0.1 },
      { id: 'link', name: 'LINK', color: '#375bd2', change: 0.3 },
      { id: 'zec', name: 'ZEC', color: '#8b6cff', change: -0.4 },
      { id: 'hype', name: 'HYPE', color: '#39c6a5', change: 0.7 },
      { id: 'near', name: 'NEAR', color: '#00c08b', change: 0.2 },
      { id: 'sui', name: 'SUI', color: '#6fbcf0', change: 0.6 },
      { id: 'avax', name: 'AVAX', color: '#e84142', change: -0.5 },
      { id: 'uni', name: 'UNI', color: '#ff007a', change: 0.2 },
      { id: 'aave', name: 'AAVE', color: '#b6509e', change: -0.1 },
      { id: 'ltc', name: 'LTC', color: '#345d9d', change: 0.1 }
    ],
    // Checks mirror the implemented Binance USDⓈ-M futures score.
    warriors: [
      ['15M TREND', '#5ffff8', 'M-16 14 H16 M-16 6 H6 M-16 -2 H12 M-16 -10 H-2 M-16 -18 H14'],
      ['5M TREND', '#bf72ff', 'M0 -18 V18 M-16 -6 H16 M-14 -6 L-20 8 H-8 Z M14 -6 L8 8 H20 Z'],
      ['RSI 14', '#e3fa55', 'M-16 10 A18 18 0 1 1 16 10 M-9 4 A10 10 0 1 1 9 4 M0 -16 V4 M-4 -10 L0 -16 L4 -10'],
      ['MACD', '#ff8844', 'M-20 8 Q-8 -12 0 0 T20 -8 M-20 -12 L20 -12 M-20 14 L20 14'],
      ['VWAP 2H', '#ffbd51', 'M-20 8 L-10 -6 L-2 4 L8 -14 L18 -2 M-18 -14 H18'],
      ['REL VOLUME', '#59df7d', 'M0 -20 L17 -12 V3 Q16 15 0 21 Q-16 15 -17 3 V-12 Z M-9 2 H9 M-9 8 H5'],
      ['TAKER FLOW', '#ff396f', 'M-12 14 L-12 -8 L-18 -2 M-12 -8 L-6 -2 M4 -12 V12 L10 6 M4 12 L-2 6 M16 -14 V14'],
      ['OPEN INTEREST', '#55f4d0', 'M-11 -6 a6 6 0 1 1 -.1 0 M11 6 a6 6 0 1 1 -.1 0 M-6 -2 L6 2 M-11 10 L11 -10'],
      ['FUNDING', '#668aff', 'M-20 0 H-10 L-5 -14 L2 14 L8 -9 L13 0 H20'],
      ['SPREAD + TURNOVER', '#4ad5ff', 'M0 -18 A18 18 0 1 0 .1 -18 M-18 0 H18 M0 -18 Q9 0 0 18 M0 -18 Q-9 0 0 18']
    ],
    signals: [
      { tag: 'READY', msg: '15m EMA20/50 direction check · demo' },
      { tag: 'READY', msg: '5m EMA9/21 direction check · demo' },
      { tag: 'WAIT', msg: 'RSI14 momentum check · demo' },
      { tag: 'READY', msg: 'MACD direction check · demo' },
      { tag: 'READY', msg: '2h VWAP location check · demo' },
      { tag: 'WAIT', msg: 'Relative volume check · demo' },
      { tag: 'READY', msg: 'Taker buy ratio check · demo' },
      { tag: 'READY', msg: 'Open interest change check · demo' },
      { tag: 'READY', msg: 'Funding crowding filter · demo' },
      { tag: 'READY', msg: 'Spread and 24h turnover filter · demo' }
    ],
    feed: [
      { tag: 'WAIT', pair: 'BTCUSDT', detail: 'Scenario example · not an execution' },
      { tag: 'WAIT', pair: 'ETHUSDT', detail: 'Long and short scored independently' },
      { tag: 'WAIT', pair: 'SOLUSDT', detail: 'Score threshold 7/10 · paper only' }
    ]
  }
};

const stagesInfo = {
  SIGNAL: {
    label: 'STAGE 01 · SIGNAL',
    title: 'Вход при score от 7/10 и пройденных market guards',
    text: 'LONG и SHORT рассчитываются отдельно по закрытым свечам 5m и 15m. Низкий оборот, широкий spread, неподходящая ATR-волатильность, крайний funding или устаревшие данные блокируют новый вход.',
    stop: 'Минимум 7 из 10',
    timer: 'Скан каждые 15 секунд'
  },
  OPEN: {
    label: 'STAGE 02 · OPEN',
    title: 'Плечо 2–5× выбирается по score сигнала',
    text: 'При 7/10 применяется 2×, при 8/10 — 3×, при 9/10 — 4×, при 10/10 — 5×. Размер позиции ограничен риском на сделку, доступной equity и лимитом суммарной экспозиции.',
    stop: 'Начальный stop: 1.5 ATR',
    timer: 'Не более 2 открытых позиций'
  },
  PARTIAL: {
    label: 'STAGE 03 · PARTIAL (+1R)',
    title: 'На 1R закрывается половина позиции',
    text: 'При достижении первой цели закрывается 50% объёма. Стоп остатка переносится как минимум в безубыток с поправкой на расчётные расходы paper-модели.',
    stop: 'Не ниже fee-aware break-even',
    timer: 'На достижении 1R'
  },
  TRAIL: {
    label: 'STAGE 04 · TRAIL',
    title: 'Остаток сопровождается трейлом 2 ATR',
    text: 'После частичной фиксации позиция может закрыться по ATR-трейлу, подтверждённому противоположному сигналу или временному лимиту. Все исполнения остаются виртуальными.',
    stop: 'ATR trail: 2×',
    timer: 'Максимум 24 часа'
  }
};

// Adapt Desk/Demo links when opened directly via file://.
if (location.protocol === 'file:') {
  for (const id of ['navDesk', 'heroDesk', 'footerDesk']) {
    const el = document.getElementById(id);
    if (el) el.href = 'http://127.0.0.1:4173/';
  }
  for (const id of ['navDemo', 'heroDemo', 'footerDemo']) {
    const el = document.getElementById(id);
    if (el) el.href = 'index.html';
  }
}

// Interactive 4-stage pipeline selector.
const stageCards = [...document.querySelectorAll('.stage-card')];
const detailEls = {
  label: document.getElementById('stageDetailLabel'),
  title: document.getElementById('stageDetailTitle'),
  text: document.getElementById('stageDetailText'),
  stop: document.getElementById('stageStop'),
  timer: document.getElementById('stageTimer')
};
for (const card of stageCards) {
  card.addEventListener('click', () => {
    const info = stagesInfo[card.dataset.stage];
    if (!info) return;
    for (const c of stageCards) {
      const active = c === card;
      c.classList.toggle('active', active);
      c.setAttribute('aria-selected', String(active));
    }
    detailEls.label.textContent = info.label;
    detailEls.title.textContent = info.title;
    detailEls.text.textContent = info.text;
    detailEls.stop.textContent = info.stop;
    detailEls.timer.textContent = info.timer;
  });
}

// Render mini terminal feed for the active market mode.
const miniFeed = document.getElementById('miniFeed');
function renderFeed(rows) {
  if (!miniFeed) return;
  miniFeed.textContent = '';
  for (const row of rows) {
    const li = document.createElement('li');
    const left = document.createElement('span');
    const tag = document.createElement('span');
    tag.className = 'badge';
    tag.dataset.type = row.tag;
    tag.textContent = row.tag;
    left.append(tag, ' ', row.pair);
    const right = document.createElement('span');
    right.className = 'muted';
    right.textContent = row.detail;
    li.append(left, right);
    miniFeed.append(li);
  }
}

// Live state sync from local Node server (when available).
let serverLive = null;
let normalLive = null;
if (location.protocol.startsWith('http')) {
  if (solScanEnabled) fetch('/api/state', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(data => {
      if (!data) return;
      serverLive = data;
      if (Array.isArray(data.pools) && data.pools.length >= 4) {
        const palette = ['#19bf50', '#357bf5', '#f3a824', '#9c50ec', '#f0403c', '#18aadd', '#14bd9d', '#ee478d'];
        marketPresets.solana.tokens = data.pools.slice(0, 8).map((p, i) => ({
          id: p.id,
          name: p.name,
          color: palette[i % palette.length],
          change: Number(p.change) || 0
        }));
        marketPresets.solana.consensus = (data.pools[0]?.score || 9) * 10;
        marketPresets.solana.type = data.type || 'BUY';
      }
      if (typeof data.equity === 'number') {
        marketPresets.solana.statValue = '$' + (data.equity / 100).toFixed(2);
      }
      if (activeMode === 'solana') applyMarketMode('solana');
    })
    .catch(() => {});

  const syncNormal = async () => {
    try {
      const response = await fetch('/api/normal', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      if (!response.ok) return;
      const data = await response.json();
      normalLive = data;
      const colors = data.policy?.colors || {};
      if (Array.isArray(data.evaluated) && data.evaluated.length) {
        marketPresets.normal.tokens = data.evaluated.map(row => {
          const bars = row.bars || [], previous = bars.at(-2), latest = bars.at(-1);
          return {id:row.symbol,name:row.symbol.replace('USDT',''),color:colors[row.symbol]||'#7da5ff',
            change:previous?.price>0&&latest?.price>0?(latest.price/previous.price-1)*100:0};
        });
        marketPresets.normal.consensus = data.signal
          ? Math.max(data.signal.longScore, data.signal.shortScore) * 10 : 0;
        marketPresets.normal.type = data.type || 'WAIT';
        marketPresets.normal.signals = (data.signal?.checks || []).map(check => ({
          tag:check.long||check.short?'READY':'WAIT',
          msg:check.label+': LONG '+(check.long?'pass':'—')+' · SHORT '+(check.short?'pass':'—')
        }));
        if (!marketPresets.normal.signals.length) marketPresets.normal.signals = [
          {tag:'WAIT',msg:data.reason||'Waiting for complete Binance market data'}
        ];
        const history = data.trades || [];
        marketPresets.normal.feed = history.slice(0,3).map(row => ({
          tag:row.type, pair:row.symbol, detail:row.reason || 'Normal paper event'
        }));
        if (!marketPresets.normal.feed.length) marketPresets.normal.feed = data.evaluated.slice(0,3).map(row => ({
          tag:row.side, pair:row.symbol, detail:Math.max(row.longScore,row.shortScore)+'/10 · '+row.reason
        }));
      }
      if (Number.isFinite(data.equity)) marketPresets.normal.statValue = '$'+(data.equity/100).toFixed(2);
      marketPresets.normal.statSub = 'Paper · '+(data.evaluated?.length||16)+' pairs';
      if (activeMode === 'normal') applyMarketMode('normal');
    } catch {}
  };
  syncNormal();
  setInterval(syncNormal, 15000);
}

// Wheel & market-mode controller.
const canvas = document.getElementById('heroWheel');
const toggleBtn = document.getElementById('wheelToggle');
const txBox = document.getElementById('transmitterBox');
const txTag = document.getElementById('txTag');
const txModule = document.getElementById('txModule');
const txMessage = document.getElementById('txMessage');
if (solScanEnabled && !document.querySelector('.switch-opt[data-market="solana"]')) {
  const solLandingButton=document.createElement('button');solLandingButton.type='button';
  solLandingButton.className='switch-opt';solLandingButton.dataset.market='solana';
  solLandingButton.setAttribute('aria-pressed','false');
  const dot=document.createElement('i');dot.className='dot';
  const label=document.createElement('span');label.textContent='SOL SCAN · LEGACY';
  solLandingButton.append(dot,label);document.querySelector('.market-switch').append(solLandingButton);
}
const switchBtns = [...document.querySelectorAll('.switch-opt')];

let activeMode = 'normal';
let paused = reduced.matches;
let wheel = null;
let t = 0;
let lastTs = performance.now();
let lastAgent = -1;
let cycleElapsed = 0;
let activeCoin = 0;

function syncToggle() {
  if (!toggleBtn) return;
  toggleBtn.setAttribute('aria-pressed', String(paused));
  toggleBtn.lastElementChild.textContent = paused ? 'paused' : 'scanning';
}
syncToggle();

toggleBtn?.addEventListener('click', () => {
  paused = !paused;
  syncToggle();
});

function setHud(idx) {
  const preset = marketPresets[activeMode];
  const warriorList = preset.warriors || agents;
  const [name, color] = warriorList[idx % warriorList.length];
  const meta = preset.signals[idx % preset.signals.length];
  txBox?.style.setProperty('--signal', color);
  if (txTag) {
    txTag.dataset.type = meta.tag;
    txTag.textContent = meta.tag;
  }
  if (txModule) txModule.textContent = name + ' · CHECK #' + (idx + 1);
  if (txMessage) txMessage.textContent = meta.msg;
}

function applyMarketMode(mode) {
  if (mode==='solana'&&!solScanEnabled) return;
  if (!marketPresets[mode]) return;
  activeMode = mode;
  activeCoin = 0;
  cycleElapsed = 0;
  lastAgent = -1;
  const preset = marketPresets[mode];

  for (const btn of switchBtns) {
    const isCurrent = btn.dataset.market === mode;
    btn.classList.toggle('active', isCurrent);
    btn.setAttribute('aria-pressed', String(isCurrent));
  }

  const eyebrowText = document.getElementById('eyebrowText');
  const eyebrowDot = document.getElementById('eyebrowDot');
  const statusEl = document.getElementById('liveStatus');
  const labelEl = document.getElementById('statModeLabel');
  const balEl = document.getElementById('statBalance');

  if (eyebrowText) eyebrowText.textContent = preset.eyebrow;
  if (eyebrowDot) eyebrowDot.classList.toggle('is-blue', mode === 'normal');

  if (statusEl) {
    if (mode === 'normal' && normalLive?.asOf && Date.now()-normalLive.asOf<60000 && !normalLive.error) {
      statusEl.textContent=(normalLive.paused?'PAUSED':'ONLINE')+' · NORMAL FUTURES · '+(normalLive.evaluated?.length||16)+' PAIRS';
    } else if (mode === 'solana' && serverLive) {
      statusEl.textContent = (serverLive.paused ? 'PAUSED' : 'ONLINE') + ' · SOL SCAN LEGACY · ' + (serverLive.pools?.length || 0) + ' POOLS';
    } else {
      statusEl.textContent = preset.liveFallback;
    }
  }
  if (labelEl) labelEl.textContent = preset.statLabel;
  if (balEl) {
    balEl.className = mode === 'normal' ? 'blue' : 'green';
    balEl.innerHTML = preset.statValue + ' <small id="statModeSub">' + preset.statSub + '</small>';
  }

  const feedMode = document.getElementById('feedMode');
  if (feedMode) feedMode.textContent = mode==='normal' && normalLive?.asOf && Date.now()-normalLive.asOf<60000 && !normalLive.error ? 'LIVE PAPER' :
    mode==='solana' && serverLive ? 'LEGACY PAPER' : 'SCENARIO DEMO';

  renderFeed(preset.feed);
  setHud(0);
}

for (const btn of switchBtns) {
  btn.addEventListener('click', () => applyMarketMode(btn.dataset.market));
}

applyMarketMode('normal');

function rebuildWheel() {
  if (!canvas || typeof createWheel !== 'function') return;
  const r = canvas.getBoundingClientRect();
  if (r.width > 10 && r.height > 10) wheel = createWheel(canvas);
}

if (canvas && 'ResizeObserver' in window) {
  new ResizeObserver(rebuildWheel).observe(canvas);
}
window.addEventListener('load', rebuildWheel);
rebuildWheel();

function frame(now) {
  const dt = Math.min(0.05, (now - lastTs) / 1000);
  lastTs = now;
  const preset = marketPresets[activeMode];

  if (!paused) {
    t += dt;
    cycleElapsed += dt;
    if (cycleElapsed > 4.2) {
      cycleElapsed = 0;
      activeCoin = (activeCoin + 1) % preset.tokens.length;
    }
  }

  const warriorCount = (preset.warriors || agents).length;
  const activeAgent = Math.floor((t * 0.72) % warriorCount);
  if (activeAgent !== lastAgent) {
    lastAgent = activeAgent;
    setHud(activeAgent);
  }

  if (wheel) {
    const step = {
      live: true,
      index: activeCoin + 1,
      coin: activeCoin,
      type: preset.type,
      holding: true,
      consensus: preset.consensus,
      tokens: preset.tokens,
      warriors: preset.warriors
    };
    wheel(step, t, cycleElapsed, activeAgent);
  }
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
