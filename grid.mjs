import {fetchBinanceFutures} from './binance-futures.mjs';
import {futuresPolicy} from './futures.mjs';
import {pathState,scheduleFunding,settleFundingDue,unseenPath} from './accounting.mjs';

export const gridPolicy=Object.freeze({
  // Loses before costs in every backtest, so it opens no new grids. Running grids finish by their rules.
  newGrids:false,
  marketType:'Binance USDⓈ-M perpetual futures',
  initial:futuresPolicy.initial,interval:futuresPolicy.interval,freshMs:futuresPolicy.freshMs,
  leverage:2,maxActiveGrids:2,maxLayersPerGrid:2,maxGrossExposure:2,
  feeRate:futuresPolicy.feeRate,slippage:futuresPolicy.slippage,minNotional:futuresPolicy.minNotional,
  rangeBars:24,minRangePct:1.6,maxRangePct:12,maxAdx:22,minStepPct:.4,
  minQuoteVolume24h:futuresPolicy.minQuoteVolume24h,maxSpreadPct:futuresPolicy.maxSpreadPct,
  fundingHard:futuresPolicy.fundingHard,cooldownMs:60*60*1000
});

const sign=side=>side==='LONG'?1:-1;
const money=cents=>Math.round(cents);
const finite=x=>Number.isFinite(Number(x));

function closedBars(bars,now) {
  return (bars||[]).filter(row=>finite(row.closeTime)&&Number(row.closeTime)<=now)
    .filter(row=>[row.open,row.high,row.low,row.close].every(finite));
}

function adx14(bars) {
  if (bars.length<29) return NaN;
  const tr=Array(bars.length).fill(0),plusDm=Array(bars.length).fill(0),minusDm=Array(bars.length).fill(0);
  for (let i=1;i<bars.length;i++) {
    const current=bars[i],prior=bars[i-1],up=current.high-prior.high,down=prior.low-current.low;
    tr[i]=Math.max(current.high-current.low,Math.abs(current.high-prior.close),Math.abs(current.low-prior.close));
    if (up>down&&up>0) plusDm[i]=up;
    if (down>up&&down>0) minusDm[i]=down;
  }
  let smoothTr=0,smoothPlus=0,smoothMinus=0;
  for (let i=1;i<=14;i++) {smoothTr+=tr[i];smoothPlus+=plusDm[i];smoothMinus+=minusDm[i];}
  if (!(smoothTr>0)) return 0;
  const dx=[];
  for (let i=14;i<bars.length;i++) {
    if (i>14) {
      smoothTr=smoothTr-smoothTr/14+tr[i];
      smoothPlus=smoothPlus-smoothPlus/14+plusDm[i];
      smoothMinus=smoothMinus-smoothMinus/14+minusDm[i];
    }
    const plus=100*smoothPlus/smoothTr,minus=100*smoothMinus/smoothTr;
    dx.push(100*Math.abs(plus-minus)/(plus+minus||1));
  }
  return dx.slice(-14).reduce((sum,value)=>sum+value,0)/Math.min(dx.length,14);
}

export function evaluateGridPair(market,now=Date.now()) {
  const empty={symbol:market?.symbol||'—',asOf:market?.asOf||0,status:'WAIT',reason:'Waiting for market data'};
  if (!market||market.error) return {...empty,reason:market?.error||empty.reason};
  if (!(Number(market.markPrice)>0)||!finite(market.asOf)||now-Number(market.asOf)>gridPolicy.freshMs)
    return {...empty,reason:'Stale or missing mark price'};
  const bars=closedBars(market.bars15m,now);
  if (bars.length<Math.max(gridPolicy.rangeBars,29)) return {...empty,reason:'Insufficient closed 15m candles'};
  const range=bars.slice(-gridPolicy.rangeBars),lower=Math.min(...range.map(row=>Number(row.low))),
    upper=Math.max(...range.map(row=>Number(row.high))),mark=Number(market.markPrice);
  const width=upper-lower,widthPct=width/mark*100,adx=adx14(bars),locationPct=width>0?(mark-lower)/width*100:NaN;
  const spread=Number(market.spreadPct),turnover=Number(market.quoteVolume24h),funding=Number(market.fundingRate);
  let status='WAIT',reason='No stable range';
  if (!Number.isFinite(adx)||!Number.isFinite(widthPct)||!Number.isFinite(locationPct)||
      ![spread,turnover,funding].every(Number.isFinite)) reason='Incomplete grid market data';
  else if (spread>gridPolicy.maxSpreadPct) {status='BLOCK';reason='Spread above 0.08%';}
  else if (turnover<gridPolicy.minQuoteVolume24h) {status='BLOCK';reason='24h turnover below $25M';}
  else if (Math.abs(funding)>gridPolicy.fundingHard) {status='BLOCK';reason='Funding exceeds 0.10% / 8h';}
  else if (widthPct<gridPolicy.minRangePct) reason='Range below 1.6%';
  else if (widthPct>gridPolicy.maxRangePct) reason='Range above 12%';
  else if (adx>gridPolicy.maxAdx) reason='Trend too strong for neutral grid';
  else if (locationPct<15||locationPct>85) reason='Price too close to range edge';
  else {status='READY';reason='Range regime · ADX '+adx.toFixed(1);}
  const levelCount=Math.min(12,Math.max(4,Math.floor(widthPct/gridPolicy.minStepPct)));
  const step=width/levelCount,stepPct=step/mark*100;
  return {symbol:market.symbol,asOf:market.asOf,status,reason,markPrice:mark,lower,upper,
    rangePct:widthPct,adx,locationPct,levelCount,step,stepPct,spreadPct:spread,
    quoteVolume24h:turnover,fundingRate:funding};
}

