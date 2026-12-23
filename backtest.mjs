// Replays public Binance history through the same Normal and Grid code the paper desk uses.
// node backtest.mjs [--start=2025-01-01] [--holdout=2026-06-01] [--end=YYYY-MM-DD] [--balance=100] [--grid]
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {futuresSymbols} from './binance-futures.mjs';
import {futuresEquity,futuresPolicy,futuresUsedMargin,initialFuturesBook,processFuturesMarkets} from './futures.mjs';
import {gridEquity,initialGridBook,processGridMarkets} from './grid.mjs';

const API='https://fapi.binance.com',MINUTE=60_000,HOUR=60*MINUTE,DAY=24*HOUR,STEP=15*MINUTE,SIX=6*HOUR;
const firstCandle=Date.UTC(2024,11,1),assumedSpreadPct=.02,candleLimit=499;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Stay well below the 2400/min weight limit: the desk may be running on the same IP.
let gate=Promise.resolve(),weight=0;
async function get(path) {
  for (let attempt=0;attempt<4;attempt++) {
    await (gate=gate.then(()=>sleep(weight>1400?MINUTE-Date.now()%MINUTE+1000:120)).then(()=>{if (weight>1400) weight=0;}));
    const response=await fetch(API+path,{signal:AbortSignal.timeout(20_000)});
    weight=Number(response.headers.get('x-mbx-used-weight-1m'))||weight;
    if (response.ok) return response.json();
    if (response.status!==429) throw new Error('Binance '+response.status+' · '+path.split('?')[0]);
    await sleep((Number(response.headers.get('retry-after'))||60)*1000);
  }
  throw new Error('Binance rate limit did not clear');
}

// Appends only what is missing. k: [openTime,open,high,low,close,quoteVolume,takerBuyQuoteVolume], f: [time,rate].
async function update(symbol,file,end) {
  const data=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{k:[],f:[],until:0};
  if (data.until>=end) return;
  for (let at=data.k.length?data.k.at(-1)[0]+STEP:firstCandle;at<end;) {
    const page=await get('/fapi/v1/klines?symbol='+symbol+'&interval=15m&startTime='+at+'&endTime='+(end-1)+'&limit=1000');
    if (!page.length) break;
    for (const r of page) data.k.push([r[0],r[1],r[2],r[3],r[4],r[7],r[10]].map(Number));
    at=page.at(-1)[0]+STEP;
  }
  for (let at=data.f.length?data.f.at(-1)[0]+MINUTE:firstCandle;at<end;) {
    const page=await get('/fapi/v1/fundingRate?symbol='+symbol+'&startTime='+at+'&endTime='+end+'&limit=1000');
    for (const r of page) data.f.push([Math.round(r.fundingTime/MINUTE)*MINUTE,Number(r.fundingRate)]);
    if (page.length<1000) break;
    at=data.f.at(-1)[0]+MINUTE;
  }
  data.until=end;
  writeFileSync(file+'.tmp',JSON.stringify(data));renameSync(file+'.tmp',file);
  console.log('updated',symbol,data.k.length,'candles');
}

const bar=(r,size=STEP)=>({openTime:r[0],closeTime:r[0]+size-1,open:r[1],high:r[2],low:r[3],close:r[4],
  quoteVolume:r[5],takerBuyQuoteVolume:r[6]});

export function prepare(symbol,data) {
  const quarters=data.k.map(r=>bar(r)),turnover=[0],six=[];
  for (const b of quarters) {
    turnover.push(turnover.at(-1)+b.quoteVolume);
    const start=Math.floor(b.openTime/SIX)*SIX,last=six.at(-1);
    if (last?.openTime!==start) six.push({...b,openTime:start,closeTime:start+SIX-1});
    else {
      last.high=Math.max(last.high,b.high);last.low=Math.min(last.low,b.low);last.close=b.close;
      last.quoteVolume+=b.quoteVolume;last.takerBuyQuoteVolume+=b.takerBuyQuoteVolume;
    }
  }
  return {symbol,quarters,turnover,six,funding:data.f.map(([time,rate])=>({time,rate}))};
}

