import {fetchBinanceFutures} from './binance-futures.mjs';
import {pathState,scheduleFunding,settleFundingDue,unseenPath} from './accounting.mjs';

const HOUR=60*60*1000;
export const futuresPolicy=Object.freeze({
  rules:'trend-6h',initial:10000, interval:15000, freshMs:60000,
  candleMs:6*HOUR, entryWindowMs:HOUR, warmup:210,
  minScore:10, maxOpen:4, leverage:2, maxGrossExposure:2, maxPositionExposure:.75,
  riskPerTrade:.01, maxMinimumRisk:.025, minNotional:10,
  feeRate:.0005, slippage:.0002,
  stopAtr:3, trailAtr:5,
  minQuoteVolume24h:25_000_000, maxSpreadPct:.08, fundingHard:.001, maxAtrPct:13,
  colors:Object.freeze({BTCUSDT:'#f7931a',ETHUSDT:'#627eea',SOLUSDT:'#14f195',
    BNBUSDT:'#f3ba2f',XRPUSDT:'#4b84ff',DOGEUSDT:'#c3a634',ADAUSDT:'#2a7de1',LINKUSDT:'#375bd2',
    ZECUSDT:'#8b6cff',HYPEUSDT:'#39c6a5',NEARUSDT:'#00c08b',SUIUSDT:'#6fbcf0',
    AVAXUSDT:'#e84142',UNIUSDT:'#ff007a',AAVEUSDT:'#b6509e',LTCUSDT:'#345d9d'})
});

const sign=side=>side==='LONG'?1:-1;
const finite=x=>Number.isFinite(Number(x));
const money=cents=>Math.round(cents);
const closes=bars=>bars.map(b=>Number(b.close));
const volumeQuote=b=>Number(b.quoteVolume) || Number(b.close)*Number(b.volume) || 0;

function emaSeries(values,period) {
  const alpha=2/(period+1), result=[];
  for (const value of values) result.push(result.length?value*alpha+result.at(-1)*(1-alpha):value);
  return result;
}
const ema=(values,period)=>emaSeries(values,period).at(-1);

function rsi(values,period=14) {
  if (values.length<period+1) return NaN;
  let up=0,down=0;
  for (let i=values.length-period;i<values.length;i++) {
    const change=values[i]-values[i-1];
    if (change>0) up+=change; else down-=change;
  }
  if (!down) return up?100:50;
  return 100-100/(1+(up/period)/(down/period));
}

function macd(values) {
  const fast=emaSeries(values,12),slow=emaSeries(values,26);
  const line=fast.map((value,i)=>value-slow[i]);
  const signal=emaSeries(line,9);
  const hist=line.map((value,i)=>value-signal[i]);
  return {value:hist.at(-1),prior:hist.at(-2)};
}

function atr(bars,period=14) {
  if (bars.length<period+1) return NaN;
  const ranges=[];
  for (let i=bars.length-period;i<bars.length;i++) {
    const b=bars[i],prior=bars[i-1];
    ranges.push(Math.max(b.high-b.low,Math.abs(b.high-prior.close),Math.abs(b.low-prior.close)));
  }
  return ranges.reduce((sum,value)=>sum+value,0)/ranges.length;
}

function closedBars(bars,now) {
  return (bars||[]).filter(b=>!finite(b.closeTime) || Number(b.closeTime)<=now)
    .filter(b=>[b.open,b.high,b.low,b.close].every(finite));
}

// Indicators change only when a 6h candle closes; the desk scans every 15 seconds.
const indicatorCache=new WeakMap();
function trendIndicators(source,now) {
  const saved=indicatorCache.get(source);
  if (saved && now<saved.validUntil && now>=saved.from) return saved.value;
  const bars=closedBars(source,now),last=bars.at(-1);
  if (bars.length<futuresPolicy.warmup) return null;
  const c=closes(bars),recent=bars.slice(-3),prior=bars.slice(-23,-3),day=bars.slice(-24);
  const sum=(rows,key)=>rows.reduce((total,b)=>total+key(b),0);
  const recentVolume=sum(recent,volumeQuote),usual=sum(prior,volumeQuote)/prior.length*3,dayVolume=sum(day,volumeQuote);
  const a=atr(bars);
  const value={close:last.close,candleTime:Number(last.closeTime),atr:a,rsi:rsi(c),macd:macd(c),
    fast:ema(c,20),slow:ema(c,50),regime:ema(c,200),
    vwap:dayVolume>0?sum(day,b=>(b.high+b.low+b.close)/3*volumeQuote(b))/dayVolume:NaN,
    volumeRatio:usual>0?recentVolume/usual:NaN,change:last.close-bars.at(-4).close,
    takerRatio:recentVolume>0?sum(recent,b=>Number(b.takerBuyQuoteVolume)||0)/recentVolume:NaN,
    strength:Math.abs(last.close-bars.at(-21).close)/a};
  indicatorCache.set(source,{value,from:value.candleTime,validUntil:value.candleTime+futuresPolicy.candleMs});
  return value;
}

