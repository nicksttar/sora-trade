// The desk plays an offline demo. Amounts in the tape and ledger are cents.
const coins = [
  ['SNAZZO', '#19bf50', 53], ['GRUMBO', '#357bf5', 8],
  ['WIZZLE', '#f3a824', 1], ['PLONKY', '#9c50ec', 32],
  ['FUDGIE', '#f0403c', 0], ['ZAPPO', '#18aadd', 5],
  ['MUNCHO', '#14bd9d', 4], ['BLOOPY', '#ee478d', -3]
].map(([name, color, profit]) => ({ name, color, profit }));

// Session minutes, verdict, coin, size (%) or realized P&L, note, entry price.
const historyTape = [
  [120, 'SELL', 0, 1302, 'time stop 15m'],
  [113, 'BUY', 0, 50, 'whale bought $74K · holders +436', .0009809],
  [109, 'SELL', 3, 616, 'time stop 15m'],
  [106, 'BUY', 3, 55, 'KOL thread · 4 smart wallets'],
  [105, 'SELL', 3, 2872, 'sold into the pump'],
  [101, 'BLOCK', 7, 0, 'snipers hold 28%'],
  [99, 'BLOCK', 0, 0, 'top10 hold 63%'],
  [97, 'BUY', 3, 40, 'bonding curve 90% · migrating'],
  [94, 'STOP', 3, -299, 'KOL deleted post · exit'],
  [87, 'BUY', 3, 50, '3 KOLs posted · buys 78%'],
  [84, 'BLOCK', 3, 0, 'top10 hold 74%'],
  [82, 'SELL', 0, 1361, 'whales distributing · out'],
  [78, 'BLOCK', 1, 0, 'freeze authority on'],
  [75, 'BUY', 0, 45, 'breakout · vol 6×'],
  [72, 'BLOCK', 0, 0, 'freeze authority on'],
  [71, 'BLOCK', 4, 0, 'mint authority on'],
  [68, 'SELL', 6, 663, 'whales taking profit']
];
const tape = [
  historyTape[0],
  [124, 'BUY', 6, 40, 'fresh ATH · holders +308', .003483],
  [128, 'SELL', 6, 2014, 'tp hit · runner left'],
  [131, 'BUY', 5, 55, 'volume 9× · buys 84%', .001838],
  [135, 'BLOCK', 7, 0, 'dev wallet active'],
  [140, 'STOP', 5, -738, 'holders dropping · cut'],
  [144, 'BUY', 4, 50, 'fresh ATH · holders +379', .005479],
  [148, 'STOP', 4, -731, 'holders dropping · cut'],
  [150, 'BUY', 4, 40, '2 KOLs posted · buys 77%', .005125],
  [157, 'BLOCK', 0, 0, 'bundled 10% · insiders'],
  [160, 'SELL', 4, 4483, 'momentum fading · out'],
  [168, 'BUY', 2, 60, 'KOL thread · 3 smart wallets', .012903],
  [172, 'BLOCK', 7, 0, 'dev sold 21% in 4m'],
  [173, 'BLOCK', 5, 0, 'mint authority on'],
  [177, 'SELL', 2, 14907, 'tp hit · runner left'],
  [183, 'BUY', 5, 50, '2 KOLs posted · buys 72%', .001891],
  [185, 'STOP', 5, -1462, 'holders dropping · cut'],
  [189, 'BUY', 2, 40, 'bonding curve 90% · migrating', .02489],
  [192, 'BLOCK', 3, 0, 'LP unlocked'],
  [196, 'SELL', 2, 968, 'smart wallets exiting'],
  [200, 'BUY', 6, 55, 'whales +$87K in 2m', .004293],
  [205, 'PARTIAL', 6, 3263, '50% sold · runner open'],
  [211, 'SELL', 6, 2231, 'trailing stop hit'],
  [214, 'BLOCK', 3, 0, 'snipers hold 35%']
];

// One snapshot per decision. A blocked candidate leaves the current trade intact.
function buildReplay() {
  let balance = 14793, wins = 12, losses = 2, best = 2872, blocked = 12;
  let trade = { start: 113, coin: 0, entry: .0009809, size: 50, cost: 6745.5, partial: 0 };
  let holding = false;
  const profits = coins.map(c => c.profit * 100);
  return tape.map(([minute, type, coin, amount, reason, entry], index) => {
    if (type === 'BUY') {
      holding = true;
      trade = { start: minute, coin, entry, size: amount, cost: balance * amount / 100, partial: 0 };
    } else if (type === 'BLOCK') {
      blocked++;
    } else if (index > 0) {
      balance += amount;
      profits[coin] += amount;
      if (type === 'PARTIAL') {
        trade = { ...trade, size: trade.size / 2, cost: trade.cost / 2, partial: amount, partialTime: minute };
      } else {
        holding = false;
        const realized = trade.partial + amount;
        if (realized >= 0) wins++; else losses++;
        best = Math.max(best, realized);
      }
    }
    const start = index ? minute * 60 : 7405;
    const end = (tape[index + 1]?.[0] ?? (minute + 3)) * 60;
    const duration = index ? clamp((end - start) / 75, 2.4, 5) : 5;
    return {
      index, type, coin, amount, reason, start, end, duration,
      balance, wins, losses, best, blocked, holding, trade, profits: [...profits],
      consensus: [88,92,86,90,79,84,93,81,91,83][index % 10],
      rows: tape.slice(1, index + 1).reverse().concat(historyTape)
    };
  });
}
const replay = buildReplay();