export function initialGridBook() {
  return {balance:gridPolicy.initial,wins:0,losses:0,best:0,paused:false,grids:[],cooldowns:{}};
}

function executionPrice(raw,side,opening) {
  return raw*(1+sign(side)*(opening?1:-1)*gridPolicy.slippage);
}

function lotMetrics(lot,mark) {
  const qty=Number(lot.qty)||0,exit=executionPrice(mark,lot.side,false);
  const unrealizedCents=money((sign(lot.side)*(exit-lot.entryPrice)*qty-exit*qty*gridPolicy.feeRate)*100);
  const netCents=(Number(lot.realized)||0)+unrealizedCents;
  const margin=Number(lot.notional)/gridPolicy.leverage;
  return {unrealizedCents,netCents,margin,roiPct:margin>0?netCents/margin:0};
}

export function gridEquity(book) {
  let equity=book.balance;
  for (const grid of book.grids) for (const lot of grid.lots) {
    equity+=lotMetrics(lot,grid.lastMark).unrealizedCents;
  }
  return money(equity);
}

function event(type,reason,grid,lot,now,extra={}) {
  const margin=lot?Number(lot.notional)/gridPolicy.leverage:0;
  const realized=Number(lot?.realized)||0;
  return {time:now,type,reason,symbol:grid.symbol,side:lot?.side||null,price:lot?.entryPrice||grid.lastMark,
    qty:lot?.qty||0,notional:lot?lot.qty*grid.lastMark:0,leverage:gridPolicy.leverage,margin,
    realized,roiPct:margin>0?realized/margin:0,lower:grid.lower,upper:grid.upper,
    step:grid.step,adx:grid.adx,...extra};
}

function closeLot(book,grid,lot,rawPrice,now,type,reason,events) {
  const price=executionPrice(rawPrice,lot.side,false);
  const gross=sign(lot.side)*(price-lot.entryPrice)*lot.qty;
  const fee=price*lot.qty*gridPolicy.feeRate;
  const pnl=money((gross-fee)*100);
  book.balance+=pnl;lot.realized+=pnl;
  grid.lots.splice(grid.lots.indexOf(lot),1);
  if (lot.realized>0) book.wins++; else book.losses++;
  book.best=Math.max(book.best,lot.realized);
  events.push(event(type,reason,grid,lot,now,{price,pnl,realized:lot.realized,closed:true}));
}

function openLot(book,grid,index,side,market,now,events) {
  if (book.paused||grid.lots.length>=gridPolicy.maxLayersPerGrid||
      grid.lots.some(lot=>lot.entryIndex===index)) return false;
  const equity=gridEquity(book)/100;
  const used=book.grids.reduce((sum,row)=>sum+row.lots.reduce((subtotal,lot)=>subtotal+lot.qty*row.lastMark,0),0);
  const available=Math.max(0,equity*gridPolicy.maxGrossExposure-used);
  const lotCap=equity*gridPolicy.maxGrossExposure/(gridPolicy.maxActiveGrids*gridPolicy.maxLayersPerGrid);
  const notional=Math.min(lotCap,available);
  if (notional<gridPolicy.minNotional) return false;
  const raw=grid.lower+grid.step*index,price=executionPrice(raw,side,true),qty=notional/price;
  const fee=money(notional*gridPolicy.feeRate*100);
  book.balance-=fee;
  const lot={side,entryIndex:index,targetIndex:side==='LONG'?index+1:index-1,entryPrice:price,
    qty,notional,opened:now,realized:-fee,
    nextFundingTime:scheduleFunding(market,grid.nextFundingTime,now),fundingRate:Number(market.fundingRate)};
  grid.lots.push(lot);
  events.push(event(side==='LONG'?'GRID_LONG':'GRID_SHORT','Grid level '+index+' · target '+lot.targetIndex,
    grid,lot,now,{price,entryFee:fee,entryIndex:index,targetIndex:lot.targetIndex}));
  return true;
}

