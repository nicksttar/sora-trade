import {fetchBinanceFutures} from './binance-futures.mjs';

export const futuresPolicy=Object.freeze({
  initial:5000, interval:15000, freshMs:60000,
  minScore:7, maxOpen:2, riskPerTrade:.005, minLeverage:2, maxLeverage:5, maxGrossExposure:5,
  feeRate:.0005, slippage:.0002, minNotional:10,
  stopAtr:1.5, targetR:1, secondTargetR:2, trailAtr:2, trailAfterSecondR:1.5, maxHoldMs:24*60*60*1000,
  minQuoteVolume24h:25_000_000, maxSpreadPct:.08,
  fundingComfort:.0005, fundingHard:.001,
  minAtrPct:.2, maxAtrPct:3,
  colors:Object.freeze({BTCUSDT:'#f7931a',ETHUSDT:'#627eea',SOLUSDT:'#14f195',
    BNBUSDT:'#f3ba2f',XRPUSDT:'#4b84ff',DOGEUSDT:'#c3a634',ADAUSDT:'#2a7de1',LINKUSDT:'#375bd2',
    ZECUSDT:'#8b6cff',HYPEUSDT:'#39c6a5',NEARUSDT:'#00c08b',SUIUSDT:'#6fbcf0',
    AVAXUSDT:'#e84142',UNIUSDT:'#ff007a',AAVEUSDT:'#b6509e',LTCUSDT:'#345d9d'})
});

export function leverageForScore(score) {
  return Math.max(futuresPolicy.minLeverage,Math.min(futuresPolicy.maxLeverage,
    futuresPolicy.minLeverage+Number(score)-futuresPolicy.minScore));
}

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