export function evaluateFuturesPair(market,now=Date.now()) {
  const empty={symbol:market?.symbol||'—',asOf:market?.asOf||0,side:'WAIT',status:'WAIT',
    reason:market?.error||'Waiting for exchange data',longScore:0,shortScore:0,checks:[],bars:[],atr:NaN,trend:0,strength:0};
  if (!market || market.error) return {...empty,reason:market?.error||empty.reason};
  const mark=Number(market.markPrice);
  // The chart also shows the forming 5m candle; signals use closed 6h candles only.
  const chartBars=closedBars(market.bars5m,Infinity).map(b=>({minute:Math.floor(b.openTime/60_000),open:b.open,high:b.high,low:b.low,
    price:b.close,volume:volumeQuote(b)}));
  const i=mark>0&&market.bars6h?trendIndicators(market.bars6h,now):null;
  if (!i) return {...empty,reason:'Insufficient closed 6h candles',bars:chartBars};
  if (now-i.candleTime>futuresPolicy.candleMs+10*60_000) return {...empty,reason:'Stale candle feed',bars:chartBars};
  const funding=Number(market.fundingRate),spread=Number(market.spreadPct),quoteVolume=Number(market.quoteVolume24h);
  const atrPct=i.atr/i.close*100,p=futuresPolicy;
  const both=ok=>({long:ok,short:ok});
  const checks=[
    {key:'TREND_6H',label:'6h trend',long:i.fast>i.slow,short:i.fast<i.slow,
      value:i.fast>i.slow?'EMA20 > EMA50':i.fast<i.slow?'EMA20 < EMA50':'EMA20 ≈ EMA50',target:'EMA20 / EMA50'},
    {key:'REGIME',label:'Long-term trend',long:i.close>i.regime,short:i.close<i.regime,
      value:i.close>i.regime?'Price above EMA200':'Price below EMA200',target:'6h close / EMA200'},
    {key:'RSI',label:'RSI 14',long:i.rsi>=55,short:i.rsi<=45,value:i.rsi.toFixed(1),target:'Long ≥55 · Short ≤45'},
    {key:'MACD',label:'MACD',long:i.macd.value>0&&i.macd.value>=i.macd.prior,short:i.macd.value<0&&i.macd.value<=i.macd.prior,
      value:i.macd.value>0?'positive':i.macd.value<0?'negative':'flat',target:'Histogram agrees and expands'},
    {key:'VWAP',label:'VWAP 6 days',long:i.close>i.vwap,short:i.close<i.vwap,
      value:i.close>i.vwap?'Price above VWAP':'Price below VWAP',target:'Direction agrees with VWAP'},
    {key:'VOLUME',label:'Relative volume',long:i.volumeRatio>=1.2&&i.change>0,short:i.volumeRatio>=1.2&&i.change<0,
      value:Number.isFinite(i.volumeRatio)?i.volumeRatio.toFixed(2)+'×':'unknown',target:'≥1.20× with direction'},
    {key:'TAKER_FLOW',label:'Taker flow',long:i.takerRatio>=.51,short:i.takerRatio<=.49,
      value:Number.isFinite(i.takerRatio)?(i.takerRatio*100).toFixed(1)+'% buys':'unknown',target:'Long ≥51% · Short ≤49%'},
    {key:'VOLATILITY',label:'Volatility guard',...both(atrPct<=p.maxAtrPct),
      value:Number.isFinite(atrPct)?atrPct.toFixed(2)+'% ATR':'unknown',target:'6h ATR ≤'+p.maxAtrPct+'%'},
    {key:'FUNDING',label:'Funding guard',long:funding<=p.fundingHard,short:funding>=-p.fundingHard,
      value:Number.isFinite(funding)?(funding*100).toFixed(4)+'%':'unknown',target:'Avoid crowded side beyond 0.10%'},
    {key:'LIQUIDITY',label:'Liquidity guard',...both(spread<=p.maxSpreadPct&&quoteVolume>=p.minQuoteVolume24h),
      value:spread.toFixed(3)+'% · $'+Math.round(quoteVolume/1e6)+'M / 24h',target:'Spread ≤0.08% · turnover ≥$25M'}
  ];
  const longScore=checks.filter(check=>check.long).length,shortScore=checks.filter(check=>check.short).length;
  const missing=[i.takerRatio,i.volumeRatio,i.vwap,i.atr,i.rsi,i.macd.value,funding,spread,quoteVolume].some(v=>!Number.isFinite(v));
  const hardReason=spread>p.maxSpreadPct?'Spread above 0.08%':quoteVolume<p.minQuoteVolume24h?'24h turnover below $25M':
    atrPct>p.maxAtrPct?'Volatility too high':'';
  const candidate=longScore>=p.minScore?'LONG':shortScore>=p.minScore?'SHORT':'WAIT';
  let side='WAIT',reason='No side passed all '+p.minScore+' checks';
  if (missing) reason='Incomplete derivatives or candle data';
  else if (hardReason) reason=hardReason;
  else if (candidate!=='WAIT' && now-i.candleTime>p.entryWindowMs)
    reason=candidate+' setup · entry window closed · next 6h close '+new Date(i.candleTime+1+p.candleMs).toISOString().slice(11,16)+' UTC';
  else if (candidate!=='WAIT') {side=candidate;reason=(side==='LONG'?'Long ':'Short ')+'10/10 on 6h close';}
  return {symbol:market.symbol,asOf:market.asOf,side,status:side==='WAIT'?hardReason&&!missing?'BLOCK':'WAIT':side,
    reason,longScore,shortScore,checks,markPrice:mark,fundingRate:funding,nextFundingTime:market.nextFundingTime,
    spreadPct:spread,quoteVolume24h:quoteVolume,atr:i.atr,atrPct,candleTime:i.candleTime,
    trend:Math.sign(i.fast-i.slow),strength:i.strength,bars:chartBars};
}