function crossedLevels(grid,from,to,book,market,now,events) {
  if (!(from>0)||from===to) return;
  const ascending=to>from;
  const indexes=Array.from({length:grid.levelCount+1},(_,i)=>i);
  if (!ascending) indexes.reverse();
  for (const index of indexes) {
    const edge=index===0||index===grid.levelCount;
    const price=index===0?grid.lower:index===grid.levelCount?grid.upper:grid.lower+grid.step*index;
    const crossed=ascending?from<price&&to>=price:from>price&&to<=price;
    if (!crossed) continue;
    const closingSide=ascending?'LONG':'SHORT';
    const closing=grid.lots.filter(lot=>lot.side===closingSide&&lot.targetIndex===index);
    for (const lot of closing) closeLot(book,grid,lot,price,now,'GRID_TP','Grid cycle '+lot.entryIndex+' → '+index,events);
    if (closing.length||edge) continue;
    openLot(book,grid,index,ascending?'SHORT':'LONG',market,now,events);
  }
}

function settleFunding(book,grid,market,until,events) {
  for (const lot of grid.lots) {
    settleFundingDue(lot,market,until,rate=>-sign(lot.side)*lot.qty*grid.lastMark*rate*100,(amount,rate,at)=>{
      book.balance+=amount;lot.realized+=amount;
      events.push(event('GRID_FUNDING','Funding · '+(rate*100).toFixed(4)+'%',grid,lot,at,
        {price:grid.lastMark,pnl:amount,rate}));
    });
  }
}

// Candle order is unknown: assume the wick against the candle direction came first.
function pathPoints(segment,mark) {
  const {time,open,high,low,close}=segment;
  if (open==null) return (mark>=close?[low,high]:[high,low]).filter(price=>price!=null).map(price=>({time,price}));
  return [{time,price:open,gap:true},...(close>=open?[low,high,close]:[high,low,close]).map(price=>({time,price}))];
}

// Moves the grid to a price. A break fills at the boundary, or at the price itself after a gap.
function moveGrid(book,grid,market,{time,price,gap},events) {
  settleFunding(book,grid,market,time,events);
  const clipped=Math.max(grid.lower,Math.min(grid.upper,price));
  crossedLevels(grid,grid.lastMark,clipped,book,market,time,events);
  const broken=price!==clipped,fill=broken&&!gap?clipped:price;
  grid.lastMark=fill;
  if (!broken) return false;
  for (const lot of [...grid.lots]) closeLot(book,grid,lot,fill,time,'GRID_STOP','Price broke the fixed grid range',events);
  events.push(event('GRID_STOP','Grid stopped outside fixed range',grid,null,time,{closed:true,mark:price}));
  book.cooldowns[grid.symbol]=time+gridPolicy.cooldownMs;
  book.grids.splice(book.grids.indexOf(grid),1);
  return true;
}