export function evaluateFuturesPair(market,now=Date.now()) {
  const empty={symbol:market?.symbol||'—',asOf:market?.asOf||0,side:'WAIT',status:'WAIT',
    reason:market?.error||'Waiting for exchange data',longScore:0,shortScore:0,checks:[],bars:[],atr:NaN};
  if (!market || market.error) return {...empty,reason:market?.error||empty.reason};
  const five=closedBars(market.bars5m,now),fifteen=closedBars(market.bars15m,now);
  const mark=Number(market.markPrice);
  if (five.length<35 || fifteen.length<55 || !(mark>0)) return {...empty,reason:'Insufficient closed candles'};
  const last5=five.at(-1),last15=fifteen.at(-1);
  if (now-Number(last5.closeTime)>6*60_000 || now-Number(last15.closeTime)>18*60_000)
    return {...empty,asOf:market.asOf,reason:'Stale candle feed',bars:five};
  const c5=closes(five),c15=closes(fifteen),a=atr(five),r=rsi(c5);
  const mac=macd(c5),fast5=ema(c5,9),slow5=ema(c5,21),fast15=ema(c15,20),slow15=ema(c15,50);
  const recent=five.slice(-3),prior=five.slice(-23,-3);
  const recentVolume=recent.reduce((s,b)=>s+volumeQuote(b),0);
  const averageThree=prior.reduce((s,b)=>s+volumeQuote(b),0)/Math.max(prior.length/3,1);
  const volumeRatio=averageThree>0?recentVolume/averageThree:0;
  const takerTotal=recent.reduce((s,b)=>s+volumeQuote(b),0);
  const takerBuy=recent.reduce((s,b)=>s+(Number(b.takerBuyQuoteVolume)||0),0);
  const takerRatio=takerTotal>0?takerBuy/takerTotal:NaN;
  const vwapBars=five.slice(-24);
  const vwapDen=vwapBars.reduce((s,b)=>s+volumeQuote(b),0);
  const vwap=vwapDen?vwapBars.reduce((s,b)=>s+((b.high+b.low+b.close)/3)*volumeQuote(b),0)/vwapDen:NaN;
  const shortReturn=(last5.close/five.at(-4).close-1)*100;
  const oi=(market.openInterest||[]).filter(o=>Number(o.value)>0).sort((a,b)=>a.time-b.time);
  const oiChange=oi.length>=2?(oi.at(-1).value/oi[0].value-1)*100:NaN;
  const funding=Number(market.fundingRate);
  const spread=Number(market.spreadPct),quoteVolume=Number(market.quoteVolume24h);
  const atrPct=a/mark*100;
  const checks=[
    {key:'TREND_15M',label:'15m trend',long:fast15>slow15,short:fast15<slow15,
      value:fast15>slow15?'EMA20 > EMA50':fast15<slow15?'EMA20 < EMA50':'EMA20 ≈ EMA50',target:'EMA20 / EMA50'},
    {key:'TREND_5M',label:'5m trend',long:fast5>slow5,short:fast5<slow5,
      value:fast5>slow5?'EMA9 > EMA21':fast5<slow5?'EMA9 < EMA21':'EMA9 ≈ EMA21',target:'EMA9 / EMA21'},
    {key:'RSI',label:'RSI 14',long:r>=55,short:r<=45,value:r.toFixed(1),target:'Long ≥55 · Short ≤45'},
    {key:'MACD',label:'MACD',long:mac.value>0&&mac.value>=mac.prior,short:mac.value<0&&mac.value<=mac.prior,
      value:mac.value>0?'positive':mac.value<0?'negative':'flat',target:'Histogram agrees and expands'},
    {key:'VWAP',label:'VWAP 2h',long:mark>vwap,short:mark<vwap,
      value:mark>vwap?'Price above VWAP':'Price below VWAP',target:'Direction agrees with VWAP'},
    {key:'VOLUME',label:'Relative volume',long:volumeRatio>=1.2&&shortReturn>0,
      short:volumeRatio>=1.2&&shortReturn<0,value:volumeRatio.toFixed(2)+'×',target:'≥1.20× with direction'},
    {key:'TAKER_FLOW',label:'Taker flow',long:takerRatio>=.55,short:takerRatio<=.45,
      value:Number.isFinite(takerRatio)?(takerRatio*100).toFixed(1)+'% buys':'unknown',target:'Long ≥55% · Short ≤45%'},
    {key:'OPEN_INTEREST',label:'Open interest',long:oiChange>=.15&&shortReturn>0,
      short:oiChange>=.15&&shortReturn<0,value:Number.isFinite(oiChange)?(oiChange>=0?'+':'')+oiChange.toFixed(2)+'%':'unknown',
      target:'OI +0.15% with price direction'},
    {key:'FUNDING',label:'Funding crowding',long:funding<=futuresPolicy.fundingComfort,
      short:funding>=-futuresPolicy.fundingComfort,
      value:Number.isFinite(funding)?(funding*100).toFixed(4)+'% / 8h':'unknown',target:'Avoid crowded side'},
    {key:'LIQUIDITY',label:'Spread + turnover',long:spread<=futuresPolicy.maxSpreadPct&&quoteVolume>=futuresPolicy.minQuoteVolume24h,
      short:spread<=futuresPolicy.maxSpreadPct&&quoteVolume>=futuresPolicy.minQuoteVolume24h,
      value:spread.toFixed(3)+'% · $'+Math.round(quoteVolume/1e6)+'M / 24h',
      target:'Spread ≤0.08% · turnover ≥$25M'}
  ];
  const longScore=checks.filter(check=>check.long).length;
  const shortScore=checks.filter(check=>check.short).length;
  const hardReason=spread>futuresPolicy.maxSpreadPct?'Spread above 0.08%':
    quoteVolume<futuresPolicy.minQuoteVolume24h?'24h turnover below $25M':
    atrPct<futuresPolicy.minAtrPct?'Volatility too low':
    atrPct>futuresPolicy.maxAtrPct?'Volatility too high':'';
  const missing=[takerRatio,oiChange,funding,spread,quoteVolume,a,r,vwap,mac.value].some(value=>!Number.isFinite(value));
  let side='WAIT',reason='No side reached '+futuresPolicy.minScore+'/10';
  if (missing) reason='Incomplete derivatives or candle data';
  else if (hardReason) reason=hardReason;
  else if (longScore>=futuresPolicy.minScore && longScore>shortScore && funding>futuresPolicy.fundingHard)
    reason='Funding crowded long';
  else if (shortScore>=futuresPolicy.minScore && shortScore>longScore && funding< -futuresPolicy.fundingHard)
    reason='Funding crowded short';
  else if (longScore>=futuresPolicy.minScore && longScore>shortScore) {
    side='LONG';reason='Long '+longScore+'/10';
  } else if (shortScore>=futuresPolicy.minScore && shortScore>longScore) {
    side='SHORT';reason='Short '+shortScore+'/10';
  }
  const blocked=!!hardReason||reason.startsWith('Funding crowded');
  return {symbol:market.symbol,asOf:market.asOf,side,status:side==='WAIT'?blocked?'BLOCK':'WAIT':side,
    reason,longScore,shortScore,checks,markPrice:mark,fundingRate:funding,nextFundingTime:market.nextFundingTime,
    spreadPct:spread,quoteVolume24h:quoteVolume,atr:a,atrPct,candleTime:last5.closeTime,
    bars:five.map(b=>({minute:Math.floor(b.openTime/60_000),open:b.open,high:b.high,low:b.low,
      price:b.close,volume:volumeQuote(b)}))};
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

function breakEvenStop(p) {
  const fee=futuresPolicy.feeRate,slippage=futuresPolicy.slippage,direction=sign(p.side);
  const exitFill=p.side==='LONG'
    ? p.entryPrice*(1+fee)/(1-fee)
    : p.entryPrice*(1-fee)/(1+fee);
  return exitFill/(1-direction*slippage);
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

function settleFunding(book,p,market,now,events) {
  const rate=Number(market.fundingRate), next=Number(p.nextFundingTime);
  if (!Number.isFinite(rate) || !(next>0) || now<next) return;
  const amount=money(-sign(p.side)*p.qty*p.mark*rate*100);
  if (amount) {
    book.balance+=amount;p.realized+=amount;
    events.push(event('FUNDING','Funding settlement · '+(rate*100).toFixed(4)+'%',p,now,{pnl:amount,rate}));
  }
  const periods=Math.floor((now-next)/(8*60*60*1000))+1;
  p.nextFundingTime=next+periods*8*60*60*1000;
}

function updateOpenPositions(book,evaluated,rawMarkets,now,events) {
  for (const p of [...book.positions]) {
    const market=rawMarkets.get(p.symbol), signal=evaluated.get(p.symbol);
    if (!market || market.error || !(Number(market.markPrice)>0) || now-Number(market.asOf)>futuresPolicy.freshMs) continue;
    if (!Number.isFinite(p.target2)) {
      const oneR=Math.abs(Number(p.target1)-Number(p.entryPrice));
      p.target2=p.entryPrice+sign(p.side)*oneR*futuresPolicy.secondTargetR/futuresPolicy.targetR;
    }
    p.scaled2=!!p.scaled2;
    const mark=Number(market.markPrice);p.mark=mark;p.high=Math.max(p.high,mark);p.low=Math.min(p.low,mark);
    settleFunding(book,p,market,now,events);
    if (p.partial && Number.isFinite(signal?.atr)) {
      const trailAtr=p.scaled2?futuresPolicy.trailAfterSecondR:futuresPolicy.trailAtr;
      const trail=p.side==='LONG'?p.high-trailAtr*signal.atr:p.low+trailAtr*signal.atr;
      p.stopPrice=p.side==='LONG'?Math.max(p.stopPrice,trail):Math.min(p.stopPrice,trail);
    }
    const stopped=p.side==='LONG'?mark<=p.stopPrice:mark>=p.stopPrice;
    if (stopped) {
      closeQuantity(book,p,p.qty,mark,now,'STOP',p.partial?'ATR trailing stop':'Initial ATR stop',events);
      continue;
    }
    const reachedFirst=p.side==='LONG'?mark>=p.target1:mark<=p.target1;
    const reachedSecond=p.side==='LONG'?mark>=p.target2:mark<=p.target2;
    if (!p.partial && reachedFirst) {
      const closed=closeQuantity(book,p,p.qty*.5,mark,now,'PARTIAL','1R · 50% closed',events);
      if (closed) continue;
      p.partial=true;
      const protectedStop=breakEvenStop(p);
      p.stopPrice=p.side==='LONG'?Math.max(p.stopPrice,protectedStop):Math.min(p.stopPrice,protectedStop);
      if (!reachedSecond) continue;
    }
    if (p.partial && !p.scaled2 && reachedSecond) {
      const closed=closeQuantity(book,p,p.qty*.5,mark,now,'PARTIAL','2R · 50% of remainder closed',events);
      if (!closed) {
        p.scaled2=true;
        p.stopPrice=p.side==='LONG'?Math.max(p.stopPrice,p.target1):Math.min(p.stopPrice,p.target1);
      }
      continue;
    }
    if (signal && signal.side!==p.side && (p.side==='LONG'?signal.shortScore:signal.longScore)>=futuresPolicy.minScore) {
      closeQuantity(book,p,p.qty,mark,now,'CLOSE','Opposite signal '+(p.side==='LONG'?signal.shortScore:signal.longScore)+'/10',events);
      continue;
    }
    if (now-p.opened>=futuresPolicy.maxHoldMs) {
      closeQuantity(book,p,p.qty,mark,now,'CLOSE','24h time limit',events);
    }
  }
}

function openPosition(book,signal,market,now,events) {
  const equity=futuresEquity(book)/100;
  const used=book.positions.reduce((sum,p)=>sum+p.qty*p.mark,0);
  const available=Math.max(0,equity*futuresPolicy.maxGrossExposure-used);
  const distance=Math.max(signal.atr*futuresPolicy.stopAtr,signal.markPrice*.0015);
  const score=signal.side==='LONG'?signal.longScore:signal.shortScore;
  const leverage=leverageForScore(score),riskCapPct=futuresPolicy.riskPerTrade*leverage*100;
  const riskBudget=equity*futuresPolicy.riskPerTrade*leverage;
  const entryPrice=executionPrice(signal.markPrice,signal.side,true);
  const plannedStop=entryPrice-sign(signal.side)*distance;
  const stopFill=executionPrice(plannedStop,signal.side,false);
  const stopLossPerUnit=Math.max(0,-sign(signal.side)*(stopFill-entryPrice))+
    entryPrice*futuresPolicy.feeRate+stopFill*futuresPolicy.feeRate;
  const stopRiskRate=stopLossPerUnit/entryPrice;
  if (!(stopRiskRate>0) || !Number.isFinite(stopRiskRate)) return false;
  const notional=Math.min(riskBudget/stopRiskRate,equity*leverage,available);
  if (notional<futuresPolicy.minNotional) return false;
  const price=entryPrice,qty=notional/price;
  const fee=money(notional*futuresPolicy.feeRate*100);
  book.balance-=fee;
  const stopDistance=distance;
  const stopRiskCents=money(qty*stopLossPerUnit*100),stopRiskPct=equity>0?stopRiskCents/equity:0;
  const position={symbol:signal.symbol,side:signal.side,opened:now,entryPrice:price,mark:signal.markPrice,
    qty,initialQty:qty,notional,stopPrice:price-sign(signal.side)*stopDistance,
    target1:price+sign(signal.side)*stopDistance*futuresPolicy.targetR,
    target2:price+sign(signal.side)*stopDistance*futuresPolicy.secondTargetR,
    high:signal.markPrice,low:signal.markPrice,partial:false,scaled2:false,realized:-fee,
    score:signal.side==='LONG'?signal.longScore:signal.shortScore,
    leverage,riskCapPct,stopRiskPct,atr:signal.atr,nextFundingTime:Number(market.nextFundingTime)||0};
  book.positions.push(position);
  book.lastEntryCandle[signal.symbol]=signal.candleTime;
  events.push(event(signal.side,'10-factor score '+position.score+'/10 · stop risk '+stopRiskPct.toFixed(2)+'% · '+leverage+'× paper',position,now,
    {price,entryFee:fee,stopPrice:position.stopPrice,target1:position.target1,stopRiskCents,stopRiskPct}));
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
      .sort((a,b)=>Math.max(b.longScore,b.shortScore)-Math.max(a.longScore,a.shortScore));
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
      policy:futuresPolicy,focus:focus?.symbol||view.focus,signal:focus,
      trades:recent.all().map(row=>JSON.parse(row.body))};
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
      view={...view,asOf:clock(),type:'WAIT',reason:'Binance feed unavailable',error:error.message,
        warnings:[error.message]};
    } finally {scanning=false;}
  }
  return {state,scan,scanning:()=>scanning,
    pause(value) {commit({...book,paused:value});view={...view,type:value?'PAUSED':'WAIT',reason:value?'Normal paper paused':'Next Normal scan pending'};},
    history:()=>db.prepare('SELECT body FROM normal_trades ORDER BY seq DESC').all().map(row=>JSON.parse(row.body))};
}