export function initialFuturesBook() {
  return {balance:futuresPolicy.initial,wins:0,losses:0,best:0,paused:false,positions:[],lastEntryCandle:{}};
}

export function futuresEquity(book) {
  let value=book.balance;
  for (const p of book.positions) value+=futuresPositionMetrics(p).unrealizedCents;
  return money(value);
}

function event(type,reason,position,now,extra={}) {
  const margin=Number(position.notional)/(Number(position.leverage)||1);
  const realized=Number(position.realized)||0;
  return {time:now,type,reason,symbol:position.symbol,side:position.side,price:position.mark,
    score:position.score,notional:position.qty*position.mark,qty:position.qty,
    leverage:position.leverage??null,initialNotional:position.notional??null,margin,
    realized,roiPct:margin>0?realized/margin:0,riskCapPct:position.riskCapPct??null,...extra};
}

function executionPrice(raw,side,opening) {
  const direction=sign(side)*(opening?1:-1);
  return raw*(1+direction*futuresPolicy.slippage);
}

export function futuresPositionMetrics(p) {
  const qty=Number(p.qty)||0,mark=Number(p.mark),entry=Number(p.entryPrice);
  const exit=executionPrice(mark,p.side,false);
  const gross=sign(p.side)*(exit-entry)*qty;
  const exitFee=exit*qty*futuresPolicy.feeRate;
  const unrealizedCents=money((gross-exitFee)*100);
  const realizedCents=Number(p.realized)||0;
  const initialNotional=Number(p.notional)||((Number(p.initialQty)||qty)*entry);
  const leverage=Math.max(1,Number(p.leverage)||1);
  const margin=initialNotional/leverage;
  const netCents=realizedCents+unrealizedCents;
  return {notional:qty*mark,margin,leverage,unrealizedCents,realizedCents,netCents,
    roiPct:margin>0?netCents/margin:0};
}

