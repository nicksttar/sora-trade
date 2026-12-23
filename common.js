const agents = [
  ['WHALES', '#5ffff8', '6 buys /2m'],
  ['KOL', '#bf72ff', '3 posts /15m'],
  ['MOMENTUM', '#e3fa55', 'rsi 63'],
  ['BREAKOUT', '#ff8844', 'fresh ATH'],
  ['SNIPERS', '#ffbd51', 'top 10 hold 18%'],
  ['SAFETY', '#ff2d50', 'LP locked'],
  ['SCANNER', '#ff396f', 'mint disabled'],
  ['CONTRACT', '#55f4d0', 'no freeze auth'],
  ['VOLUME', '#668aff', '5m +6.7×'],
  ['HOLDERS', '#4ad5ff', '+436 /5m']
];

const normalWarriors = [
  ['15M TREND', '#5ffff8', 'EMA20 / EMA50', 'M-16 14 H16 M-16 6 H6 M-16 -2 H12 M-16 -10 H-2 M-16 -18 H14'],
  ['5M TREND', '#bf72ff', 'EMA9 / EMA21', 'M0 -18 V18 M-16 -6 H16 M-14 -6 L-20 8 H-8 Z M14 -6 L8 8 H20 Z'],
  ['RSI 14', '#e3fa55', 'Momentum threshold', 'M-16 10 A18 18 0 1 1 16 10 M-9 4 A10 10 0 1 1 9 4 M0 -16 V4 M-4 -10 L0 -16 L4 -10'],
  ['MACD', '#ff8844', 'Direction and slope', 'M-20 8 Q-8 -12 0 0 T20 -8 M-20 -12 L20 -12 M-20 14 L20 14'],
  ['VWAP 2H', '#ffbd51', 'Price location', 'M-20 8 L-10 -6 L-2 4 L8 -14 L18 -2 M-18 -14 H18'],
  ['REL VOLUME', '#59df7d', 'Volume confirmation', 'M0 -20 L17 -12 V3 Q16 15 0 21 Q-16 15 -17 3 V-12 Z M-9 2 H9 M-9 8 H5'],
  ['TAKER FLOW', '#ff396f', 'Buy / sell ratio', 'M-12 14 L-12 -8 L-18 -2 M-12 -8 L-6 -2 M4 -12 V12 L10 6 M4 12 L-2 6 M16 -14 V14'],
  ['OPEN INTEREST', '#55f4d0', 'Change confirmation', 'M-11 -6 a6 6 0 1 1 -.1 0 M11 6 a6 6 0 1 1 -.1 0 M-6 -2 L6 2 M-11 10 L11 -10'],
  ['FUNDING', '#668aff', 'Crowding filter', 'M-20 0 H-10 L-5 -14 L2 14 L8 -9 L13 0 H20'],
  ['SPREAD + TURNOVER', '#4ad5ff', 'Execution quality', 'M0 -18 A18 18 0 1 0 .1 -18 M-18 0 H18 M0 -18 Q9 0 0 18 M0 -18 Q-9 0 0 18']
];

const normalCoins = [
  { id: 'btc', name: 'BTC', color: '#f7931a', profit: 34, change: 2.4, entry: 95840 },
  { id: 'eth', name: 'ETH', color: '#627eea', profit: 19, change: 3.1, entry: 3392 },
  { id: 'sol', name: 'SOL', color: '#14f195', profit: 27, change: 5.7, entry: 192.4 },
  { id: 'bnb', name: 'BNB', color: '#f3ba2f', profit: 11, change: 1.3, entry: 688.5 },
  { id: 'xrp', name: 'XRP', color: '#4b84ff', profit: 8, change: 1.1, entry: 2.1 },
  { id: 'doge', name: 'DOGE', color: '#c3a634', profit: -3, change: -0.5, entry: 0.18 },
  { id: 'ada', name: 'ADA', color: '#2a7de1', profit: 5, change: 0.8, entry: 0.72 },
  { id: 'link', name: 'LINK', color: '#375bd2', profit: 16, change: 4.2, entry: 24.8 },
  { id: 'zec', name: 'ZEC', color: '#8b6cff', profit: -4, change: -0.9, entry: 48 },
  { id: 'hype', name: 'HYPE', color: '#39c6a5', profit: 12, change: 1.8, entry: 28 },
  { id: 'near', name: 'NEAR', color: '#00c08b', profit: 4, change: 0.6, entry: 5.2 },
  { id: 'sui', name: 'SUI', color: '#6fbcf0', profit: 22, change: 6.8, entry: 3.1 },
  { id: 'avax', name: 'AVAX', color: '#e84142', profit: -4, change: -0.9, entry: 41.2 },
  { id: 'uni', name: 'UNI', color: '#ff007a', profit: 6, change: 1.2, entry: 9.4 },
  { id: 'aave', name: 'AAVE', color: '#b6509e', profit: 9, change: 1.6, entry: 190 },
  { id: 'ltc', name: 'LTC', color: '#345d9d', profit: 3, change: 0.4, entry: 92 }
];

function buildNormalBars(base, minutesNow, count = 47) {
  const bars = [];
  let fast, slow, price = base * .988;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * .28 + base) * .0024 + Math.cos(i * .63) * .0014 + .00045;
    const open = price;
    price = open * (1 + wave);
    fast = fast == null ? price : fast + .25 * (price - fast);
    slow = slow == null ? price : slow + .105 * (price - slow);
    bars.push({
      minute: minutesNow - (count - 1 - i),
      open,
      price,
      high: Math.max(open, price) * 1.0014,
      low: Math.min(open, price) * .9987,
      volume: 120 + Math.abs(wave) * 45000 + (i % 5) * 35,
      fast,
      slow
    });
  }
  return bars;
}

const two = n => String(n).padStart(2, '0');
const timeOf = m => two(Math.floor(m / 60)) + ':' + two(m % 60);
const dollars = cents => '$' + (Math.abs(cents) / 100).toFixed(2);
const signed = cents => (cents < 0 ? '−' : '+') + dollars(cents);
const clamp = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));
const ease = t => t * t * (3 - 2 * t);
const point = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
const TAU = 2 * Math.PI;
function prepareCanvas(canvas) {
  const scale = clamp(window.devicePixelRatio || 1, 1, 3);
  const { width, height } = canvas.getBoundingClientRect();
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  return { ctx, width, height };
}
