import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initialBook,processTick,rank,equity,policy,entryAssessment} from './paper.mjs';
import {createDesk,httpDesk,SOL_SCAN_ENABLED} from './server.mjs';
import {poolFrom,latestSwap,candles,discover,detail} from './market.mjs';
import {inspectMint,inspectMints,inspectHolders,inspectWallets,SPL,TOKEN_2022} from './solana.mjs';
import {assess,inspectFlow} from './risk.mjs';
import {openPosition,advance,exitPlan,exitSignal} from './exits.mjs';
import {comparePath,scenarios,totals,newRun,stepRun} from './lab.mjs';
import {DatabaseSync} from 'node:sqlite';
import {createTracker,pairPrices} from './tracker.mjs';
import {historyBars} from './market.mjs';
import {restoreBook,checkInventory,snapshot} from './portfolio.mjs';
import {evaluateFuturesPair,initialFuturesBook,processFuturesMarkets,futuresEquity,futuresPolicy} from './futures.mjs';
import {futuresSymbols} from './binance-futures.mjs';

const now=Date.now();
const address=i=>'A'.repeat(38)+String(i+1).replaceAll('0','Z');
const mintAccount=(info={},owner=SPL)=>({executable:false,owner,data:{parsed:{type:'mint',
  info:{mintAuthority:null,freezeAuthority:null,isInitialized:true,decimals:6,supply:'1000000',...info}}}});
const pool={id:'A'.repeat(44),mint:'B'.repeat(44),name:'TEST',price:1,liquidity:30000,
  volume:3000,change:5,buys:68,sells:40,buyers:50,created:now-1200000};
pool.contract={...inspectMint(mintAccount()),mint:pool.mint,slot:45};
pool.lp={id:pool.id,mint:pool.mint,status:'NA',reason:'Outside PumpSwap'};
const otherDex=async ps=>new Map(ps.map(p=>[p.id,{...pool.lp,id:p.id,mint:p.mint}]));
const swap={id:pool.id,mint:pool.mint,at:now,price:1,hash:'B'.repeat(44)+address(0)};
const flowRows=(time=now,n=20)=>Array.from({length:n},(_,i)=>({...swap,at:time-1000*i,
  wallet:address(i),hash:'B'.repeat(44)+address(i),volume:10,quantity:10,side:i%2?'sell':'buy'}));
const signalRows=(time=now)=>flowRows(time).map((s,i)=>({...s,at:time-7000*i,
  side:i<7 || (i>=9 && i<=12)?'buy':'sell',volume:i<3?30:i<9?15:10}));
function earlyRows(time=now,softVolume=false) {
  const rows=[{...swap,at:time-31000,wallet:address(900),hash:'B'.repeat(44)+address(900),
    side:'sell',volume:5,quantity:5}];
  for (let i=0;i<22;i++) rows.push({...swap,at:time-24450+i*450,
    wallet:i<6?address(i):address(50+i),hash:'B'.repeat(44)+address(50+i),
    side:i<6?'buy':'sell',volume:i<6?20:7.75,quantity:10});
  for (let i=0;i<22;i++) {
    const buy=i<20;
    const volume=softVolume ? (buy?(i<2?50:70/18):40) : (buy?(i<2?50:7):13.75);
    rows.push({...swap,at:time-9450+i*450,
      wallet:buy?(i<6?address(i):address(100+i)):address(80+i),
      hash:'B'.repeat(44)+address(1000+i),side:buy?'buy':'sell',volume,quantity:10});
  }
  return rows;
}
const earlyPool={...pool,name:'cc/SOL',liquidity:23600,change:40,buys:16,sells:6,buyers:14,
  created:now-60000,contract:{...inspectMint(mintAccount({},TOKEN_2022)),mint:pool.mint,slot:45}};
function futuresMarket({symbol='BTCUSDT',direction=1,markFactor=1,at=now}={}) {
  const bars5m=Array.from({length:120},(_,i)=>{
    const close=100*Math.exp(direction*.001*i),open=100*Math.exp(direction*.001*Math.max(0,i-1));
    const volume=i>=117?200:100,quoteVolume=volume*close;
    const closeTime=at-(119-i)*300000-10000;
    return {openTime:closeTime-299999,closeTime,open,high:Math.max(open,close)*1.004,
      low:Math.min(open,close)*.996,close,volume,quoteVolume,takerBuyQuoteVolume:quoteVolume*(direction>0?.65:.35)};
  });
  const bars15m=Array.from({length:100},(_,i)=>{
    const close=100*Math.exp(direction*.003*i),open=100*Math.exp(direction*.003*Math.max(0,i-1));
    const closeTime=at-(99-i)*900000-10000;
    return {openTime:closeTime-899999,closeTime,open,high:Math.max(open,close)*1.004,
      low:Math.min(open,close)*.996,close,volume:100,quoteVolume:100*close,takerBuyQuoteVolume:65*close};
  });
  const bars6h=Array.from({length:300},(_,i)=>{
    const at6=j=>bars5m.at(-1).close*(1-direction*1.3e-8*(299**3-j**3));
    const close=at6(i),open=at6(i-1),quoteVolume=(i>=297?200:100)*close,closeTime=at-(299-i)*21600000-10000;
    return {openTime:closeTime-21599999,closeTime,open,high:Math.max(open,close)*1.004,low:Math.min(open,close)*.996,
      close,quoteVolume,takerBuyQuoteVolume:quoteVolume*(direction>0?.65:.35)};
  });
  const close=bars5m.at(-1).close;
  return {symbol,asOf:at,markPrice:close*markFactor,fundingRate:.0001,nextFundingTime:at+60*60*1000,
    quoteVolume24h:100_000_000,bid:close*.9999,ask:close*1.0001,spreadPct:.02,
    bars5m,bars15m,bars6h};
}
const tick=(b,price,ms)=>processTick(b,{...pool,price},{...swap,price,at:now+ms},now+ms,
  assess(pool,signalRows(now+ms),now+ms));

test('Normal futures require all ten checks for long and short',()=>{
  const long=evaluateFuturesPair(futuresMarket({direction:1}),now);
  const short=evaluateFuturesPair(futuresMarket({symbol:'ETHUSDT',direction:-1}),now);
  assert.equal(long.side,'LONG');
  assert.ok(long.longScore>=futuresPolicy.minScore);
  assert.equal(long.checks.length,10);
  assert.equal(short.side,'SHORT');
  assert.ok(short.shortScore>=futuresPolicy.minScore);
  const pair=futuresMarket(),tail=pair.bars5m.at(-1);
  const forming={...tail,openTime:now-60_000,closeTime:now+239_999,close:tail.close*1.01,high:tail.close*1.01};
  const moving=evaluateFuturesPair({...pair,bars5m:[...pair.bars5m,forming]},now);
  assert.equal(moving.bars.at(-1).price,forming.close,'the chart shows the forming candle');
  assert.deepEqual([moving.side,moving.longScore,moving.atr],[long.side,long.longScore,long.atr],'signals ignore it');
  const thin=evaluateFuturesPair({...futuresMarket(),spreadPct:.2},now);
  assert.equal(thin.side,'WAIT');
  assert.equal(thin.status,'BLOCK');
  assert.match(thin.reason,/Spread/);
});

test('Normal futures scan sixteen unique USDT perpetual pairs',()=>{
  assert.equal(futuresSymbols.length,16);
  assert.equal(new Set(futuresSymbols).size,16);
  for (const symbol of ['ZECUSDT','HYPEUSDT','NEARUSDT','SUIUSDT','AVAXUSDT','UNIUSDT','AAVEUSDT','LTCUSDT']) {
    assert.ok(futuresSymbols.includes(symbol),symbol+' should be in the Normal universe');
  }
});

test('Normal futures use fixed 2x leverage, about 1% stop risk and exit when the 6h trend reverses',()=>{
  const book=initialFuturesBook(),first=futuresMarket();
  const [entry]=processFuturesMarkets(book,[first],now).events;
  assert.equal(entry.type,'LONG');
  assert.equal(entry.leverage,2);
  const p=book.positions[0];
  assert.ok(entry.stopRiskPct<=1.001);
  assert.ok(p.notional<=futuresPolicy.initial/100*futuresPolicy.maxPositionExposure+1e-9);
  assert.ok(Math.abs(p.entryPrice-p.stopPrice-3*p.atr)<1e-9);
  processFuturesMarkets(book,[{...first,asOf:now+15000}],now+15000);
  assert.equal(book.positions.length,1);
  const turned={...futuresMarket({direction:-1}),markPrice:p.entryPrice};
  const closed=processFuturesMarkets(book,[turned],now).events;
  assert.equal(closed[0].type,'CLOSE');
  assert.match(closed[0].reason,/trend reversed/);
});

test('Normal futures enter only within an hour after a 6h close and skip any failed check',()=>{
  const market=futuresMarket(),late=now+2*3600_000;
  const waiting=evaluateFuturesPair({...market,asOf:late},late);
  assert.equal(waiting.longScore,10);
  assert.equal(waiting.side,'WAIT');
  assert.match(waiting.reason,/entry window closed/);
  const quiet=futuresMarket();
  for (const b of quiet.bars6h) {b.quoteVolume=100;b.takerBuyQuoteVolume=65;}
  const nine=evaluateFuturesPair(quiet,now);
  assert.equal(nine.longScore,9);
  assert.equal(nine.side,'WAIT');
  const stale=now+7*3600_000;
  assert.equal(evaluateFuturesPair({...market,asOf:stale},stale).reason,'Stale candle feed');
});

test('Normal trail moves only at a 6h close and never loosens; a stop blocks re-entry on that candle',()=>{
  const book=initialFuturesBook(),size=6*3600_000,close=Math.floor(now/size)*size;
  const at=close+60_000,first=futuresMarket({at});
  first.bars6h.forEach((b,i)=>{b.closeTime=close-1-(299-i)*size;b.openTime=b.closeTime-size+1;});
  processFuturesMarkets(book,[first],at);
  const p=book.positions[0],initial=p.stopPrice;
  const rise={...first,asOf:at+15000,markPrice:first.markPrice*1.2};
  processFuturesMarkets(book,[rise],at+15000);
  assert.equal(p.stopPrice,initial);
  const later=at+size,next={...rise,asOf:later,bars6h:first.bars6h.map(b=>({...b,openTime:b.openTime+size,closeTime:b.closeTime+size}))};
  processFuturesMarkets(book,[next],later);
  const raised=book.positions[0].stopPrice;
  assert.ok(raised>initial);
  const hit={...next,asOf:later+15000,markPrice:raised*.99};
  const {events}=processFuturesMarkets(book,[hit],later+15000);
  assert.deepEqual(events.map(e=>e.type),['STOP']);
  assert.match(events[0].reason,/trailing/);
  assert.equal(book.positions.length,0);
});

test('Positions opened by the retired 5m rules are closed once and new grids stay off',()=>{
  const at=base+30000,book=heldBook({rules:undefined});
  assert.match(processFuturesMarkets(book,[quote(at)],at).events[0].reason,/retired/);
  assert.equal(book.positions.length,0);
  assert.equal(gridPolicy.newGrids,false);
});

test('Normal futures stops losing papers and keeps its ledger separate',async t=>{
  const base=futuresMarket();
  const book=initialFuturesBook();
  processFuturesMarkets(book,[base],now);
  const p=book.positions[0];
  const stopped=processFuturesMarkets(book,[{...base,asOf:now+15000,markPrice:p.stopPrice*.98}],now+15000);
  assert.equal(stopped.events[0].type,'STOP');
  assert.equal(book.positions.length,0);
  assert.equal(book.losses,1);

  let at=now;
  const desk=createDesk(':memory:',{normal:async time=>({asOf:time,markets:[futuresMarket({at:time})]})},()=>at);
  t.after(()=>desk.close());
  await desk.normalScan();
  assert.equal(desk.normalState().type,'LONG');
  assert.equal(desk.state().book.cash,policy.initial);
  assert.equal(desk.state().trades.length,0);
  desk.normalPause(true);
  assert.equal(desk.normalState().paused,true);
  assert.equal(desk.state().paused,false);
});