function costs(events) {
  let traded=0,funding=0;
  for (const e of events) {
    if (/FUNDING/.test(e.type)) funding+=e.pnl;
    else if (e.entryFee!=null || e.pnl!=null) traded+=e.qty*e.price;
  }
  return {fees:traded*futuresPolicy.feeRate*100,slippage:traded*futuresPolicy.slippage*100,funding};
}

export function replay(histories,start,end,initial=futuresPolicy.initial,newGrids=false) {
  const normal={...initialFuturesBook(),balance:initial},grid={...initialGridBook(),balance:initial};
  const cursors=histories.map(()=>({quarter:0,six:0,funding:0,window:[]}));
  const stats=[normal,grid].map(()=>({events:[],peak:initial,drawdown:0,quarters:{}}));
  let maxMargin=0;
  for (let time=start;time<end;time+=STEP) {
    const now=time+STEP,rows=[];
    histories.forEach((h,i)=>{
      const c=cursors[i];
      while (c.quarter<h.quarters.length && h.quarters[c.quarter].closeTime<now) c.quarter++;
      const step=h.quarters[c.quarter-1];
      if (step?.openTime!==time) return;
      let moved=!c.window.length;
      while (c.six<h.six.length && h.six[c.six].closeTime<now) {c.six++;moved=true;}
      if (moved) c.window=h.six.slice(Math.max(0,c.six-candleLimit+1),c.six);
      while (c.funding<h.funding.length && h.funding[c.funding].time<=now) c.funding++;
      // Only settled funding is known at this moment; the next rate would be look-ahead.
      const settled=h.funding.slice(Math.max(0,c.funding-3),c.funding),last=settled.at(-1);
      const interval=settled.length>1?last.time-settled.at(-2).time:8*HOUR;
      rows.push({symbol:h.symbol,asOf:now,markPrice:step.close,spreadPct:assumedSpreadPct,
        fundingRate:last?.rate??0,fundingHistory:settled,fundingIntervalMs:interval,nextFundingTime:last?last.time+interval:0,
        quoteVolume24h:h.turnover[c.quarter]-h.turnover[Math.max(0,c.quarter-96)],bars1m:[step],bars6h:c.window,
        bars15m:newGrids?h.quarters.slice(Math.max(0,c.quarter-99),c.quarter):[]});
    });
    stats[0].events.push(...processFuturesMarkets(normal,rows,now).events);
    if (newGrids) stats[1].events.push(...processGridMarkets(grid,rows,now,true).events);
    const equities=[futuresEquity(normal),gridEquity(grid)];
    equities.forEach((value,i)=>{
      stats[i].peak=Math.max(stats[i].peak,value);
      stats[i].drawdown=Math.max(stats[i].drawdown,1-value/stats[i].peak);
      const date=new Date(time);
      stats[i].quarters[date.getUTCFullYear()+' Q'+(Math.floor(date.getUTCMonth()/3)+1)]=value;
    });
    if (equities[0]>0) maxMargin=Math.max(maxMargin,futuresUsedMargin(normal)*100/equities[0]);
  }
  return [['Normal',normal,futuresEquity(normal)],['Grid',grid,gridEquity(grid)]].map(([name,book,equity],i)=>{
    const cost=costs(stats[i].events),closed=book.wins+book.losses,net=equity-initial;
    return {name,initial,equity,net,netPct:net/initial*100,drawdownPct:stats[i].drawdown*100,closed,
      winPct:closed?book.wins/closed*100:0,...cost,gross:net+cost.fees+cost.slippage-cost.funding,
      ...(i?{}:{maxMarginPct:maxMargin*100}),quarters:stats[i].quarters,events:stats[i].events};
  }).slice(0,newGrids?2:1);
}

export function breakdown(events,key) {
  const groups=new Map();
  for (const e of events) if (e.closed && e.pnl!=null) {
    const name=key(e),g=groups.get(name)||{name,trades:0,wins:0,net:0};
    g.trades++;g.wins+=e.realized>0?1:0;g.net+=e.realized;groups.set(name,g);
  }
  return [...groups.values()].sort((a,b)=>b.net-a.net);
}