function closeQuantity(book,p,qty,rawPrice,now,type,reason,events) {
  const amount=Math.min(p.qty,qty);
  if (!(amount>0)) return false;
  const price=executionPrice(rawPrice,p.side,false);
  const gross=sign(p.side)*(price-p.entryPrice)*amount;
  const fee=price*amount*futuresPolicy.feeRate;
  const pnl=money((gross-fee)*100);
  book.balance+=pnl;
  p.realized+=pnl;
  p.qty=Math.max(0,p.qty-amount);
  p.mark=rawPrice;
  const closed=p.qty<=p.initialQty*1e-8;
  events.push(event(type,reason,p,now,{price,pnl,closed,qty:amount,notional:amount*price,realized:p.realized}));
  if (closed) {
    if (p.realized>0) book.wins++; else book.losses++;
    book.best=Math.max(book.best,p.realized);
    book.positions.splice(book.positions.indexOf(p),1);
  }
  return closed;
}

function settleFunding(book,p,market,until,price,events) {
  settleFundingDue(p,market,until,rate=>-sign(p.side)*p.qty*price*rate*100,(amount,rate,at)=>{
    book.balance+=amount;p.realized+=amount;
    events.push(event('FUNDING','Funding settlement · '+(rate*100).toFixed(4)+'%',p,at,{pnl:amount,rate}));
  });
}

// The trail moves once per 6h close, using the extreme reached since entry.
function rollTrail(p,time,signal) {
  const size=futuresPolicy.candleMs,period=Math.floor(time/size);
  if (!Number.isFinite(p.trailPeriod)) {p.trailPeriod=period;return;}
  if (period<=p.trailPeriod || !Number.isFinite(signal?.atr) || signal.candleTime+1<period*size) return;
  const distance=futuresPolicy.trailAtr*signal.atr;
  p.stopPrice=p.side==='LONG'?Math.max(p.stopPrice,p.high-distance):Math.min(p.stopPrice,p.low+distance);
  p.trailPeriod=period;
}

// `open` is null for the rest of an already started minute: then the level was crossed, not gapped over.
function hitStop(book,p,{open,high,low},at,signal,events) {
  const long=p.side==='LONG',adverse=long?low:high;
  if (adverse==null || (long?adverse>p.stopPrice:adverse<p.stopPrice)) return false;
  const fill=open==null?p.stopPrice:long?Math.min(p.stopPrice,open):Math.max(p.stopPrice,open);
  const trailed=Number.isFinite(p.initialStop)&&p.stopPrice!==p.initialStop;
  closeQuantity(book,p,p.qty,fill,at,'STOP',trailed?'ATR trailing stop':'Initial ATR stop',events);
  if (signal?.candleTime) book.lastEntryCandle[p.symbol]=signal.candleTime;
  return true;
}

function replayPath(book,p,market,signal,now,events) {
  for (const segment of unseenPath(market,p.path,now)) {
    settleFunding(book,p,market,segment.time,segment.open??p.mark,events);
    rollTrail(p,segment.time,signal);
    if (hitStop(book,p,segment,segment.time,signal,events)) return true;
    p.mark=segment.close;
    p.high=Math.max(p.high,segment.high??p.high);p.low=Math.min(p.low,segment.low??p.low);
  }
  return false;
}

function updateOpenPositions(book,evaluated,rawMarkets,now,events) {
  for (const p of [...book.positions]) {
    const market=rawMarkets.get(p.symbol), signal=evaluated.get(p.symbol);
    if (!market || market.error || !(Number(market.markPrice)>0) || now-Number(market.asOf)>futuresPolicy.freshMs) continue;
    if (replayPath(book,p,market,signal,now,events)) continue;
    p.path=pathState(market,now);
    const mark=Number(market.markPrice);p.mark=mark;
    settleFunding(book,p,market,now,mark,events);
    if (Number.isFinite(Number(market.fundingRate))) p.fundingRate=Number(market.fundingRate);
    rollTrail(p,now,signal);
    if (hitStop(book,p,{open:mark,high:mark,low:mark},now,signal,events)) continue;
    p.high=Math.max(p.high,mark);p.low=Math.min(p.low,mark);
    if (p.rules!==futuresPolicy.rules) {
      closeQuantity(book,p,p.qty,mark,now,'CLOSE','Previous strategy retired',events);
      continue;
    }
    if (signal?.trend===-sign(p.side)) closeQuantity(book,p,p.qty,mark,now,'CLOSE','6h trend reversed · EMA20/50',events);
  }
}