test('cc/SOL short-window adaptive Pulse accepts the half-size EARLY_SNIPE_LITE slot',()=>{
  const rows=earlyRows();
  const quote={...rows.at(-1),price:1};
  const report=assess(earlyPool,rows,now);
  assert.equal(report.pulse.seconds,15);
  assert.ok(report.pulse.acceleration<1.5);
  assert.equal(report.pulse.current.buyShare>=.70,true);
  assert.equal(report.pulse.fresh,14);
  assert.equal(report.pulse.adaptiveShort,true);
  assert.equal(report.pulse.status,'READY');
  const book=initialBook();
  const result=processTick(book,earlyPool,quote,now,report);
  assert.equal(result.type,'BUY');
  assert.equal(result.event.contour,'EARLY_SNIPE_LITE');
  assert.equal(result.event.cents,375);
  assert.equal(book.cash,4625);
});

test('Grinch/SOL Large sellers BLOCK stays unconditional across both contours',()=>{
  const grinch={...pool,name:'Grinch/SOL',change:-1.94};
  const report=assess(grinch,signalRows(),now);
  report.pulse.status='BLOCK';
  report.pulse.reason='Large sellers';
  report.pulse.large.net=-1296.92;
  report.pulse.large.buyers=0;
  const result=processTick(initialBook(),grinch,swap,now,report);
  assert.equal(result.type,'BLOCK');
  assert.match(result.reason,/Large sellers/);
});

test('Contour A volume miss is shadowed while adaptive short-window evidence can pass',()=>{
  const rows=earlyRows(now,true);
  const quote={...rows.at(-1),price:1};
  const report=assess(earlyPool,rows,now);
  assert.ok(Math.abs(report.pulse.current.buyShare-.68)<1e-12);
  assert.equal(report.pulse.adaptiveShort,false);
  assert.equal(report.pulse.votes.volume,false);
  assert.equal(entryAssessment(earlyPool,quote,now,report).reason,'EARLY_SNIPE_LITE · VOLUME');
  const book=initialBook();
  const result=processTick(book,earlyPool,quote,now,report);
  assert.equal(result.type,'SHADOW');
  assert.equal(result.event.type,'SHADOW_ENTRY');
  assert.equal(book.cash,policy.initial);
  assert.equal(book.position,null);
  assert.equal(book.wins+book.losses,0);
  const oldPool={...earlyPool,created:now-30*60*60*1000,change:50};
  const oldRisk=assess(oldPool,earlyRows(),now);
  assert.equal(entryAssessment(oldPool,{...earlyRows().at(-1),price:1},now,oldRisk).reason,
    'EARLY_SNIPE_LITE · AGE');
});

test('SOFT_MISMATCH enters the Lab shadow ledger without touching fills or cash',async t=>{
  let at=now;
  const source={
    discover:async()=>({pools:[{...pool}],warnings:[]}),inspectLiquidity:otherDex,
    inspectMints:async()=>new Map([[pool.mint,pool.contract]]),
    detail:async()=>({swap:{...signalRows(at)[0],price:1.05,at},swaps:signalRows(at),bars:[]})
  };
  const desk=createDesk(':memory:',source,()=>at);
  t.after(()=>desk.close());
  await desk.scan();
  assert.equal(desk.state().type,'SHADOW');
  assert.equal(desk.state().reason,'SOFT_MISMATCH');
  assert.equal(desk.history().length,0);
  assert.equal(desk.state().book.cash,policy.initial);
  assert.equal(desk.lab().shadowCases.length,1);
  assert.equal(desk.lab().shadowCases[0].reason,'SOFT_MISMATCH');
});

test('HARD_MISMATCH waits for a later confirmed swap before a real entry',()=>{
  const book=initialBook();
  const firstRows=signalRows(now);
  const first={...firstRows[0],price:1.2,at:now};
  const firstRisk=assess(pool,firstRows,now);
  assert.equal(processTick(book,pool,first,now,firstRisk).type,'WAIT');
  assert.equal(book.pendingMismatch[pool.mint].price,1.2);
  const nextAt=now+1000;
  const nextRows=signalRows(nextAt);
  const next={...nextRows[0],price:1.21,at:nextAt};
  const admitted=processTick(book,pool,next,nextAt,assess(pool,nextRows,nextAt));
  assert.equal(admitted.type,'BUY');
  assert.equal(admitted.event.contour,'MOMENTUM_CONT');
  assert.equal(book.pendingMismatch[pool.mint],undefined);
});

test('MOMENTUM_CONT can use a verified new high on volume above the momentum cap',()=>{
  const rows=signalRows().map((row,i)=>({...row,price:i===0?2:1,volume:i===0?30:10}));
  const fast={...pool,change:50,price:2};
  const report=assess(fast,rows,now);
  assert.equal(report.flow.breakout.confirmed,true);
  const quote={...rows[0],price:2};
  const result=entryAssessment(fast,quote,now,report);
  assert.equal(result.type,'READY');
  assert.equal(result.contour,'MOMENTUM_CONT');
});

test('diagnostic scores never bypass a required pool check',()=>{
  const [good,bad]=rank([{...pool,sells:0},pool],initialBook(),now);
  assert.ok(good.score>bad.score);
  assert.equal(bad.reason,'');
  const missingLiquidity={...pool,liquidity:9000};
  const report=assess(missingLiquidity,signalRows(),now);
  assert.equal(processTick(initialBook(),missingLiquidity,swap,now,report).type,'WAIT');
});

test('rejects stale, mismatched and missing swaps',()=>{
  const book=initialBook();
  for(const s of [null,{...swap,at:now-96000},{...swap,id:'other'},{...swap,price:2},{...swap,price:0}]) {
    assert.equal(processTick(book,pool,s,now).type,'WAIT');
    assert.deepEqual(book,initialBook());
  }
});

test('hard price mismatch blocks entries but does not suppress a verified position stop',()=>{
  const book=initialBook();
  tick(book,1,0);
  const stopped=processTick(book,{...pool,price:1},{...swap,price:.8,at:now+30000},now+30000);
  assert.equal(stopped.type,'STOP');
});

test('full-size continuation slot, stake recovery, stop, fees and re-entry cooldown',()=>{
  const b=initialBook();
  const buy=tick(b,1,0).event;
  assert.equal(buy.cents,750);
  assert.equal(b.cash,4250);
  assert.equal(equity(b),4993);
  assert.equal(tick(b,1,0).type,'WAIT');
  assert.equal(tick(b,1.2,15000).type,'HOLD');
  const first=tick(b,1.8,30000).event;
  assert.equal(first.type,'PARTIAL');
  assert.ok(first.cents>=buy.cents);
  assert.equal(b.position.stage,'DERISK');
  assert.ok(b.position.stopPrice>=b.position.entry);
  assert.equal(tick(b,1.2,60000).type,'HOLD');
  const final=tick(b,.99,90000).event;
  assert.equal(final.type,'SELL');
  assert.equal(final.total,first.pnl+final.pnl);
  assert.equal(b.cash,5000+final.total);
  assert.equal(b.wins,1);
  assert.equal(b.position,null);
  assert.equal(tick(b,1,120000).type,'WAIT');
  assert.equal(tick(b,1,2000000).type,'BUY');
});
test('pause prevents stops, missing pool cannot close the wrong token',()=>{
  const b=initialBook();
  tick(b,1,0);
  b.paused=true;
  assert.equal(tick(b,.87,30000).type,'PAUSED');
  assert.equal(b.position.mark,.87);
  b.paused=false;
  assert.equal(processTick(b,null,null,now+60000).type,'WAIT');
  assert.equal(tick(b,.84,60000).type,'STOP');
  assert.equal(b.losses,1);
  assert.ok(b.cash<5000);
});
test('Dynamic keeps holding through the old 15-minute review point and weak Pulse',()=>{
  const b=initialBook();
  tick(b,1,0);
  assert.equal(processTick(b,pool,swap,now+policy.holdMs).type,'WAIT');
  assert.equal(tick(b,1.04,policy.holdMs).type,'HOLD');
  assert.equal(exitPlan(b.position).deadline,null);
  const weak=assess(pool,signalRows(now+1200000),now+1200000);
  weak.pulse.status='WATCH';
  weak.pulse.score=1;
  assert.equal(processTick(b,pool,{...swap,at:now+1200000},now+1200000,weak).type,'HOLD');
});
test('a late response cannot rewind the mark or trigger a stale stop',()=>{
  const b=initialBook();
  tick(b,1,0);
  tick(b,1.05,45000);
  const late={...swap,at:now+30000,price:.81};
  assert.equal(processTick(b,{...pool,price:.81},late,now+60000).type,'WAIT');
  assert.equal(b.position.mark,1.05);
  assert.equal(b.losses,0);
});

test('validates SOL quote, swap direction and candle order',async()=>{
  const sol='So11111111111111111111111111111111111111112';
  const row={attributes:{address:pool.id,name:'<b>X / SOL',pool_created_at:new Date(now-60000).toISOString(),
    base_token_price_usd:'1',reserve_in_usd:'20000',volume_usd:{m5:5000},price_change_percentage:{m5:5},
    transactions:{m5:{buys:34,sells:12,buyers:29}}},
    relationships:{base_token:{data:{id:'solana_'+pool.mint}},quote_token:{data:{id:'solana_'+sol}}}};
  assert.equal(poolFrom(row,now).name,'bX');
  let calls=0;
  const snapshot=await discover([pool.id],pool,1,async()=>{calls++;return [row]});
  assert.equal(calls,2);
  assert.equal(snapshot.pools.length,1);
  row.relationships.quote_token.data.id='solana_USDC';
  assert.equal(poolFrom(row,now),null);
  const a={kind:'sell',from_token_address:pool.mint,to_token_address:sol,block_timestamp:new Date(now).toISOString(),
    price_from_in_usd:'1',price_to_in_usd:'148',volume_in_usd:'10'};
  assert.equal(latestSwap([{attributes:a}],pool).price,1);
  assert.equal(latestSwap([{attributes:{...a,kind:'buy'}}],pool),null);
  const bars=candles({attributes:{ohlcv_list:[[180,2,5,1,3,111],[120,2,2,3,1,9],[60,2,3,1,2.1,10]]}});
  assert.deepEqual(bars.map(x=>x.minute),[1,3]);
});

test('builds labelled partial candles from the same pool when chart requests fail',async()=>{
  const attributes={kind:'buy',to_token_address:pool.mint,from_token_address:'So11111111111111111111111111111111111111112',
    tx_hash:flowRows()[0].hash,tx_from_address:address(0),to_token_amount:'2.5',
    block_timestamp:new Date(181000).toISOString(),price_to_in_usd:'2',volume_in_usd:'5'};
  const response=await detail(pool,true,async path=>{
    if(path.includes('ohlcv'))throw Error('HTTP 429');
    return [{attributes},{attributes:{...attributes,block_timestamp:new Date(180000).toISOString(),price_to_in_usd:1}}];
  });
  assert.equal(response.sampled,true);
  assert.equal(response.swap.price,2);
  assert.equal(response.swaps[0].wallet,address(0));
  assert.equal(response.swaps[0].quantity,2.5);
  assert.equal(response.swaps[0].side,'buy');
  assert.equal(response.swaps[0].hash,flowRows()[0].hash);
  assert.deepEqual(response.bars,[{minute:3,open:1,high:2,low:1,price:2,volume:10}]);
});