// Each trade has a reproducible one-minute path. The live candle interpolates
// to the same fills used by the ledger, including a partial exit.
function priceSeries({start, entry, coin}) {
  const events = replay.filter(s => s.trade.start === start);
  const close = events.find(s => !s.holding);
  const partial = events.find(s => s.type === 'PARTIAL');
  const end = close.start / 60 - start;
  const exitRatio = 1 + close.amount / close.trade.cost;
  const knots = start === 113 ? [
    [-65,1.08],[-57,1.19],[-52,1.13],[-47,1.22],[-43,1.17],
    [-38,1.15],[-34,1.28],[-30,1.52],[-29,1.53],[-26,1.46],
    [-24,1.26],[-23,1.23],[-22,1.25],[-20,1.19],[-16,1.15],
    [-11,1.26],[-7,1.12],[-5,1.1],[-2,1.01],[0,1],[2,1.05],
    [3,1.04],[5,1.12],[7,exitRatio],[9,.00116855/entry],[10,.001153/entry],[12,1.17],[30,1.16]
  ] : [
    [-65,1.1],[-56,1.18],[-48,1.12],[-42,1.18],[-36,1.31],
    [-32,1.35],[-29,1.41],[-22,1.19],[-17,1.16],[-13,1.1],[-7,1.03],[-3,1.02],[0,1]
  ];
  if (start !== 113) {
    if (start !== 124) {
      for (let i=0; i<knots.length-1;i++) {
        const [m] = knots[i];
        knots[i][1] = 1 + Math.sin(m*.19+coin)*.09 + Math.sin(m*.084+start)*.15 + .002*m;
      }
    }
    const ratio = partial ? 1 + partial.amount / partial.trade.cost : exitRatio;
    const rise = partial ? partial.start/60-start : end;
    knots.push([Math.floor(rise*.4), 1+(ratio-1)*.24], [rise-1, 1+(ratio-1)*.84], [rise,ratio]);
    if (partial) knots.push([end-2,exitRatio+.055], [end, exitRatio]);
    knots.push([end+2,exitRatio*.986],[end+5,exitRatio*1.022],[end+20,exitRatio*1.03]);
  }
  function noise(n) { const x = Math.sin(n*76.5+start*7)*1319; return x-Math.floor(x) }
  const bars = [];
  let fast, slow;
  for (let m=-64; m<=end+17; m++) {
    const k = knots.findIndex(([minute])=>minute>=m);
    const [a,y1] = knots[k-1], [b,y2] = knots[k];
    const fuzz = m===b ? 0 : (noise(m)-.5)*(start===113 ? .029 : .045);
    const price = entry*(y1+(y2-y1)*(m-a)/(b-a)+fuzz);
    const open = bars.at(-1)?.price ?? price;
    fast = fast == null ? price : fast + .25*(price-fast);
    slow = slow == null ? price : slow + .105*(price-slow);
    bars.push({
      minute: m+start, price, open, fast, slow,
      high: Math.max(price,open) + entry*.016*noise(m+17),
      low: Math.min(price,open) - entry*.014*noise(m+41),
      volume: .08 + noise(m+22)*.37 + Math.abs(price-open)/entry*3.5
    });
  }
  return bars;
}
const paths = new Map(replay.map(s => [s.trade.start,s.trade]));
for (const [k,v] of paths) paths.set(k,priceSeries(v));

function frameAt(step, seconds) {
  const minute = Math.floor(seconds/60);
  const bars = paths.get(step.trade.start);
  const end = bars.findIndex(b => b.minute === minute);
  const live = {...bars[end]};
  const f = step.index === 0 ? (seconds-step.start)/(step.end-step.start) : seconds/60-minute;
  const delta = (bars[end+1].price-live.price)*f + live.price*.004*Math.sin(f*12)*Math.sin(f*Math.PI);
  live.price += delta;
  live.high = Math.max(live.price,live.high);
  live.low = Math.min(live.price,live.low);
  live.fast += delta*.25;
  live.slow += delta*.105;
  return [...bars.slice(end-46,end), live];
}
