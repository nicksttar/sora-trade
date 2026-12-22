'use strict';

const root = document.documentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

// Market mode presets: Solana Scan (active testbed) vs Normal Market (Spot & Perps).
const marketPresets = {
  solana: {
    eyebrow: 'SMART TRADING SYSTEM · ACTIVE TESTBED: SOLANA SCAN',
    liveFallback: 'SMART ENGINE · TESTBED: SOLANA PAPER',
    statLabel: 'Тестовый стенд',
    statValue: '$50.00',
    statSub: 'Solana paper',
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
    eyebrow: 'SMART TRADING SYSTEM · MODE: NORMAL MARKET (SPOT & PERPS)',
    liveFallback: 'SMART ENGINE · MODE: SPOT & PERPS',
    statLabel: 'Рыночный контур',
    statValue: 'SPOT',
    statSub: 'Spot & Perps mode',
    consensus: 86,
    type: 'BUY',
    tokens: [
      { id: 'btc', name: 'BTC', color: '#f7931a', change: 2.4 },
      { id: 'eth', name: 'ETH', color: '#627eea', change: 3.1 },
      { id: 'sol', name: 'SOL', color: '#14f195', change: 5.7 },
      { id: 'bnb', name: 'BNB', color: '#f3ba2f', change: 1.3 },
      { id: 'avax', name: 'AVAX', color: '#e84142', change: -0.9 },
      { id: 'link', name: 'LINK', color: '#375bd2', change: 4.2 },
      { id: 'sui', name: 'SUI', color: '#4da2ff', change: 6.8 },
      { id: 'arb', name: 'ARB', color: '#28a0f0', change: -1.4 }
    ],
    // Distinct 10 warriors for Normal Market (Orderbook, Funding, OI Delta, VWAP, RSI/Div, Liquidity, CVD, Correl, ATR, Macro)
    warriors: [
      ['ORDERBOOK', '#5ffff8', 'M-16 14 H16 M-16 6 H6 M-16 -2 H12 M-16 -10 H-2 M-16 -18 H14'],
      ['FUNDING', '#bf72ff', 'M0 -18 V18 M-16 -6 H16 M-14 -6 L-20 8 H-8 Z M14 -6 L8 8 H20 Z'],
      ['OI DELTA', '#e3fa55', 'M-16 10 A18 18 0 1 1 16 10 M-9 4 A10 10 0 1 1 9 4 M0 -16 V4 M-4 -10 L0 -16 L4 -10'],
      ['VWAP', '#ff8844', 'M-20 8 Q-8 -12 0 0 T20 -8 M-20 -12 L20 -12 M-20 14 L20 14'],
      ['RSI DIV', '#ffbd51', 'M-20 8 L-10 -6 L-2 4 L8 -14 L18 -2 M-18 -14 H18'],
      ['DEPTH', '#59df7d', 'M0 -20 L17 -12 V3 Q16 15 0 21 Q-16 15 -17 3 V-12 Z M-9 2 H9 M-9 8 H5'],
      ['CVD FLOW', '#ff396f', 'M-12 14 L-12 -8 L-18 -2 M-12 -8 L-6 -2 M4 -12 V12 L10 6 M4 12 L-2 6 M16 -14 V14'],
      ['CORREL', '#55f4d0', 'M-11 -6 a6 6 0 1 1 -.1 0 M11 6 a6 6 0 1 1 -.1 0 M-6 -2 L6 2 M-11 10 L11 -10'],
      ['ATR VOL', '#668aff', 'M-20 0 H-10 L-5 -14 L2 14 L8 -9 L13 0 H20'],
      ['MACRO', '#4ad5ff', 'M0 -18 A18 18 0 1 0 .1 -18 M-18 0 H18 M0 -18 Q9 0 0 18 M0 -18 Q-9 0 0 18']
    ],
    signals: [
      { tag: 'READY', msg: 'Bid/Ask imbalance +28% · L2 wall support' },
      { tag: 'READY', msg: 'Funding +0.008% neutral · no crowd overheat' },
      { tag: 'BUY', msg: 'OI +4.6% on spot-led breakout' },
      { tag: 'HOLD', msg: 'Price holding +0.8σ above session VWAP' },
      { tag: 'READY', msg: '4h bullish RSI divergence confirmed' },
      { tag: 'READY', msg: 'Orderbook depth $4.2M within 0.5% spread' },
      { tag: 'BUY', msg: 'Spot CVD rising steadily across venues' },
      { tag: 'READY', msg: 'BTC beta 0.82 · clean relative strength' },
      { tag: 'HOLD', msg: 'ATR compression breakout · stop −2.4%' },
      { tag: 'READY', msg: 'NY overlap liquidity active · low slippage' }
    ],
    feed: [
      { tag: 'BUY', pair: 'BTC/USDT', detail: '8.6/10 · CVD + VWAP · −2.4% SL' },
      { tag: 'PARTIAL', pair: 'SOL/USDT', detail: 'TRIM +12% · stop to breakeven' },
      { tag: 'HOLD', pair: 'ETH/USDT', detail: 'OI delta +3.8% · funding neutral' }
    ]
  }
};