test('restart, duplicate snapshot, disconnect, pause and HTTP boundaries', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nova-'));
  const filename=join(dir,'test.sqlite');
  let online=true;
  const source={discover:async()=>{if(!online)throw Error('offline test');return {pools:[pool],warnings:[]}},
    inspectLiquidity:otherDex,
    inspectMints:async()=>new Map([[pool.mint,pool.contract]]),
    detail:async()=>({swaps:signalRows(),swap,bars:[{minute:123}]})};
  let desk=createDesk(filename,source);
  t.after(()=>{desk.close();unlinkSync(filename);rmdirSync(dir)});
  await desk.scan();
  const afterBuy=desk.state().book;
  desk.close();
  desk=createDesk(filename,source);
  assert.deepEqual(desk.state().book,afterBuy);
  await desk.scan();
  assert.equal(desk.history().length,1);
  assert.equal(desk.history()[0].risk.unique,20);
  assert.equal(desk.history()[0].pulse.score,3);
  assert.equal(desk.lab().recorded[0].count,1);
  online=false;
  await desk.scan();
  assert.equal(desk.state().type,'WAIT');
  assert.equal(desk.history().length,1);
  const port=24173;
  const origin='http://127.0.0.1:'+port;
  const server=httpDesk(desk,port,{solScanEnabled:true});
  await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve));
  t.after(()=>server.close());
  assert.equal((await fetch(origin+'/data/nova.sqlite')).status,404);
  const lab=await (await fetch(origin+'/api/lab')).json();
  const watch=await (await fetch(origin+'/api/missed?kind=SKIP&threshold=2')).json();
  assert.equal(watch.summary.total,0);
  assert.equal(lab.recorded[0].open,true);
  assert.equal(lab.recorded[0].pulse.fresh,7);
  for (const k of ['dynamic','timer15','timer45']) assert.equal(lab.examples[0].path[0][k].pnl,-7);
  assert.equal(lab.summary.open,1);
  assert.equal(lab.summary.closed,0);
  assert.equal((await fetch(origin+'/api/pause',{method:'POST'})).status,403);
  const toggle=action=>fetch(origin+'/api/'+action,{method:'POST',headers:{origin,'X-Nova':'paper'}});
  assert.equal((await (await toggle('pause')).json()).paused,true);
  assert.equal((await (await toggle('resume')).json()).paused,false);
  const normal=await (await fetch(origin+'/api/normal')).json();
  assert.equal(normal.policy.minScore,10);
  assert.equal(normal.book.balance,futuresPolicy.initial);
  const normalToggle=action=>fetch(origin+'/api/normal/'+action,{method:'POST',headers:{origin,'X-Nova':'paper'}});
  assert.equal((await (await normalToggle('pause')).json()).paused,true);
  assert.equal(desk.state().paused,false);
  assert.equal((await (await normalToggle('resume')).json()).paused,false);
  const normalDeskHtml=await (await fetch(origin+'/')).text();
  assert.match(normalDeskHtml,/live\.js/);
  assert.match(normalDeskHtml,/data-market="normal" class="active" aria-pressed="true"/);
  assert.match(await (await fetch(origin+'/live.js')).text(),/get\('mode'\)==='solana'\?'solana':'normal'/);
  const normalDemoHtml=await (await fetch(origin+'/demo')).text();
  assert.match(normalDemoHtml,/replay\.js/);
  assert.match(normalDemoHtml,/<title>SORA · Normal Futures Demo<\/title>/);
  assert.match(await (await fetch(origin+'/landing')).text(),/landing\.js/);
  assert.equal((await fetch(origin+'/landing.css')).status,200);
  assert.equal((await fetch(origin+'/landing.js')).status,200);
  const normalPort=24174,normalOrigin='http://127.0.0.1:'+normalPort;
  const normalServer=httpDesk(desk,normalPort,{normalOnly:true});
  await new Promise((resolve,reject)=>normalServer.once('error',reject).listen(normalPort,'127.0.0.1',resolve));
  t.after(()=>normalServer.close());
  const redirect=await fetch(normalOrigin+'/',{redirect:'manual'});
  assert.equal(redirect.status,302);
  assert.equal(redirect.headers.get('location'),'/?mode=normal');
  assert.equal(SOL_SCAN_ENABLED,false);
  assert.equal((await fetch(normalOrigin+'/api/state')).status,410);
  assert.equal((await fetch(normalOrigin+'/api/lab')).status,410);
  assert.equal((await fetch(normalOrigin+'/api/history')).status,410);
  assert.equal((await fetch(normalOrigin+'/api/missed?kind=SKIP')).status,410);
  assert.equal((await fetch(normalOrigin+'/api/pause',{method:'POST',headers:{origin:normalOrigin,'X-Nova':'paper'}})).status,410);
  assert.equal((await fetch(normalOrigin+'/api/normal')).status,200);
  const normalOnlyHtml=await (await fetch(normalOrigin+'/?mode=normal')).text();
  assert.match(normalOnlyHtml,/live\.js/);
  assert.match(normalOnlyHtml,/data-sol-scan-enabled="false"/);
  assert.doesNotMatch(normalOnlyHtml,/SOL SCAN|data-market="solana"/);
  assert.match(await (await fetch(normalOrigin+'/demo')).text(),/<title>SORA · Normal Futures Demo<\/title>/);
});

test('mint authorities, token programs and Token-2022 extensions fail closed',()=>{
  assert.equal(inspectMint(mintAccount()).status,'OK');
  for(const field of ['mintAuthority','freezeAuthority']){
    assert.equal(inspectMint(mintAccount({[field]:address(0)})).status,'BLOCK');
    assert.equal(inspectMint(mintAccount({[field]:undefined})).status,'UNKNOWN');
  }
  assert.equal(inspectMint(mintAccount({},address(1))).status,'BLOCK');
  assert.equal(inspectMint(mintAccount({supply:'0'})).status,'BLOCK');
  assert.equal(inspectMint(mintAccount({supply:'-1'})).status,'UNKNOWN');
  const ext=(extension,state)=>inspectMint(mintAccount({extensions:[{extension,state}]},TOKEN_2022));
  for (const name of ['permanentDelegate','transferHook','pausable','nonTransferable']) {
    assert.equal(ext(name).status,'BLOCK');
  }
  assert.equal(ext('defaultAccountState',{state:'frozen'}).status,'BLOCK');
  assert.equal(ext('newExtension').status,'UNKNOWN');
  assert.equal(ext('metadataPointer').status,'OK');
  const fees={olderTransferFee:{transferFeeBasisPoints:0},newerTransferFee:{transferFeeBasisPoints:10},
    transferFeeConfigAuthority:null};
  assert.equal(ext('transferFeeConfig',fees).status,'BLOCK');
  fees.newerTransferFee.transferFeeBasisPoints=0;
  assert.equal(ext('transferFeeConfig',fees).status,'OK');
  assert.equal(ext('transferFeeConfig',{...fees,transferFeeConfigAuthority:address(0)}).status,'BLOCK');
});

test('batch maps deduplicated mints by index, handles missing data and ranks mint failures last',async()=>{
  const other={...pool,mint:address(9),volume:5000};
  const contracts=await inspectMints([pool,other,pool],async(method,[keys])=>{
    assert.equal(method,'getMultipleAccounts');
    assert.deepEqual(keys,[pool.mint,other.mint]);
    return {value:[mintAccount(),mintAccount({freezeAuthority:address(1)})],context:{slot:123}};
  });
  assert.equal(contracts.get(pool.mint).slot,123);
  assert.equal(contracts.get(other.mint).status,'BLOCK');
  const [first,second]=rank([{...other,contract:contracts.get(other.mint)},pool],initialBook(),now);
  assert.equal(first.mint,pool.mint);
  assert.equal(second.reason,'Freeze enabled');
  for(const get of [async()=>{throw Error('offline')},async()=>({value:[],context:{slot:1}})]) {
    assert.equal((await inspectMints([pool],get)).get(pool.mint).status,'UNKNOWN');
  }
});

test('supply shares use raw amounts and reject duplicate or inconsistent accounts',async()=>{
  const accounts=[{amount:'100000',address:address(1),decimals:6},{amount:'400000',address:address(2),decimals:6}];
  const check=value=>inspectHolders(pool.contract,async()=>({value,context:{slot:124}}));
  const result=await check(accounts);
  assert.equal(result.top1,.4);
  assert.equal(result.top10,.5);
  assert.equal((await check([accounts[0],accounts[0]])).status,'UNKNOWN');
  assert.equal((await check([{...accounts[0],amount:'1000001'}])).status,'UNKNOWN');
  const missing=await inspectHolders(pool.contract,async()=>{throw Error('RPC rate limit')});
  assert.equal(missing.status,'UNKNOWN');
});

test('native SOL balances preserve account order and distinguish unknown from zero',async()=>{
  const top=flowRows().slice(0,4).map(s=>({address:s.wallet}));
  const result=await inspectWallets(top,async (method,[keys,options])=>{
    assert.equal(method,'getMultipleAccounts');
    assert.deepEqual(keys,top.map(w=>w.address));
    assert.equal(options.dataSlice.length,0);
    return {context:{slot:123},value:[null,{lamports:1500000000},{lamports:0},{lamports:-2}]};
  });
  assert.equal(result.slot,123);
  assert.deepEqual(result.balances,{[address(1)]:1.5,[address(2)]:0});
  const bad=await inspectWallets(top,async()=>({value:[],context:{slot:123}}));
  assert.equal(bad.status,'UNKNOWN');
});

test('optional balance calls finish after execution and preserve pause state',async t=>{
  const pending=Promise.withResolvers();
  const desk=createDesk(':memory:',{
    discover:async()=>({pools:[pool],warnings:[]}),
    detail:async()=>({swap,swaps:signalRows(),bars:[]}),
    inspectLiquidity:otherDex,
    inspectMints:async()=>new Map([[pool.mint,pool.contract]]),
    inspectWallets:async()=>pending.promise
  });
  t.after(()=>desk.close());
  const scanning=desk.scan();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(desk.state().risk.pending,true);
  assert.equal(desk.history()[0].type,'BUY');
  desk.pause(true);
  pending.resolve({status:'OK',balances:{[address(1)]:2},slot:123});
  await scanning;
  assert.equal(desk.state().risk.pending,false);
  assert.equal(desk.state().risk.wallets.balances[address(1)],2);
  assert.equal(desk.state().type,'PAUSED');
});

test('recent SOL swaps deduplicate by transaction and reject wrong pool, mint, time and dust',()=>{
  const rows=flowRows();
  const invalid=[{at:now-300001},{at:now+5},{mint:'other'},{id:'other'},{volume:.5}];
  const f=inspectFlow(pool,[...rows,...rows,...invalid.map(o=>({...rows[0],...o}))],now);
  assert.equal(f.status,'OK');
  assert.equal(f.count,20);
  assert.equal(f.duplicates,20);
  assert.equal(f.unique,20);
  assert.equal(f.top3,.15);
  assert.equal(f.buyers,10);
  assert.equal(f.sellers,10);
  assert.equal(f.flagged,0);
  assert.equal(inspectFlow(pool,rows.slice(0,14),now).status,'UNKNOWN');
  for(const obj of [{wallet:null},{hash:'bad'},{quantity:NaN}]) {
    const incomplete=[...rows,{...flowRows(now,21)[20],...obj,volume:2000}];
    assert.equal(inspectFlow(pool,incomplete,now).status,'UNKNOWN');
  }
});

test('individual and combined concentration block independently of patterns',()=>{
  const rows=flowRows();
  rows[0].volume=200;
  assert.equal(inspectFlow(pool,rows,now).concentration,'BLOCK');
  rows[1].volume=rows[2].volume=200;
  const f=inspectFlow(pool,rows,now);
  assert.ok(f.top1<.45);
  assert.equal(f.top3>=.75,true);
  assert.equal(f.status,'BLOCK');
  assert.equal(f.pattern,'OK');
});