const usd=cents=>(cents<0?'-$':'$')+Math.abs(cents/100).toFixed(2);
function print(title,results) {
  console.log('\n'+title);
  console.table(Object.fromEntries(results.map(r=>[r.name,{end:usd(r.equity),net:r.netPct.toFixed(1)+'%',
    'max DD':r.drawdownPct.toFixed(1)+'%',closed:r.closed,win:r.winPct.toFixed(1)+'%','before costs':usd(r.gross),
    fees:usd(r.fees),slippage:usd(r.slippage),funding:usd(r.funding)}])));
}

// Each period starts with fresh accounts, so the periods can run in parallel.
const load=files=>files.map(({symbol,file})=>prepare(symbol,JSON.parse(readFileSync(file,'utf8'))));
const replayInWorker=(files,...args)=>new Promise((resolve,reject)=>{
  const worker=new Worker(new URL(import.meta.url),{workerData:{backtest:true,files,args}});
  worker.once('message',resolve);worker.once('error',reject);
  worker.once('exit',code=>{if (code) reject(new Error('Backtest worker stopped with code '+code));});
});

async function main() {
  const option=(name,fallback)=>process.argv.find(arg=>arg.startsWith('--'+name+'='))?.split('=')[1]??fallback;
  const day=(name,fallback)=>Date.parse(option(name,fallback)+'T00:00:00Z');
  const initial=Math.round(Number(option('balance',100))*100),withGrid=process.argv.includes('--grid');
  const start=day('start','2025-01-01'),middle=day('holdout','2026-06-01'),end=day('end',new Date().toISOString().slice(0,10));
  if (!(start>=firstCandle && start<middle && middle<end && end<=Date.now()) || !(initial>0))
    throw new Error('Need 2024-12-01 <= --start < --holdout < --end <= today and a positive --balance');
  const folder=new URL('./data/backtest/15m/',import.meta.url);
  mkdirSync(folder,{recursive:true});
  const files=futuresSymbols.map(symbol=>({symbol,file:fileURLToPath(new URL(symbol+'.json',folder))}));
  let next=0;
  await Promise.all(Array.from({length:4},async()=>{
    while (next<files.length) {const {symbol,file}=files[next++];await update(symbol,file,end);}
  }));
  const label=(a,b)=>new Date(a).toISOString().slice(0,10)+' → '+new Date(b).toISOString().slice(0,10);
  const [full,tuning,holdout]=await Promise.all([[start,end],[start,middle],[middle,end]]
    .map(([a,b])=>replayInWorker(files,a,b,initial,withGrid)));
  print('FULL · '+label(start,end),full);
  print('TUNING · '+label(start,middle),tuning);
  print('HOLDOUT · '+label(middle,end)+' · do not tune on this part',holdout);
  const names=Object.keys(full[0].quarters);
  console.log('\nChange by quarter');
  console.table(Object.fromEntries(full.map(r=>[r.name,Object.fromEntries(names.map((q,i)=>
    [q,((r.quarters[q]/(i?r.quarters[names[i-1]]:initial)-1)*100).toFixed(1)+'%']))])));
  for (const r of full) for (const [title,key] of [['side',e=>e.side],['pair',e=>e.symbol]]) {
    console.log('\n'+r.name+' by '+title);
    console.table(Object.fromEntries(breakdown(r.events,key).map(g=>[g.name,{trades:g.trades,win:(g.wins/g.trades*100).toFixed(1)+'%',net:usd(g.net)}])));
  }
  console.log('Peak Normal margin: '+full[0].maxMarginPct.toFixed(1)+'% of equity');
  console.log('Approximation: 15-minute steps on last price, constant '+assumedSpreadPct+'% spread. Past results are not a forecast.');
}

if (!isMainThread && workerData?.backtest) parentPort.postMessage(replay(load(workerData.files),...workerData.args));
else if (isMainThread && process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await main();