export function processGridMarkets(book,markets,now=Date.now(),newGrids=gridPolicy.newGrids) {
  const rows=Array.isArray(markets)?markets:[],bySymbol=new Map(rows.map(row=>[row.symbol,row]));
  const evaluated=rows.map(market=>evaluateGridPair(market,now));
  const events=[];
  for (const grid of [...book.grids]) {
    const market=bySymbol.get(grid.symbol);
    if (!market||market.error||!(Number(market.markPrice)>0)||now-Number(market.asOf)>gridPolicy.freshMs) continue;
    const mark=Number(market.markPrice);
    const points=unseenPath(market,grid.path,now).flatMap(segment=>pathPoints(segment,mark));
    if ([...points,{time:now,price:mark,gap:true}].some(point=>moveGrid(book,grid,market,point,events))) continue;
    grid.path=pathState(market,now);
    grid.marks=[...(grid.marks||[]),{time:now,price:mark}].slice(-60);
    grid.nextFundingTime=Number(market.nextFundingTime)||grid.nextFundingTime;
    for (const lot of grid.lots) if (Number.isFinite(Number(market.fundingRate))) lot.fundingRate=Number(market.fundingRate);
  }
  if (!book.paused && newGrids) {
    const active=new Set(book.grids.map(grid=>grid.symbol));
    const candidates=evaluated.filter(row=>row.status==='READY'&&!active.has(row.symbol)&&
      Number(book.cooldowns[row.symbol]||0)<=now)
      .sort((a,b)=>(a.adx+Math.abs(a.rangePct-5)*.8)-(b.adx+Math.abs(b.rangePct-5)*.8));
    for (const row of candidates) {
      if (book.grids.length>=gridPolicy.maxActiveGrids) break;
      const market=bySymbol.get(row.symbol);
      const grid={symbol:row.symbol,opened:now,lower:row.lower,upper:row.upper,step:row.step,
        stepPct:row.stepPct,levelCount:row.levelCount,adx:row.adx,rangePct:row.rangePct,
        lastMark:row.markPrice,marks:[{time:now,price:row.markPrice}],
        nextFundingTime:Number(market.nextFundingTime)||0,path:pathState(market,now),lots:[]};
      book.grids.push(grid);
      events.push(event('GRID_START','Neutral range grid · '+row.levelCount+' intervals · step '+row.stepPct.toFixed(2)+'%',grid,null,now));
    }
  }
  const active=new Set(book.grids.map(grid=>grid.symbol));
  const listed=evaluated.map(row=>active.has(row.symbol)?{...row,status:'ACTIVE',reason:'Neutral grid running'}:
    Number(book.cooldowns[row.symbol]||0)>now?{...row,status:'COOLDOWN',reason:'Breakout cooldown'}:row);
  const focus=book.grids[0]?.symbol||listed.find(row=>row.status==='READY')?.symbol||listed[0]?.symbol||null;
  return {evaluated:listed,events,focus,type:book.paused?'PAUSED':events.at(-1)?.type||
    (book.grids.length?'GRID':'WAIT'),reason:book.paused?'Grid paused · open cycles still managed':
    events.at(-1)?.reason||(book.grids.length?'Neutral grid active':newGrids?'Waiting for a low-trend range':'New grids are off · losing in backtest'),asOf:now,
    warnings:rows.filter(row=>row.error).map(row=>row.symbol+' · '+row.error)};
}

export function gridMetrics(book) {
  return Object.fromEntries(book.grids.map(grid=>{
    let notional=0,margin=0,netCents=0;
    for (const lot of grid.lots) {
      const metrics=lotMetrics(lot,grid.lastMark);
      notional+=lot.qty*grid.lastMark;margin+=metrics.margin;netCents+=metrics.netCents;
    }
    return [grid.symbol,{notional,margin,openLots:grid.lots.length,netCents,roiPct:margin>0?netCents/margin:0}];
  }));
}

export function createGridDesk(db,source=(now)=>fetchBinanceFutures(globalThis.fetch,now),clock=Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS grid_account (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS grid_trades (seq INTEGER PRIMARY KEY, body TEXT NOT NULL);`);
  const saved=db.prepare('SELECT body FROM grid_account WHERE id=1').get();
  let book=saved?JSON.parse(saved.body):initialGridBook();
  if (!saved) db.prepare('INSERT INTO grid_account(id,body) VALUES(1,?)').run(JSON.stringify(book));
  const update=db.prepare('UPDATE grid_account SET body=? WHERE id=1');
  const insert=db.prepare('INSERT INTO grid_trades(body) VALUES(?)');
  const recent=db.prepare('SELECT body FROM grid_trades ORDER BY seq DESC LIMIT 100');
  let view={asOf:0,evaluated:[],focus:null,type:'WAIT',reason:'Waiting for grid scan',warnings:[]},scanning=false;
  function commit(candidate,events=[]) {
    db.exec('BEGIN IMMEDIATE');
    try {
      update.run(JSON.stringify(candidate));
      for (const row of events) insert.run(JSON.stringify(row));
      db.exec('COMMIT');book=candidate;
    } catch (error) { db.exec('ROLLBACK');throw error; }
  }
  function state() {
    return {...view,scanning,paused:book.paused,book:structuredClone(book),metrics:gridMetrics(book),
      equity:gridEquity(book),policy:gridPolicy,trades:recent.all().map(row=>JSON.parse(row.body))};
  }
  function fail(error) {
    view={...view,type:'WAIT',reason:'Grid feed unavailable',error:error.message,warnings:[error.message]};
  }
  async function scan(snapshot) {
    if (scanning) return;
    scanning=true;
    try {
      const response=snapshot||await source(clock());
      const now=clock(),candidate=structuredClone(book);
      const result=processGridMarkets(candidate,response.markets,now);
      commit(candidate,result.events);
      view={...result,source:response.source||'Binance USDⓈ-M public market data'};
    } catch (error) {
      fail(error);
    } finally {scanning=false;}
  }
  return {state,scan,fail,scanning:()=>scanning,
    pause(value) {commit({...book,paused:value});view={...view,type:value?'PAUSED':'WAIT',reason:value?'Grid paused · open cycles still managed':'Next grid scan pending'};},
    history:()=>db.prepare('SELECT body FROM grid_trades ORDER BY seq DESC').all().map(row=>JSON.parse(row.body))};
}