test('opposite trades and repeated sizes are counted once within one wallet',()=>{
  const rows=flowRows();
  for(const r of rows.slice(0,6))r.wallet=address(0);
  const check=()=>inspectFlow(pool,rows,now);
  assert.equal(check().cycles,3);
  assert.equal(check().pattern,'BLOCK');
  assert.equal(check().concentration,'OK');
  assert.equal(check().flaggedShare,.3);
  const pair=check().evidence[0].examples[0];
  assert.equal(pair.type,'round');
  assert.equal(pair.trades.length,2);
  assert.notEqual(pair.trades[0].hash,pair.trades[1].hash);
  assert.equal(pair.trades[0].quantity,10);
  rows[0].at=now-120000;
  assert.equal(check().cycles,0);
  rows[0].at=now;
  for(const r of rows.slice(0,6))r.side='buy';
  assert.equal(check().repeatGroups,1);
  assert.equal(check().evidence[0].examples[0].trades.length,6);
  assert.equal(check().pattern,'BLOCK');
  for(const r of rows.slice(6,12))r.wallet=address(0);
  assert.equal(check().cycles,3);
  assert.equal(check().flagged,120);
  assert.equal(check().flaggedShare,.6);
  assert.equal(inspectFlow(pool,[...rows,...flowRows(now,60).slice(20)],now).pattern,'WATCH');
});

test('missing, old or unrelated reports cannot authorize a buy, even at 10/10',()=>{
  const risk=assess(pool,signalRows(),now);
  for(const r of [undefined,{...risk,id:'other'},{...risk,mint:'other'},{...risk,at:now-1},
      assess(pool,[],now),{...risk,flow:null}]) {
    const b=initialBook();
    assert.equal(processTick(b,pool,swap,now,r).type,'WAIT');
    assert.deepEqual(b,initialBook());
  }
  const risky=assess(pool,flowRows().map(r=>({...r,wallet:address(1)})),now);
  assert.equal(processTick(initialBook(),pool,swap,now,risky).type,'BLOCK');
  const blocked={...pool,contract:{...pool.contract,status:'BLOCK',reason:'Freezing'}};
  assert.equal(processTick(initialBook(),blocked,swap,now,assess(blocked,flowRows(),now)).type,'BLOCK');
});

test('RPC failure prevents entry but cannot prevent a stop on an existing position',async t=>{
  let online=false, price=1;
  const desk=createDesk(':memory:',{
    discover:async()=>({pools:[{...pool,price}],warnings:[]}),
    inspectLiquidity:otherDex,
    inspectMints:async()=>{if(!online)throw Error('offline');return new Map([[pool.mint,pool.contract]])},
    inspectHolders:async()=>{throw Error('offline')},
    detail:async()=>{
      const at=Date.now()-(price===1?15000:0);
      return {swap:{...swap,price,at},swaps:signalRows(at),bars:[]};
    }
  });
  t.after(()=>desk.close());
  await desk.scan();
  assert.equal(desk.state().type,'WAIT');
  assert.equal(desk.state().risk.status,'UNKNOWN');
  online=true;
  await desk.scan();
  assert.equal(desk.state().type,'BUY');
  assert.equal(desk.state().risk.holders.status,'UNKNOWN');
  online=false;
  price=.80;
  await desk.scan();
  assert.equal(desk.state().type,'STOP');
  assert.equal(desk.state().book.position,null);
});

test('DERISK at 1.8× retains a tail and trails its peak across 2.2× and 4×',()=>{
  const b=initialBook();
  const buy=tick(b,1,0).event;
  const first=tick(b,1.8,120000).event;
  assert.equal(first.type,'PARTIAL');
  assert.ok(first.cents>=buy.cents);
  assert.equal(b.wins+b.losses,0);
  const remaining=b.position.units;
  assert.ok(remaining/buy.units>.35 && remaining/buy.units<.5);
  assert.equal(b.position.stage,'DERISK');
  assert.equal(tick(b,2.2,3600000).type,'HOLD');
  assert.equal(b.position.stage,'TAIL');
  assert.equal(exitPlan(b.position).deadline,null);
  assert.equal(tick(b,4,3900000).type,'HOLD');
  const fourStop=b.position.stopPrice;
  assert.equal(fourStop,3);
  assert.equal(tick(b,4.1,4000000).type,'HOLD');
  assert.ok(b.position.stopPrice>=fourStop);
  assert.equal(tick(b,3.1,4100000).type,'HOLD');
  const last=tick(b,2.9,4200000).event;
  assert.equal(last.type,'SELL');
  assert.equal(last.reason,'Trailing exit');
  assert.equal(last.total,first.pnl+last.pnl);
  assert.equal(last.total,b.cash-5000);
  assert.equal(b.best,last.total);
  assert.equal(b.wins,1);
  assert.ok(Math.abs(first.units+last.units-buy.units)<1e-10);
});

test('a single sampled quote performs at most one derisk sale and has no Dynamic timeout',()=>{
  for (const price of [1.8,2,2.2,4,9.23]) {
    const b=initialBook();
    const buy=tick(b,1,0).event;
    const sale=tick(b,price,policy.holdMs+10).event;
    assert.equal(sale.type,'PARTIAL');
    assert.equal(sale.price,price);
    assert.ok(sale.cents>=buy.cents);
    assert.equal(b.position.stage,price>=2.2?'TAIL':'DERISK');
    assert.ok(b.position.units>=buy.units*.36);
    assert.equal(tick(b,price,policy.holdMs+10).type,'WAIT');
    assert.equal(tick(b,price,policy.holdMs+10000).type,'HOLD');
    assert.equal(b.cash,5000-buy.cents+sale.cents);
  }
});

test('tail trail stop never falls when distance widens above 4×; stale and paused highs are ignored',()=>{
  const b=initialBook();
  tick(b,1,0);
  let stop=0;
  for (const [i,price] of [1.8,2.2,3.99,4,4.1].entries()) {
    tick(b,price,10000*(i+1));
    assert.ok(b.position.stopPrice>=stop);
    stop=b.position.stopPrice;
  }
  b.paused=true;
  assert.equal(tick(b,20,90000).type,'PAUSED');
  b.paused=false;
  assert.equal(processTick(b,{...pool,price:30},{...swap,price:30,at:now+120000},now+300000).type,'WAIT');
  assert.equal(b.position.high,4.1);
  assert.equal(b.position.stopPrice,stop);
  assert.equal(tick(b,stop,320000).type,'SELL');
});

test('no-new-high inactivity cannot close Dynamic before DERISK',()=>{
  const b=initialBook();
  tick(b,1,0);
  tick(b,1.4,policy.holdMs);
  assert.equal(tick(b,1.31,policy.holdMs+policy.idleMs).type,'HOLD');
  assert.equal(b.position.stage,'START');
});

test('legacy positions keep their original exit plan',()=>{
  const p=openPosition(750,1,now,true);
  assert.equal(advance(p,1.19,now+120000).reason,'Take half');
  assert.equal(exitPlan(p).left,.5);
  assert.equal(advance(p,2.63,now+950000).reason,'Time limit');
  assert.equal(p.units,0);
});

test('lab compares the same horizon including fees and never assumes future candles',()=>{
  const [rise,reverse]=scenarios(750);
  const doubled=rise.path.find(q=>q.multiple===2);
  assert.ok(doubled.dynamic.returned>=750);
  assert.equal(doubled.dynamic.stage,'DERISK');
  assert.equal(doubled.timer15.stage,'DERISK');
  assert.equal(doubled.timer45.stage,'DERISK');
  const archived=comparePath(reverse.path.map(p=>({time:p.ms,price:p.multiple})),750,true);
  assert.ok(archived.at(-1).runner.pnl<archived.at(-1).legacy.pnl);
  const prices=[1,1.25,1.38,1.9,2,4,5.3,3];
  const quotes=prices.map((price,i)=>({price,time:now+100000*i}));
  const path=comparePath(quotes,750);
  const b=initialBook();
  prices.forEach((v,i)=>{
    tick(b,v,i*100000);
    assert.equal(path[i].dynamic.pnl,equity(b)-5000);
    assert.deepEqual(comparePath(quotes.slice(0,i+1),750).at(-1),path[i]);
  });
});

test('a restart preserves the runner, price path and cash without a second recovery',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nova-runner-'));
  const filename=join(dir,'test.sqlite');
  let price=1,at=now-30000;
  const source={
    discover:async()=>({pools:[{...pool,price}],warnings:[]}),
    inspectLiquidity:otherDex,
    inspectMints:async()=>new Map([[pool.mint,pool.contract]]),
    detail:async()=>({swap:{...swap,price,at},swaps:signalRows(at),bars:[]})
  };
  let desk=createDesk(filename,source);
  t.after(()=>{desk.close();unlinkSync(filename);rmdirSync(dir)});
  await desk.scan();
  price=2;at+=10000;
  await desk.scan();
  const remaining=desk.state().exit.left;
  desk.close();
  desk=createDesk(filename,source);
  assert.equal(desk.state().exit.stage,'DERISK');
  await desk.scan();
  assert.equal(desk.history().length,2);
  assert.equal(desk.state().exit.left,remaining);
  assert.equal(desk.state().book.cash,5004);
  desk.pause(true);
  price=8;at+=10000;
  await desk.scan();
  desk.pause(false);
  price=1.4;at+=10000;
  await desk.scan();
  const report=desk.lab().recorded[0];
  assert.deepEqual(report.path.map(s=>s.multiple),[1,2,1.4]);
  assert.equal(report.open,true);
  assert.equal(report.path.at(-1).dynamic.action,'Hold');
});

test('pulse compares equal windows, deduplicates quotes and counts distinct first-time buyers',()=>{
  const rows=signalRows();
  const report=assess(pool,[...rows,...rows,{...rows[0],at:now+1000,volume:90000},
    {...rows[6],id:'other',volume:5e6},{...rows[9],mint:'other',volume:5e6}],now);
  const p=report.pulse;
  assert.equal(p.status,'READY');
  assert.equal(p.seconds,60);
  assert.equal(p.previous.volume,90);
  assert.equal(p.current.volume,180);
  assert.equal(p.acceleration,2);
  assert.equal(p.score,3);
  assert.equal(p.fresh,7);
  assert.equal(p.large.net,90);
  rows[0].wallet=rows[1].wallet;
  rows[2].wallet=rows[9].wallet;
  rows[18].side='buy';
  rows[18].wallet=rows[3].wallet;
  const combined=assess(pool,rows,now).pulse;
  assert.equal(combined.current.buyers,6);
  assert.equal(combined.fresh,4);
  assert.equal(combined.large.top[0].net,60);
});

test('pulse falls back to shorter intervals only with enough history and quality',()=>{
  const pulse=rows=>assess(pool,rows,now).pulse;
  for (const [step,seconds] of [[3500,30],[1750,15]]) {
    const p=pulse(signalRows().map((r,i)=>({...r,at:now-step*i})));
    assert.equal(p.seconds,seconds);
    assert.equal(p.current.count,9);
    assert.equal(p.previous.count,9);
  }
  assert.equal(pulse(flowRows()).status,'UNKNOWN');
  assert.equal(pulse(signalRows(now-policy.maxLag-1)).status,'UNKNOWN');
  const missing=signalRows();
  missing[5].wallet=null;
  missing[5].volume=60;
  assert.equal(pulse(missing).reason,'Low window coverage');
  const small=signalRows().map((r,i)=>i>=9?{...r,volume:1}:r);
  assert.equal(pulse(small).reason,'Low base volume');
  const exact=signalRows();
  exact[9].at=now-60000;
  exact[18].at=now-120000;
  assert.equal(pulse(exact).previous.count,9);
  assert.equal(pulse(exact).current.count,9);
});