const stagesInfo = {
  START: {
    label: 'STAGE 01 · START',
    title: 'Вход на 15% свободных средств со стопом −8%',
    text: 'При открытии позиции система проверяет свежесть котировки и активирует контроль ликвидности. Если до 15-й минуты цена не достигла 1.25×, модуль Pulse оценивает приток нового спроса для продления удержания ещё на 5 минут.',
    stop: '−8% от входа',
    timer: '15 min + 5m check'
  },
  TRIM: {
    label: 'STAGE 02 · TRIM (1.25×)',
    title: 'Фиксация 20% позиции и перенос стопа не ниже входа',
    text: 'При достижении 1.25× от цены входа продаётся 20% исходного объёма. Стоп подтягивается на 20% ниже максимума (и никогда не опускается ниже цены входа), защищая накопленный результат.',
    stop: 'max(вход, −20% от пика)',
    timer: '30m без нового максимума'
  },
  RUN: {
    label: 'STAGE 03 · RUN (2.00×)',
    title: 'Полный возврат вложенной суммы в кэш',
    text: 'На 2× продаётся ровно столько, чтобы чистая выручка от всех частичных продаж полностью вернула первоначальный размер сделки. Оставшаяся часть позиции работает без риска для тела капитала.',
    stop: '−25% от пика',
    timer: 'Без таймера'
  },
  TAIL: {
    label: 'STAGE 04 · TAIL (4.00×+)',
    title: 'Захват трендовых движений без верхнего потолка',
    text: 'На 4× фиксируется половина оставшегося объёма, а финальный хвост сопровождается широким трейлинг-стопом −30% от пика и постоянным риск-контролем до полного закрытия.',
    stop: '−30% от пика + guard',
    timer: 'Без таймера и потолка'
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
if (location.protocol.startsWith('http')) {
  fetch('/api/state', { cache: 'no-store' })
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
}

// Wheel & market-mode controller.
const canvas = document.getElementById('heroWheel');
const toggleBtn = document.getElementById('wheelToggle');
const txBox = document.getElementById('transmitterBox');
const txTag = document.getElementById('txTag');
const txModule = document.getElementById('txModule');
const txMessage = document.getElementById('txMessage');
const switchBtns = [...document.querySelectorAll('.switch-opt')];

let activeMode = 'solana';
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
    if (mode === 'solana' && serverLive) {
      statusEl.textContent = (serverLive.paused ? 'PAUSED' : 'ONLINE') + ' · TESTBED SOLANA · ' + (serverLive.pools?.length || 0) + ' POOLS';
    } else {
      statusEl.textContent = preset.liveFallback;
    }
  }
  if (labelEl) labelEl.textContent = preset.statLabel;
  if (balEl) {
    balEl.className = mode === 'normal' ? 'blue' : 'green';
    balEl.innerHTML = preset.statValue + ' <small id="statModeSub">' + preset.statSub + '</small>';
  }

  renderFeed(preset.feed);
  setHud(0);
}

for (const btn of switchBtns) {
  btn.addEventListener('click', () => applyMarketMode(btn.dataset.market));
}

applyMarketMode('solana');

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