export function futuresUsedMargin(book) {
  return book.positions.reduce((sum,p)=>sum+p.qty*p.entryPrice/Math.max(1,Number(p.leverage)||1),0);
}

function openPosition(book,signal,market,now,events) {
  const equity=futuresEquity(book)/100;
  const used=book.positions.reduce((sum,p)=>sum+p.qty*p.mark,0);
  const available=Math.max(0,equity*futuresPolicy.maxGrossExposure-used);
  const {leverage,riskPerTrade}=futuresPolicy,distance=signal.atr*futuresPolicy.stopAtr;
  const entryPrice=executionPrice(signal.markPrice,signal.side,true);
  if (!(distance>0) || distance>=entryPrice*.4) return false;
  const plannedStop=entryPrice-sign(signal.side)*distance;
  const stopFill=executionPrice(plannedStop,signal.side,false);
  const stopLossPerUnit=Math.max(0,-sign(signal.side)*(stopFill-entryPrice))+
    entryPrice*futuresPolicy.feeRate+stopFill*futuresPolicy.feeRate;
  const stopRiskRate=stopLossPerUnit/entryPrice;
  // Isolated margin of all positions plus the entry fee must fit into equity.
  const freeMargin=Math.max(0,equity-futuresUsedMargin(book));
  const marginCap=freeMargin/(1/leverage+futuresPolicy.feeRate);
  const cap=Math.min(marginCap,available,equity*futuresPolicy.maxPositionExposure);
  let notional=Math.min(equity*riskPerTrade/stopRiskRate,cap),riskCapPct=riskPerTrade*100;
  // A small account may need the exchange-size minimum; accept it only while the stop risk stays bounded.
  if (notional<futuresPolicy.minNotional && cap>=futuresPolicy.minNotional &&
      futuresPolicy.minNotional*stopRiskRate<=equity*futuresPolicy.maxMinimumRisk) {
    notional=futuresPolicy.minNotional;riskCapPct=futuresPolicy.maxMinimumRisk*100;
  }
  if (notional<futuresPolicy.minNotional) return false;
  const price=entryPrice,qty=notional/price;
  const fee=money(notional*futuresPolicy.feeRate*100);
  book.balance-=fee;
  const stopRiskCents=money(qty*stopLossPerUnit*100),stopRiskPct=equity>0?stopRiskCents/equity:0;
  const position={symbol:signal.symbol,side:signal.side,opened:now,entryPrice:price,mark:signal.markPrice,
    qty,initialQty:qty,notional,stopPrice:plannedStop,initialStop:plannedStop,rules:futuresPolicy.rules,
    trailPeriod:Math.floor(now/futuresPolicy.candleMs),high:signal.markPrice,low:signal.markPrice,realized:-fee,
    score:signal.side==='LONG'?signal.longScore:signal.shortScore,
    leverage,riskCapPct,stopRiskPct,atr:signal.atr,nextFundingTime:scheduleFunding(market,0,now),
    fundingRate:Number(market.fundingRate),path:pathState(market,now)};
  book.positions.push(position);
  book.lastEntryCandle[signal.symbol]=signal.candleTime;
  events.push(event(signal.side,'6h trend '+position.score+'/10 · stop risk '+stopRiskPct.toFixed(2)+'% · '+leverage+'× paper',position,now,
    {price,entryFee:fee,stopPrice:position.stopPrice,stopRiskCents,stopRiskPct}));
  return true;
}

export function processFuturesMarkets(book,markets,now=Date.now()) {
  const rows=Array.isArray(markets)?markets:[];
  const evaluated=rows.map(m=>evaluateFuturesPair(m,now));
  const bySymbol=new Map(evaluated.map(row=>[row.symbol,row]));
  const rawBySymbol=new Map(rows.map(row=>[row.symbol,row]));
  const events=[];
  updateOpenPositions(book,bySymbol,rawBySymbol,now,events);
  if (!book.paused) {
    const candidates=evaluated.filter(row=>row.side==='LONG'||row.side==='SHORT')
      .sort((a,b)=>b.strength-a.strength);
    for (const signal of candidates) {
      if (book.positions.length>=futuresPolicy.maxOpen) break;
      if (book.positions.some(p=>p.symbol===signal.symbol)) continue;
      if (book.lastEntryCandle[signal.symbol]===signal.candleTime) continue;
      const market=rawBySymbol.get(signal.symbol);
      if (!market || now-Number(market.asOf)>futuresPolicy.freshMs) continue;
      if (!openPosition(book,signal,market,now,events)) continue;
    }
  }
  const best=evaluated.slice().sort((a,b)=>Math.max(b.longScore,b.shortScore)-Math.max(a.longScore,a.shortScore))[0]||null;
  const positionEvent=events.findLast(item=>item.type!=='FUNDING');
  return {evaluated,events,focus:positionEvent?.symbol||book.positions[0]?.symbol||best?.symbol||rows[0]?.symbol||null,
    type:book.paused?'PAUSED':positionEvent?positionEvent.type:book.positions.length?'HOLD':best?.side||'WAIT',
    reason:book.paused?'Normal paper paused':positionEvent?positionEvent.reason:book.positions.length?'Holding open paper position':best?.reason||'No exchange markets',
    asOf:now,warnings:rows.filter(row=>row.error).map(row=>row.symbol+' · '+row.error)};
}