test('repeat-size prints cannot manufacture a pulse or supply the execution quote',()=>{
  const rows=signalRows();
  for (const i of [0,1,2,3,4,5]) {
    rows[i].wallet=address(50);
    rows[i].volume=3;
  }
  const r=assess(pool,rows,now);
  assert.equal(r.flow.repeatGroups,1);
  assert.equal(r.pulse.current.excluded,6);
  assert.equal(r.pulse.current.volume,45);
  assert.equal(r.pulse.status,'UNKNOWN');
  const clean=assess(pool,signalRows(),now);
  assert.equal(processTick(initialBook(),pool,{...swap,hash:'unverified'},now,clean).type,'WAIT');
  assert.equal(processTick(initialBook(),pool,{...swap,at:now-1},now,clean).type,'WAIT');
  assert.equal(processTick(initialBook(),pool,swap,now,{...clean,pulse:null}).type,'WAIT');
});

test('top sellers veto two positive factors and cannot veto an exit',()=>{
  const rows=signalRows().map((s,i)=>i>=9?s:{...s,side:i<3?'sell':'buy',volume:i<3?56:35});
  const risk=assess(pool,rows,now);
  assert.equal(risk.status,'OK');
  assert.equal(risk.pulse.score,2);
  assert.ok(risk.pulse.current.buyShare>.55);
  assert.equal(risk.pulse.large.net,-168);
  const b=initialBook();
  assert.equal(processTick(b,pool,swap,now,risk).reason,'Large sellers');
  assert.deepEqual(b,initialBook());
  tick(b,1,0);
  assert.equal(processTick(b,{...pool,price:.85},{...swap,price:.85,at:now+30000},now+30000,risk).type,'STOP');
});

test('weak pulse waits even for 10/10 and buy-side volume must confirm',()=>{
  const rows=signalRows().map((s,i)=>({...s,volume:10,side:i%2?'sell':'buy'}));
  const b=initialBook();
  const watch=assess(pool,rows,now);
  assert.equal(watch.pulse.large.top.length,0);
  assert.equal(watch.pulse.status,'WATCH');
  assert.equal(processTick(b,pool,swap,now,watch).type,'WAIT');
  const mixed=signalRows();
  for (let i=0;i<9;i++) {
    mixed[i].side=i<2 || i===3?'buy':'sell';
    mixed[i].volume=i<2?40:i===2?36:19;
  }
  const weak=assess(pool,mixed,now);
  assert.equal(weak.pulse.score,2);
  assert.equal(weak.pulse.reason,'Weak buy volume');
  assert.equal(processTick(b,pool,swap,now,weak).type,'WAIT');
  assert.deepEqual(b,initialBook());
});

test('a second qualified pool can win without a fourth market request or two fills',async t=>{
  const second={...pool,id:address(71),mint:address(72),name:'SECOND',volume:2000};
  const calls=[];
  const desk=createDesk(':memory:',{
    discover:async()=>({pools:[pool,second],warnings:[],requestChart:true}),
    inspectLiquidity:otherDex,
    inspectMints:async()=>new Map([[pool.mint,pool.contract],[second.mint,{...pool.contract,mint:second.mint}]]),
    detail:async (p,chart)=>{
      calls.push([p.id,chart]);
      const match=s=>({...s,id:p.id,mint:p.mint});
      return {swap:match(swap),swaps:(p.id===pool.id?flowRows():signalRows()).map(match),bars:[]};
    }
  });
  t.after(()=>desk.close());
  await desk.scan();
  assert.deepEqual(calls,[[pool.id,false],[second.id,false]]);
  assert.equal(desk.state().pools[0].signal.status,'UNKNOWN');
  assert.equal(desk.state().focus,second.id);
  assert.equal(desk.history()[0].pulse.score,3);
  assert.equal(desk.history()[0].id,second.id);
  await desk.scan();
  assert.deepEqual(calls.slice(2),[[second.id,false],[pool.id,false]]);
  assert.equal(calls.length,4);
  assert.equal(desk.history().length,1);
});

function tracking(t,history=[]) {
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE trades(seq INTEGER PRIMARY KEY,body TEXT)');
  for (const trade of history) db.prepare('INSERT INTO trades(body) VALUES(?)').run(JSON.stringify(trade));
  t.after(()=>db.close());
  return {tracker:createTracker(db),db};
}
const skip=(now,pools=[pool])=>({now,pools,focus:pools[0],decision:{type:'BLOCK',reason:'Single wallet ≥45%'}});
const sell=(time,price=1)=>({...pool,type:'SELL',reason:'Trailing exit',price,time,total:300});
const watchDay=86400000;

test('skip retains its initial reason and uses unique mints for cumulative 2×, 5× and 10× totals',t=>{
  const {tracker}=tracking(t);
  const a={...pool,signal:{score:1,top1:.55,volume:300,leader:address(0)}};
  const b={...pool,id:address(2),mint:address(3),reason:'AGE 1 min'};
  tracker.scan(skip(now,[a,b,{...a,id:address(4)}]));
  assert.equal(tracker.report().summary.sampled,0);
  tracker.scan(skip(now+60000,[{...a,price:2},{...b,price:4.999}]));
  tracker.scan(skip(now+120000,[{...a,price:10},{...b,price:1}]));
  tracker.scan(skip(now+180000,[a,b]));
  const r=tracker.report({},now+300000);
  assert.deepEqual({...r.summary},{total:2,sampled:2,active:2,pending:0,x2:2,x5:1,x10:1});
  const reason=r.causes.find(c=>c.cause==='Single wallet ≥45%');
  assert.deepEqual({...reason},{cause:'Single wallet ≥45%',total:1,sampled:1,doubled:1,x5:1,x10:1});
  assert.equal(r.rows[0].reason,'Single wallet ≥45%');
  assert.equal(r.rows[0].info.top1,.55);
  assert.equal(r.rows[0].peakAt,now+120000);
  assert.equal(tracker.report({cause:'AGE',threshold:5}).count,0);
  assert.equal(tracker.report({kind:'SOLD'}).count,0);
  assert.equal(tracker.report({threshold:10}).count,1);
  assert.equal(tracker.report({search:pool.mint}).count,1);
});

test('later purchase closes skip, excludes held prices and partial sales, then resets from the actual exit',t=>{
  const {tracker}=tracking(t);
  tracker.scan(skip(now));
  const event=(type,price,time)=>tracker.scan({now:time,pools:[{...pool,price}],held:type==='BUY'?null:pool,
    decision:{type,event:{...sell(time,price),type}}});
  event('BUY',11,now+50000);
  event('PARTIAL',15,now+100000);
  assert.equal(tracker.report().count,1);
  event('SELL',20,now+150000);
  tracker.scan(skip(now+200000,[{...pool,price:100}]));
  const result=tracker.report({},now+300000);
  assert.equal(result.count,2);
  assert.equal(result.summary.total,1);
  assert.equal(result.summary.x5,1);
  assert.equal(result.summary.x10,0);
  assert.equal(tracker.report({kind:'SKIP'}).summary.x2,0);
  assert.equal(tracker.report({kind:'SOLD'}).rows[0].base,20);
});

test('missed moves rank observed peaks ahead of unpriced decisions and can sort by time',t=>{
  const {tracker}=tracking(t);
  tracker.scan(skip(now));
  tracker.scan(skip(now+70000,[{...pool,price:1.75}]));
  tracker.scan(skip(now+120000,[{...pool,id:address(75),mint:address(76)}]));
  assert.equal(tracker.report().rows[0].peak,1.75);
  assert.equal(tracker.report({sort:'recent'}).rows[0].mint,address(76));
});

test('existing sales import once and backfill uses only complete candles after exit and before re-entry',async t=>{
  const start=Math.floor(now/300000)*300000-1800000;
  const {tracker,db}=tracking(t,[sell(start+60000),{...sell(start+980000),type:'BUY'}]);
  assert.equal(createTracker(db).report().count,1);
  const task=tracker.next(now);
  assert.equal(tracker.report({},now).summary.pending,1);
  await tracker.backfill(task,async()=>[
    {at:start,high:100,volume:1000},
    {at:start+300000,high:5,volume:5},
    {at:start+600000,high:11,volume:0},
    {at:start+900000,high:30,volume:3000}],now);
  const r=tracker.report();
  assert.equal(r.rows[0].peak,5);
  assert.equal(r.rows[0].source,'Gecko 5m high');
  assert.equal(r.rows[0].samples,1);
  assert.equal(r.summary.active,0);
  assert.equal(r.summary.pending,0);
  assert.equal(r.summary.x10,0);
  assert.equal(tracker.next(now),undefined);
});

test('tracking is separate from fills, ignores unrelated pairs, paused entries and late data',async t=>{
  const {tracker}=tracking(t);
  tracker.scan({...skip(now),paused:true});
  assert.equal(tracker.report().count,0);
  tracker.scan(skip(now));
  const quote={chainId:'solana',pairAddress:pool.id,priceUsd:'10',liquidity:{usd:5000},txns:{m5:{buys:2,sells:1}},
    baseToken:{address:pool.mint},quoteToken:{address:'So11111111111111111111111111111111111111112'}};
  const valid=pairPrices([quote,{...quote,baseToken:{address:address(1)}},{...quote,pairAddress:address(1)},
    {...quote,quoteToken:{address:address(50)}},{...quote,liquidity:null},{...quote,priceUsd:'NaN'},
    {...quote,chainId:'other'},{...quote,txns:{m5:{buys:0,sells:0}}}],[pool]);
  assert.equal(valid.length,1);
  await tracker.poll(async()=>{throw Error('offline')},now+61000);
  assert.equal(tracker.report().warning,'offline');
  await tracker.poll(async()=>({time:now+200000,quotes:valid}),now+200000);
  assert.equal(tracker.report().summary.x10,1);
  await tracker.poll(async()=>({time:now+watchDay,quotes:[{...valid[0],price:50}]}),now+watchDay-1);
  assert.equal(tracker.report({},now+watchDay).rows[0].peak,10);
  assert.equal(tracker.report({},now+watchDay).summary.active,0);
});

test('active Pump.fun prices may lack reported liquidity but require volume and a matching market',()=>{
  const pair={chainId:'solana',pairAddress:pool.id,priceUsd:'3.4',dexId:'pumpfun',txns:{m5:{buys:1,sells:0}},
    baseToken:{address:pool.mint},quoteToken:{address:'So11111111111111111111111111111111111111112'},volume:{m5:125}};
  const quotes=pairPrices([pair,{...pair,volume:{}},{...pair,txns:{}},{...pair,liquidity:{usd:0}},
    {...pair,dexId:'pumpswap'},{...pair,baseToken:{address:address(71)}}],[pool]);
  assert.deepEqual(quotes,[{id:pool.id,mint:pool.mint,price:3.4,liquidity:null}]);
});

test('large tracking queues give capacity to older skips, first observations and active candidates',async t=>{
  const {tracker}=tracking(t);
  const items=Array.from({length:80},(_,i)=>({...pool,mint:address(i+1),id:address(i+101)}));
  tracker.scan(skip(now-900000,items.slice(0,40)));
  tracker.scan(skip(now-400000,items.slice(40,70).map(p=>({...p,signal:{score:1}}))));
  tracker.scan(skip(now-90000,items.slice(70)));
  let batch;
  await tracker.poll(async targets=>{batch=targets;return {time:now,quotes:[]}},now);
  assert.equal(new Set(batch.map(t=>t.seq)).size,25);
  assert.equal(batch.filter(t=>t.priority).length,10);
  assert.equal(batch.filter(t=>t.started===now-90000).length,6);
  assert.equal(batch.filter(t=>t.started===now-900000).length,9);
});

test('45% threshold is on two-sided turnover after deduplication, not supply or net volume',()=>{
  const rows=flowRows().map((r,i)=>({...r,wallet:i<2?address(0):r.wallet,volume:i<2?405:55}));
  const risk=assess(pool,rows,now);
  assert.equal(risk.flow.top1,.45);
  assert.equal(risk.flow.top[0].net,0);
  assert.equal(risk.reason,'Single wallet ≥45%');
  rows[0].volume--;
  assert.equal(assess(pool,rows,now).status,'OK');
});

test('history bars reject malformed candles, deduplicate timestamps and request base USD',async()=>{
  const bars=await historyBars(pool.id,now,async url=>{
    assert.match(url,/aggregate=5.*currency=usd.*token=base/);
    return {attributes:{ohlcv_list:[[300,1,2,1,1,4],[300,1,3,1,1,5],[600,1,2,1,5,4],[900,1,9,1,1,0]]}};
  });
  assert.deepEqual(bars,[{at:300000,high:3,volume:5}]);
});

test('Lab timers remain separate while Dynamic ignores time and weak Pulse exits',()=>{
  const quotes=[[0,1],[15,1.1,'growth'],[20,1.12,'support'],[25,1.18,'neutral'],[44,1],[45,1.15]]
    .map(([min,price,kind])=>({price,time:min*60000,flow:{kind,end:min*60000}}));
  const path=comparePath(quotes,750);
  assert.equal(path[1].timer15.action,'Time limit');
  assert.notEqual(path[1].dynamic.action,'Time limit');
  assert.equal(path[2].dynamic.stage,'START');
  assert.equal(path[3].dynamic.stage,'START');
  assert.equal(path[4].timer45.stage,'START');
  assert.equal(path[5].timer45.action,'Time limit');
  assert.equal(path[5].dynamic.stage,'START');
  assert.equal(path[5].timer15.elapsed,15*60000);
  assert.equal(path[5].timer15.pnl,path[1].timer15.pnl);
  const old=openPosition(750,1,now);
  delete old.strategy;
  delete old.reviewAt;
  assert.equal(advance(old,1.1,now+900000,{kind:'growth'}).reason,'Time limit');
  assert.equal(exitPlan(old).strategy,'timer15');
});

test('Dynamic ignores weak Pulse; a reserve-backed large-seller BLOCK exits immediately',()=>{
  const p=openPosition(750,1,now);
  const update=(s,price,kind)=>advance(p,price,now+s*1000,{kind,end:now+s*1000});
  assert.equal(update(60,1,'selling'),null);
  assert.equal(update(61,1,'selling'),null);
  assert.equal(update(125,1,'unknown'),null);
  assert.equal(update(200,1,'fading'),null);
  assert.equal(update(450,1,'fading'),null);
  const stopped=openPosition(750,1,now);
  assert.equal(advance(stopped,.85,now+70000).reason,'Stop threshold');
  const selling=openPosition(750,1,now);
  const exit=advance(selling,1,now+70000,{kind:'selling',reserveDrop:true});
  assert.equal(exit.reason,'Large sellers + reserve drop');
});

test('incomplete or unrelated samples cannot vote, fading requires falling volume, fewer buyers and sell pressure',()=>{
  const report=assess(pool,signalRows(),now);
  assert.equal(exitSignal(pool,swap,now,report).kind,'growth');
  assert.equal(exitSignal(pool,{...swap,hash:'other'},now,report).kind,'unknown');
  assert.equal(exitSignal(pool,swap,now+1,report).kind,'unknown');
  report.pulse.status='WATCH';
  report.pulse.acceleration=.5;
  report.pulse.current.buyers=0;
  report.pulse.current.buyShare=.3;
  assert.equal(exitSignal(pool,swap,now,report).kind,'fading');
  report.pulse.current.buyShare=.6;
  assert.equal(exitSignal(pool,swap,now,report).kind,'support');
  report.pulse.votes.leaders=false;
  assert.equal(exitSignal(pool,swap,now,report).kind,'neutral');
});

test('trial ledger follows the Dynamic tail through missing pool, pause and restart',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nova-trials-'));
  const filename=join(dir,'test.sqlite');
  let at=now,price=1,visible=true,selling=false,wrong=false;
  const source={
    discover:async()=>({pools:visible?[{...pool,price}]:[],warnings:[],requestChart:true}),
    inspectLiquidity:otherDex,
    inspectMints:async()=>new Map([[pool.mint,pool.contract]]),
    detail:async()=>{
      const rows=signalRows(at);
      if (selling) for (const s of rows.slice(0,3)) s.side='sell';
      return {swap:{...swap,at,price},swaps:rows,bars:[]};
    },
    fetchPairs:async()=>({time:at,quotes:[{...pool,price,mint:wrong?address(9):pool.mint}]})
  };
  let desk=createDesk(filename,source,()=>at);
  t.after(()=>{desk.close();unlinkSync(filename);rmdirSync(dir)});
  const step=async(m,v)=>{at=now+m*60000;price=v;await desk.scan()};
  await step(0,1);
  await step(15,1.11);
  assert.equal(desk.state().exit.deadline,null);
  selling=true;
  await step(16,1.12);
  assert.equal(desk.state().type,'HOLD');
  assert.equal(desk.state().reason,'Holding to 1.8×');
  desk.close();
  desk=createDesk(filename,source,()=>at);
  await step(17,1.09);
  assert.equal(desk.state().book.position.stage,'START');
  assert.equal(desk.lab().summary.open,1);
  assert.equal(desk.lab().summary.closed,0);
  assert.equal(desk.lab().recorded[0].path.at(-1).timer45.stage,'START');
  desk.close();
  desk=createDesk(filename,source,()=>at);
  visible=false;
  desk.pause(true);
  await step(18,.3);
  desk.pause(false);
  wrong=true;
  await step(19,.3);
  assert.equal(desk.lab().recorded[0].count,4);
  wrong=false;
  visible=true;
  await step(25,2.2);
  await step(25,8);
  await step(28,1.4);
  const {recorded:[r],summary}=desk.lab();
  assert.equal(r.open,false);
  assert.deepEqual(r.path.map(q=>q.multiple),[1,1.11,1.12,1.09,2.2,1.4]);
  assert.equal(r.path.at(-1).dynamic.action,'Trailing exit');
  assert.equal(r.path.at(-1).timer45.action,'Trailing exit');
  assert.equal(summary.closed,1);
  assert.equal(summary.scores.timer15.x2,1);
  assert.equal(summary.scores.timer45.x2,0);
  assert.equal(summary.scores.dynamic.x2,0);
  assert.equal(summary.scores.dynamic.held,28*60000);
  assert.equal(summary.scores.dynamic.net,desk.history()[0].total);
  assert.equal(summary.scores.dynamic.net,r.path.at(-1).dynamic.pnl);
  assert.equal(summary.scores.timer45.net,r.path.at(-1).timer45.pnl);
  assert.equal(desk.history().length,3);
  assert.equal(desk.state().book.cash,5000+desk.history()[0].total);
});

test('matched totals exclude unfinished trades, preserve drawdown and count thresholds only after full exit',()=>{
  const run=newRun(750,{price:1,time:0});
  const unfinished=structuredClone(run);
  for (const [minutes,price] of [[0,1],[15,1.15],[20,10],[30,4]]) stepRun(run,{time:minutes*60000,price});
  const {scores,closed,open}=totals([run,unfinished]);
  assert.equal(closed,1);
  assert.equal(open,1);
  assert.equal(scores.dynamic.x10,0);
  assert.equal(scores.timer15.x5,1);
  assert.equal(scores.timer45.x2,0);
  assert.ok(scores.timer45.drawdown>0);
});

function dualMarket() {
  const pools=[pool,{...pool,id:address(71),mint:address(72),name:'SECOND',volume:2200},
    {...pool,id:address(73),mint:address(74),name:'THIRD',volume:1800}].map(p=>({...p}));
  const feed={now,visible:pools.slice(0,2),fail:null,requests:[],checked:[],
    discover:async()=>({pools:feed.visible,warnings:[],checked:feed.checked,requestChart:true}),
    inspectLiquidity:otherDex,
    inspectMints:async ps=>new Map(ps.map(p=>[p.mint,{...pool.contract,mint:p.mint}])),
    detail:async p=>{
      feed.requests.push(p.id);
      if (p.id===feed.fail) throw Error('unavailable');
      const match=s=>({...s,price:p.price,id:p.id,mint:p.mint});
      return {swap:match({...swap,at:feed.now}),swaps:signalRows(feed.now).map(match),bars:[]};
    }
  };
  return {pools,feed,clock:()=>feed.now};
}

test('two positions share cash, keep separate quotes, both stop on the same scan after restart',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'nova-dual-'));
  const filename=join(dir,'desk.sqlite');
  const {pools:[a,b,c],feed,clock}=dualMarket();
  let desk=createDesk(filename,feed,clock);
  t.after(()=>{desk.close();unlinkSync(filename);rmdirSync(dir)});
  await desk.scan();
  assert.equal(desk.state().book.positions.length,1);
  feed.now+=68000;
  await desk.scan();
  const positions=desk.state().book.positions;
  assert.equal(positions.length,2);
  assert.deepEqual(positions.map(p=>p.initialCost),[750,637]);
  assert.equal(desk.state().book.cash,3613);
  assert.equal(desk.lab().summary.open,2);
  assert.equal(desk.missed().summary.active,0);
  desk.close();
  desk=createDesk(filename,feed,clock);
  assert.deepEqual(desk.state().book.positions,positions);
  feed.now+=68000;
  feed.visible=[a,b,c];
  a.price=1.3;
  b.price=1.03;
  await desk.scan();
  assert.equal(desk.history().length,2);
  assert.deepEqual(desk.state().book.positions.map(p=>p.stage),['START','START']);
  assert.equal(desk.missed({search:c.name}).rows[0].reason,'Position occupied');
  feed.now+=68000;
  a.price=.89;
  b.price=.8;
  await desk.scan();
  assert.equal(desk.state().book.positions.length,0);
  const closed=desk.history().filter(r=>r.total!=null);
  assert.equal(closed.length,2);
  assert.equal(desk.missed({kind:'SOLD'}).count,2);
  const net=closed[0].total+closed[1].total;
  assert.equal(desk.state().equity,5000+net);
  assert.equal(desk.lab().summary.closed,2);
  assert.equal(desk.lab().summary.scores.dynamic.net,net);
});

test('one quote failure leaves the other stop operational and does not manufacture an exit',async t=>{
  const {pools:[a,b],feed,clock}=dualMarket();
  const desk=createDesk(':memory:',feed,clock);
  t.after(()=>desk.close());
  await desk.scan();
  feed.now+=68000;
  await desk.scan();
  feed.now+=68000;
  feed.fail=a.id;
  b.price=.65;
  await desk.scan();
  const state=desk.state();
  assert.equal(state.holdings.length,1);
  assert.equal(state.holdings[0].status,'WAIT');
  assert.equal(state.holdings[0].mint,a.mint);
  assert.equal(desk.history()[0].mint,b.mint);
  assert.equal(desk.history()[0].type,'STOP');
});