export function createFuturesDesk(db,source=(now)=>fetchBinanceFutures(globalThis.fetch,now),clock=Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS normal_account (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS normal_trades (seq INTEGER PRIMARY KEY, body TEXT NOT NULL);`);
  const saved=db.prepare('SELECT body FROM normal_account WHERE id=1').get();
  let book=saved?JSON.parse(saved.body):initialFuturesBook();
  if (!saved) db.prepare('INSERT INTO normal_account(id,body) VALUES(1,?)').run(JSON.stringify(book));
  const update=db.prepare('UPDATE normal_account SET body=? WHERE id=1');
  const insert=db.prepare('INSERT INTO normal_trades(body) VALUES(?)');
  const recent=db.prepare('SELECT body FROM normal_trades ORDER BY seq DESC LIMIT 100');
  let view={asOf:0,source:'Binance USDⓈ-M public market data',markets:[],evaluated:[],focus:null,
    type:'WAIT',reason:'Waiting for Normal scan',warnings:[]},scanning=false;

  function commit(candidate,events=[]) {
    db.exec('BEGIN IMMEDIATE');
    try {
      update.run(JSON.stringify(candidate));
      for (const row of events) insert.run(JSON.stringify(row));
      db.exec('COMMIT');book=candidate;
    } catch (error) { db.exec('ROLLBACK');throw error; }
  }
  function state() {
    const focus=view.evaluated.find(row=>row.symbol===view.focus)||null;
    const markets=view.markets.map(({symbol,markPrice,fundingRate,nextFundingTime,quoteVolume24h,
      bid,ask,spreadPct,asOf,error})=>({symbol,markPrice,fundingRate,nextFundingTime,quoteVolume24h,bid,ask,spreadPct,asOf,error}));
    const positionMetrics=Object.fromEntries(book.positions.map(position=>[
      position.symbol,futuresPositionMetrics(position)
    ]));
    return {...view,markets,scanning,paused:book.paused,book:structuredClone(book),positionMetrics,equity:futuresEquity(book),
      usedMargin:Math.round(futuresUsedMargin(book)*100),
      policy:futuresPolicy,focus:focus?.symbol||view.focus,signal:focus,
      trades:recent.all().map(row=>JSON.parse(row.body))};
  }
  // Keep asOf at the last good snapshot so stale prices never look fresh.
  function fail(error) {
    view={...view,type:'WAIT',reason:'Binance feed unavailable',error:error.message,warnings:[error.message]};
  }
  async function scan(snapshot) {
    if (scanning) return;
    scanning=true;
    try {
      const response=snapshot||await source(clock());
      const now=clock(),candidate=structuredClone(book);
      const result=processFuturesMarkets(candidate,response.markets,now);
      commit(candidate,result.events);
      view={...result,source:response.source||'Binance USDⓈ-M public market data',
        markets:response.markets,evaluated:result.evaluated,warnings:[...(response.warnings||[]),...result.warnings]};
    } catch (error) {
      fail(error);
    } finally {scanning=false;}
  }
  return {state,scan,fail,scanning:()=>scanning,
    pause(value) {commit({...book,paused:value});view={...view,type:value?'PAUSED':'WAIT',reason:value?'Normal paper paused':'Next Normal scan pending'};},
    history:()=>db.prepare('SELECT body FROM normal_trades ORDER BY seq DESC').all().map(row=>JSON.parse(row.body))};
}