test('a stale zero-liquidity pool frees capacity, preserves units, cannot re-buy the mint and can recover',async t=>{
  const {pools:[a,b,c],feed,clock}=dualMarket();
  const desk=createDesk(':memory:',feed,clock);
  t.after(()=>desk.close());
  feed.visible=[a];
  await desk.scan();
  const first=desk.state().book.position;
  feed.now+=policy.inactiveMs+5000;
  const empty={...a,price:80000,liquidity:0,volume:0,buys:0,sells:0};
  const copy={...a,id:address(84)};
  feed.visible=[empty,copy,b];
  await desk.scan();
  const snapshot=desk.state();
  assert.equal(snapshot.book.parked.length,1);
  assert.equal(snapshot.book.parked[0].units,first.units);
  assert.equal(snapshot.book.parked[0].mark,first.mark);
  assert.equal(snapshot.holdings[1].value,0);
  assert.equal(snapshot.book.positions[0].mint,b.mint);
  assert.equal(snapshot.book.cash,3613);
  assert.equal(snapshot.equity,4244);
  assert.equal(snapshot.book.losses+snapshot.book.wins,0);
  assert.equal(desk.history().length,2);
  feed.now+=68000;
  feed.visible=[empty,b,c];
  await desk.scan();
  assert.equal(desk.state().book.positions.length,2);
  feed.now+=68000;
  feed.visible=[a,b,c];
  b.price=.7;
  await desk.scan();
  assert.equal(desk.state().book.parked.length,1);
  a.price=.8;
  feed.now+=68000;
  await desk.scan();
  assert.equal(desk.state().book.parked.length,0);
  assert.equal(desk.history()[0].mint,a.mint);
  assert.equal(desk.history()[0].type,'STOP');
  assert.equal(desk.history()[0].price,.8);
  assert.equal(desk.lab().summary.closed,2);
});

test('an original single holding migrates in place and network failures never count as missing pools',()=>{
  const b=initialBook();
  tick(b,1,0);
  tick(b,1.3,80000);
  delete b.position.strategy;
  delete b.position.reviewAt;
  const before=equity(b);
  const next=restoreBook(structuredClone(b));
  assert.equal(equity(next),before);
  assert.equal(snapshot(next)[0].exit.strategy,'timer15');
  const late=now+1200000;
  for(let i=0;i<5;i++) checkInventory(next,[],[],late+i*68000);
  assert.equal(next.positions.length,1);
  next.paused=true;
  checkInventory(next,[{...pool,liquidity:0}],[],late);
  next.paused=false;
  for(let i=0;i<2;i++) checkInventory(next,[],[pool.id],late+i*68000);
  assert.equal(next.positions.length,1);
  checkInventory(next,[],[pool.id],late+136000);
  assert.equal(next.parked[0].unpriced,'Pool missing');
  assert.equal(equity(next),b.cash);
  assert.equal(next.parked[0].returned,b.position.returned);
});

import {inspectLiquidity,observeLP,lpCheck,classifyLP,PUMP_AMM} from './liquidity.mjs';
import {caseOpened,withdrawalStudy} from './incident.mjs';

const ryPool={id:'Gd7d2VisGg7XHT5XLdMAqKjgCtLrTyvMTiJzrtPkvR3b',mint:'HVLJ4L2WzkQHi2oWtaZoQNpjYBDQsVzCALD6HRLmpump',dex:'pumpswap'};
const ryLP='5kywPSKSRLsDX9giyWYUK1safBH5Z5hr7buquS1Bb8Qc';
const solVault='BNnsXszpjkyxCAYLb5v3RPJC3xzPDsJqe6YUfPnqiR7G';
const lpData=(p,slot,supply='1000',issued='100',lamports='10000000000')=>({
  ...classifyLP(supply,issued,lamports),id:p.id,mint:p.mint,lpMint:ryLP,slot
});

test('PumpSwap RPC binds the correct SOL vault in both orientations, including RYOSHI',async()=>{
  // Original pool header after the second withdrawal.
  const data=Buffer.from('8ZptBBGxbbz/AABtTesXNIhN3remcoHNkYDQXkQPVxjVFCoEFNjD7mFxcAabiFf+q4GE+2h/Y0YYwDXaxDncGus7VZig8AAAAAAB9P0Rwp+k9Vha+HhaD7cCMBORw+pKvyCfHixQU0ERW29GsxonWL04uiWdoXylTPoajWcTWNNqDcX2NsAStLJ7hZop7tuz6jOGsp4VA9AFIVTDJatrdXYKzZtWMY8FCqLTDVsskL29Blvjai+IFOvM+mqQST0qk+DrrJfRWxqlWlpkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==','base64');
  for (const flip of [false,true]) {
    const b=Buffer.from(data);
    if (flip) for (const i of [43,139]) {
      data.copy(b,i,i+32,i+64);
      data.copy(b,i+32,i,i+32);
    }
    const a={owner:PUMP_AMM,executable:false,data:[b.toString('base64'),'base64']};
    const lp=mintAccount({mintAuthority:ryPool.id,supply:'0',decimals:9},TOKEN_2022);
    const vault={owner:SPL,executable:false,data:{parsed:{type:'account',info:{
      mint:'So11111111111111111111111111111111111111112',owner:ryPool.id,state:'initialized',
      tokenAmount:{amount:'60005',decimals:9}
    }}}};
    const request=async(method,[keys,opts])=>{
      assert.equal(method,'getMultipleAccounts');
      if (opts.encoding==='base64') return {value:[a],context:{slot:77}};
      assert.deepEqual(keys,[ryPool.id,ryLP,solVault]);
      assert.equal(opts.minContextSlot,77);
      return {value:[a,lp,vault],context:{slot:78}};
    };
    const read=async p=>(await inspectLiquidity([p],request)).get(p.id);
    const r=await read(ryPool);
    assert.equal(r.supply,'100');
    assert.equal(r.sol,.000060005);
    assert.equal(r.status,'BLOCK');
    assert.equal(r.empty,true);
    vault.data.parsed.info.owner=address(1);
    assert.equal((await read(ryPool)).status,'UNKNOWN');
    assert.equal((await read({...ryPool,mint:address(1)})).status,'UNKNOWN');
    assert.equal((await inspectLiquidity([ryPool],async()=>{throw Error('offline')})).get(ryPool.id).status,'UNKNOWN');
  }
});

test('LP risk cannot be bypassed by high score or a previously OK report',()=>{
  const ready=assess(pool,signalRows(),now);
  const blocked={...pool,lp:lpData(pool,100,'1000','200')};
  assert.equal(ready.pulse.status,'READY');
  assert.equal(assess(blocked,signalRows(),now).status,'BLOCK');
  assert.equal(rank([blocked],initialBook(),now)[0].reason,'Unburned LP ≥20%');
  const book=initialBook();
  assert.equal(processTick(book,blocked,swap,now,ready).type,'BLOCK');
  for (const lp of [null,{...pool.lp,id:address(4)},lpData(pool,101,'50','52')])
    assert.equal(processTick(book,{...pool,lp},swap,now,ready).type,'WAIT');
  assert.equal(book.cash,5000);
  assert.equal(processTick(book,{...pool,lp:lpData(pool,102,'1000','199')},swap,now,ready).type,'BUY');
  assert.equal(lpCheck(pool),null);
  assert.equal(classifyLP('11357816691600','11357816691500','129000000000').status,'BLOCK');
});

test('LP pressure uses pool supply, ignores burns, price swings and old slots, persists across restart',()=>{
  const watch=(old,slot,supply,issued,sol)=>observeLP(old,{...pool,lp:lpData(pool,slot,supply,issued,sol)},now+slot);
  const first=watch(null,100,'1000','190');
  const burn=watch(first,101,'1000','0','200000000');
  assert.equal(burn.alert,null);
  assert.equal(burn.drop,0);
  assert.equal(watch(burn,99,'100','5'),burn);
  const add=watch(burn,102,'1250','250');
  assert.match(add.alert,/Unburned/);
  const prior=watch(null,111,'2000','2000');
  // Simulate an existing pre-guard position where only the LP baseline was recorded.
  const guard=watch({lpMint:prior.lpMint,slot:prior.slot,high:prior.high},112,'1500','1500');
  assert.equal(guard.drop,.25);
  assert.match(guard.alert,/withdrawal/);
  const saved=JSON.parse(JSON.stringify(guard));
  assert.equal(watch(saved,113,'1550','0').detected,guard.detected);
});

test('alert waits through stale, missing and prior swaps; then closes once even on a runner',()=>{
  const b=initialBook();
  tick(b,1,0);
  tick(b,4.1,68000);
  assert.equal(b.position.stage,'TAIL');
  b.position.guard={lpMint:ryLP,high:'1000',slot:1};
  const p={...pool,price:4.2,lp:lpData(pool,2,'750','750')};
  const order={...swap,price:4.2,at:now+130000};
  const before=b.cash;
  assert.equal(processTick(b,p,null,now+136000).type,'WAIT');
  assert.equal(b.position.guard.detected,now+136000);
  assert.equal(processTick(b,p,order,now+140000).type,'WAIT');
  assert.equal(processTick(b,{...p,lp:null},{...order,at:now+150000},now+150000).type,'WAIT');
  assert.equal(processTick(b,p,{...order,at:now+150000},now+250000).type,'WAIT');
  assert.equal(b.cash,before);
  const sold=processTick(b,{...p,lp:{...p.lp,slot:3}},{...order,at:now+251000},now+252000);
  assert.equal(sold.type,'SELL');
  assert.equal(sold.event.guard.drop,.25);
  assert.equal(b.position,null);
  assert.equal(b.cash,before+sold.event.cents);
});

test('depleted WSOL prevents phantom fills and parks after distinct confirmations, even with cached USD',()=>{
  const b=initialBook();
  tick(b,1,0);
  const empty={...pool,lp:lpData(pool,10,'100','0','5')};
  assert.equal(processTick(b,empty,{...swap,at:now+68000},now+68000).type,'WAIT');
  assert.equal(equity(b),b.cash);
  const book=restoreBook(b);
  assert.equal(checkInventory(book,[empty],[],now+136000).length,0);
  empty.lp.slot++;
  assert.equal(checkInventory(book,[empty],[],now+204000).length,1);
  assert.equal(book.cash,4250);
  assert.equal(book.parked.length,1);
  assert.equal(book.positions.length,0);
});

test('two positions, only one LP alert; all three trials match that paper exit',async t=>{
  const {pools:[a],feed,clock}=dualMarket();
  let step=0;
  feed.inspectLiquidity=async ps=>new Map(ps.map(p=>[p.id,lpData(p,100+step,'1000',p.id===a.id && step>=2?'300':'100')]));
  const desk=createDesk(':memory:',feed,clock);
  t.after(()=>desk.close());
  for (;step<4;step++) {
    feed.now+=68000;
    await desk.scan();
    if (step===2) assert.equal(desk.state().book.positions.length,2);
  }
  assert.equal(desk.state().book.positions.length,1);
  assert.equal(desk.history()[0].id,a.id);
  const exit=desk.lab().recorded.find(r=>r.name===a.name).path.at(-1);
  for (const key of ['dynamic','timer15','timer45']) {
    assert.equal(exit[key].left,0);
    assert.equal(exit[key].pnl,desk.history()[0].total);
    assert.equal(exit[key].action,'Unburned LP ≥20%');
  }
});

test('RYOSHI study isolates the first withdrawal from the separate entry veto and rejects wrong identities',()=>{
  const quotes=[{"time":1797930518356,"price":0.000008629620847283785},{"time":1797930790285,"price":0.000010922499215523586},{"time":1797931911483,"price":0.00001816917384228197},{"time":1797934563574,"price":0.000034548958696661325},{"time":1797935447669,"price":0.00005532126227300422},{"time":1797935515614,"price":0.00005623343708006007},{"time":1797935583786,"price":0.00005612134095585143},{"time":1797935651688,"price":0.00005940145747342901},{"time":1797935719698,"price":0.000059178849865946404}];
  const buy={...ryPool,time:caseOpened,price:quotes[0].price,cents:716};
  const sample=withdrawalStudy(buy,quotes,policy.maxLag);
  assert.equal(sample.entryStatus,'BLOCK');
  assert.equal(sample.detected,1797935583786);
  assert.equal(sample.exit,1797935719698);
  assert.equal(sample.before,720);
  assert.equal(sample.extra,2516);
  assert.equal(sample.net,2520);
  const shown=comparePath(quotes,buy.cents,true,sample).at(-1);
  assert.equal(shown.guarded.pnl,sample.net);
  assert.equal(shown.guarded.returned,3236);
  assert.equal(shown.guarded.left,0);
  assert.ok(shown.runner.left>.22);
  assert.equal(withdrawalStudy({...buy,id:'other'},quotes,policy.maxLag),undefined);
  assert.equal(withdrawalStudy(buy,quotes.slice(0,-1),policy.maxLag),undefined);
});

import {futuresUsedMargin} from './futures.mjs';
import {fetchBinanceFutures} from './binance-futures.mjs';
import {gridPolicy,initialGridBook,processGridMarkets,gridEquity,evaluateGridPair} from './grid.mjs';
import {prepare,replay} from './backtest.mjs';

const minute=60_000,base=Math.floor(now/minute)*minute;
const bar1m=(i,low=100,high=100,open=100,close=100)=>({openTime:base+i*minute,closeTime:base+(i+1)*minute-1,open,high,low,close});
const quote=(at,extra={})=>({symbol:'X',asOf:at,markPrice:100,fundingRate:0,nextFundingTime:base+4*3600_000,...extra});
const heldBook=(extra={})=>({...initialFuturesBook(),paused:true,positions:[{symbol:'X',side:'LONG',opened:base,entryPrice:100,
  mark:100,qty:1,initialQty:1,notional:100,stopPrice:98,initialStop:98,rules:futuresPolicy.rules,high:100,low:100,
  realized:0,score:7,leverage:2,nextFundingTime:base+4*3600_000,
  path:{seen:base+15000,next:base+minute,openTime:base,high:100,low:99},...extra}]});

test('Normal positions and entry fees never use more isolated margin than equity',()=>{
  const book=initialFuturesBook();
  const markets=['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT'].map(symbol=>{
    const m=futuresMarket({symbol});
    for (const b of m.bars6h) {b.high=Math.max(b.open,b.close);b.low=Math.min(b.open,b.close);}
    return m;
  });
  processFuturesMarkets(book,markets,now);
  assert.ok(book.positions.length>=2);
  // Cash has already paid the entry fees, so margin must fit into what is left.
  assert.ok(futuresUsedMargin(book)<=book.balance/100+.01);
  assert.ok(book.positions.reduce((sum,p)=>sum+p.notional,0)<=futuresPolicy.initial/100*futuresPolicy.maxGrossExposure);
});

test('Normal stop triggers on a wick between scans and fills at the stop, not the later mark',()=>{
  const book=heldBook(),at=base+minute+20000;
  const {events}=processFuturesMarkets(book,[quote(at,{bars1m:[bar1m(0,99),bar1m(1,97)]})],at);
  assert.equal(events[0].type,'STOP');
  assert.ok(Math.abs(events[0].price-98*(1-futuresPolicy.slippage))<1e-9);
  assert.equal(book.positions.length,0);
});

test('Normal ignores a minute low seen before entry but reacts to a new low of the same minute',()=>{
  const at=base+30000,seen={path:{seen:base+15000,next:base+minute,openTime:base,high:100,low:97}};
  const old=heldBook(seen);
  processFuturesMarkets(old,[quote(at,{bars1m:[bar1m(0,97)]})],at);
  assert.equal(old.positions.length,1);
  const fresh=heldBook(seen);
  processFuturesMarkets(fresh,[quote(at,{bars1m:[bar1m(0,96)]})],at);
  assert.equal(fresh.positions.length,0);
});

test('Normal short stops on a high wick and ignores a favorable low',()=>{
  const at=base+minute+20000,short={side:'SHORT',stopPrice:102,initialStop:102};
  const run=(low,high)=>processFuturesMarkets(heldBook(short),[quote(at,{bars1m:[bar1m(0,99),bar1m(1,low,high)]})],at).events;
  assert.deepEqual(run(95,103).map(e=>e.type),['STOP']);
  assert.deepEqual(run(95,101),[]);
});

test('Normal gap opens fill at the open and an outage longer than the minute feed uses 5m candles',()=>{
  const gapAt=base+minute+20000,gap=heldBook();
  const filled=processFuturesMarkets(gap,[quote(gapAt,{bars1m:[bar1m(0,99),bar1m(1,94,96,95,96)]})],gapAt);
  assert.ok(Math.abs(filled.events[0].price-95*(1-futuresPolicy.slippage))<1e-9);

  const at=base+180*minute,book=heldBook();
  const bars1m=Array.from({length:99},(_,i)=>bar1m(82+i));
  const bars5m=Array.from({length:36},(_,i)=>({openTime:base+i*5*minute,closeTime:base+(i+1)*5*minute-1,
    open:100,high:100,low:i===4?97:100,close:100}));
  const {events}=processFuturesMarkets(book,[quote(at,{bars1m,bars5m})],at);
  assert.equal(events[0].type,'STOP');
  assert.equal(events[0].time,base+20*minute);
});

test('Funding charges every missed period at its settled rate and carries fractions of a cent',()=>{
  const hour=3600_000,at=base+13*hour,fundingHistory=[4,8,12].map((h,i)=>({time:base+h*hour,rate:[.001,.002,.003][i]}));
  const book=heldBook();
  processFuturesMarkets(book,[quote(at,{fundingRate:.009,nextFundingTime:base+16*hour,fundingIntervalMs:4*hour,fundingHistory})],at);
  assert.equal(book.balance,futuresPolicy.initial-60);
  assert.equal(book.positions[0].nextFundingTime,base+16*hour);

  const small=heldBook({qty:.4,initialQty:.4,notional:40});
  const last=base+20.5*hour;
  processFuturesMarkets(small,[quote(last,{fundingRate:.0001,nextFundingTime:base+24*hour,fundingIntervalMs:4*hour})],last);
  // Five periods of 0.4 cents: two whole cents instead of five rounded zeros.
  assert.equal(small.balance,futuresPolicy.initial-2);
});

const gridBook=(lots=[],extra={})=>({...initialGridBook(),grids:[{symbol:'X',opened:base,lower:98,upper:102,step:1,levelCount:4,
  adx:10,lastMark:100.5,nextFundingTime:base+4*3600_000,path:{seen:base+15000,next:base+minute,openTime:base,high:100.5,low:100.5},lots}],...extra});
const gridTick=(book,bars1m,mark,at=base+minute+20000)=>processGridMarkets(book,
  [quote(at,{markPrice:mark,bars1m:[bar1m(0,100.5,100.5,100.5,100.5),...bars1m]})],at).events;

test('Grid opens on a crossed level and takes profit one level away, net of costs',()=>{
  const book=gridBook();
  assert.deepEqual(gridTick(book,[bar1m(1,99.9,100.5,100.5,99.9)],99.9).map(e=>e.type),['GRID_LONG']);
  assert.equal(book.grids[0].lots[0].targetIndex,3);
  const at=base+2*minute+20000;
  const events=processGridMarkets(book,[quote(at,{markPrice:101.1,bars1m:[bar1m(1,99.9,100.5,100.5,99.9),bar1m(2,99.9,101.1,99.9,101.1)]})],at).events;
  assert.equal(events.find(e=>e.type==='GRID_TP').realized,book.best);
  assert.equal(book.wins,1);
  assert.ok(book.balance>futuresPolicy.initial);
});

test('Grid break stops at the boundary after continuous movement and at the open after a gap',()=>{
  const lot=()=>({side:'LONG',entryIndex:2,targetIndex:3,entryPrice:100,qty:.25,notional:25,opened:base,realized:0,nextFundingTime:base+4*3600_000});
  for (const [candle,fill] of [[bar1m(1,96,100.5,100.5,96.5),98],[bar1m(1,95,96,95.5,96),95.5]]) {
    const book=gridBook([lot()]),events=gridTick(book,[candle],candle.close);
    const stop=events.find(e=>e.type==='GRID_STOP' && e.pnl!=null && e.side==='LONG');
    assert.ok(Math.abs(stop.price-fill*(1-futuresPolicy.slippage))<1e-9);
    assert.equal(book.grids.length,0);
    assert.ok(book.cooldowns.X>now);
    assert.equal(gridEquity(book),book.balance);
  }
});

test('Paused grid opens nothing but still closes targets, including the outer level',()=>{
  const lot={side:'LONG',entryIndex:3,targetIndex:4,entryPrice:101,qty:.25,notional:25,opened:base,realized:0,nextFundingTime:base+4*3600_000};
  const book=gridBook([lot],{paused:true});
  const events=gridTick(book,[bar1m(1,100.5,102,100.5,102)],102);
  assert.deepEqual(events.map(e=>e.type),['GRID_TP']);
  assert.equal(evaluateGridPair({symbol:'X',error:'down'}).status,'WAIT');
});

test('A rate limit stops requests, keeps the old snapshot time and is shown on both desks',async t=>{
  let at=now,calls=0,limited=false;
  const desk=createDesk(':memory:',{normal:async time=>{
    calls++;
    if (limited) throw Object.assign(new Error('Binance 429 · /test'),{retryAt:at+60000});
    return {asOf:time,markets:[futuresMarket({at:time})]};
  }},()=>at);
  t.after(()=>desk.close());
  await desk.futuresScan();
  const good=desk.normalState().asOf;
  limited=true;at+=15000;
  await assert.rejects(desk.futuresScan(),/rate limited/);
  assert.match(desk.normalState().error,/429/);
  assert.match(desk.gridState().error,/429/);
  assert.equal(desk.normalState().asOf,good);
  at+=15000;await desk.futuresScan();
  assert.equal(calls,2);
  limited=false;at+=60000;await desk.futuresScan();
  assert.equal(calls,3);
  assert.equal(desk.normalState().error,undefined);
});

test('Binance feed reports Retry-After and tolerates missing minute candles',async()=>{
  let status=200;
  const fetcher=async url=>{
    const path=new URL(url).pathname,symbol=new URL(url).searchParams.get('symbol');
    if (status!==200) return {ok:false,status,headers:new Headers({'retry-after':'7'})};
    if (path.endsWith('markPriceKlines')) return {ok:false,status:500,headers:new Headers()};
    const all=make=>futuresSymbols.map(s=>({symbol:s,...make}));
    const body=path.endsWith('24hr')?all({quoteVolume:'1e9'}):path.endsWith('bookTicker')?all({bidPrice:'99',askPrice:'101'}):
      path.endsWith('premiumIndex')?all({markPrice:'100',lastFundingRate:'0.0001',nextFundingTime:now+1000}):
      path.endsWith('fundingRate')?[{fundingTime:now-6*3600_000},{fundingTime:now-2*3600_000}].map(r=>({...r,symbol,fundingRate:'0.0002'})):[];
    return {ok:true,json:async()=>body};
  };
  const {markets}=await fetchBinanceFutures(fetcher,now);
  assert.equal(markets[0].error,undefined);
  assert.equal(markets[0].markPrice,100);
  assert.equal(markets[0].fundingIntervalMs,4*3600_000);
  status=429;
  await assert.rejects(fetchBinanceFutures(fetcher,now),error=>error.retryAt>Date.now()+5000 && error.retryAt<=Date.now()+7000);
});

test('Backtest without price movement leaves both accounts untouched',()=>{
  const step=15*minute,start=Date.UTC(2026,0,1),rows=Array.from({length:10},(_,i)=>[start+i*step,100,100,100,100,10,5]);
  const results=replay([prepare('X',{k:rows,f:[]})],start,start+10*step,5000,true);
  assert.deepEqual(results.map(r=>[r.name,r.net,r.closed]),[['Normal',0,0],['Grid',0,0]]);
  const joined=prepare('X',{k:Array.from({length:24},(_,i)=>[start+i*step,100+i,102+i,99+i,101+i,10,6]),f:[]}).six;
  assert.deepEqual([joined[0].open,joined[0].high,joined[0].low,joined[0].close,joined[0].quoteVolume],[100,125,99,124,240]);
});
