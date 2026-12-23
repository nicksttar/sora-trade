import {isAddress} from './solana.mjs';
import {inspectPulse} from './pulse.mjs';
import {policy} from './paper.mjs';
import {lpCheck} from './liquidity.mjs';
import {strategyConfig} from './strategy.mjs';

export const limits = Object.freeze({
  windowMs:300000, minUsd:1, minSample:15, coverage:.80,
  single:.45, topThree:.75, roundMs:60000, tolerance:.03, cycles:3, repeats:6, flagged:.30
});
const sum = rows=>rows.reduce((total,row)=>total+row.volume,0);
const ratio = (value,total)=>total ? value/total : 0;
const signature = hash=>typeof hash==='string' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(hash);

// One representative swap per signature. Repeated RPC/indexer rows are not evidence of churn.
function sample(pool,swaps,now) {
  const unique=new Map();
  let duplicates=0;
  for (const s of swaps) {
    if (s.id!==pool.id || s.mint!==pool.mint || !Number.isFinite(s.at) ||
        s.at>now || now-s.at>limits.windowMs || !Number.isFinite(s.volume) ||
        s.volume<limits.minUsd || !['buy','sell'].includes(s.side)) continue;
    const key=signature(s.hash) ? s.hash : Symbol();
    const previous=unique.get(key);
    if (previous) duplicates++;
    if (!previous || previous.volume<s.volume) unique.set(key,s);
  }
  const all=[...unique.values()];
  const rows=all.filter(s=>signature(s.hash) && isAddress(s.wallet) &&
    Number.isFinite(s.quantity) && s.quantity>0).sort((a,b)=>a.at-b.at);
  const volume=sum(rows);
  return {rows,all,volume,duplicates,available:all.length,
    coverage:Math.min(ratio(rows.length,all.length),ratio(volume,sum(all)))};
}

function profile(address,rows,volume,excluded) {
  const pending=[], sizes=new Map(), pairs=[];
  for (const s of rows) {
    // Match each leg at most once to a recent opposite order from the same address.
    const idx=pending.findLastIndex(other=>other.side!==s.side && s.at-other.at<=limits.roundMs &&
      Math.abs(other.quantity-s.quantity)<=Math.max(other.quantity,s.quantity)*limits.tolerance);
    if (idx===-1) pending.push(s);
    else pairs.push([pending.splice(idx,1)[0],s]);
    const key=s.side+':'+s.quantity.toPrecision(3);
    if (!sizes.has(key)) sizes.set(key,[]);
    sizes.get(key).push(s);
  }
  const cycles=pairs.length>=limits.cycles ? pairs.length : 0;
  const repeats=[...sizes.values()].filter(group=>group.length>=limits.repeats);
  const flagged=new Set([...(cycles?pairs.flat():[]),...repeats.flat()]);
  for (const trade of flagged) excluded.add(trade);
  const examples=[];
  if (cycles) examples.push({type:'round',trades:pairs[0]});
  if (repeats.length) examples.push({type:'repeat',trades:repeats[0].slice(0,limits.repeats)});
  const buys=rows.filter(s=>s.side==='buy'), value=sum(rows);
  return {address,count:rows.length,buys:buys.length,sells:rows.length-buys.length,
    volume:value,net:2*sum(buys)-value,share:ratio(value,volume),
    cycles,repeatGroups:repeats.length,flagged:sum([...flagged]),examples};
}

function volumeBreakout(rows,excluded) {
  const clean=rows.filter(row=>!excluded.has(row) && Number.isFinite(row.price) && row.price>0);
  const latest=clean.at(-1);
  if (!latest) return {confirmed:false,reason:'No current quote'};
  const prior=clean.slice(0,-1).filter(row=>latest.at-row.at<=300000);
  if (prior.length<strategyConfig.breakout.minPriorSwaps)
    return {confirmed:false,reason:'Thin breakout sample',at:latest.at};
  const volumes=prior.map(row=>row.volume).sort((a,b)=>a-b);
  const middle=Math.floor(volumes.length/2);
  const median=volumes.length%2?volumes[middle]:(volumes[middle-1]+volumes[middle])/2;
  const high=Math.max(...prior.map(row=>row.price));
  const multiple=median>0?latest.volume/median:0;
  const confirmed=latest.price>high && multiple>=strategyConfig.breakout.minVolumeMultiple;
  return {confirmed,at:latest.at,price:latest.price,priorHigh:high,volume:latest.volume,
    baseline:median,multiple,reason:confirmed?'New high on volume':'No volume breakout'};
}

export function inspectFlow(pool,swaps,now) {
  const {rows,all,...stats}=sample(pool,swaps,now);
  const excluded=new Set();
  const groups=new Map();
  for (const row of rows) {
    if (!groups.has(row.wallet)) groups.set(row.wallet,[]);
    groups.get(row.wallet).push(row);
  }
  const wallets=[...groups].map(([key,batch])=>profile(key,batch,stats.volume,excluded))
    .sort((a,b)=>b.volume-a.volume);
  const top1=wallets[0]?.share || 0;
  const top3=ratio(sum(wallets.slice(0,3)),stats.volume);
  const flagged=wallets.reduce((n,w)=>n+w.flagged,0);
  const flaggedShare=ratio(flagged,stats.volume);
  const breakout=volumeBreakout(rows,excluded);
  const signals=wallets.filter(w=>w.flagged).sort((a,b)=>b.flagged-a.flagged);
  const insufficient=rows.length<limits.minSample ? 'Too few swaps' :
    stats.coverage<limits.coverage ? 'Low wallet coverage' : '';
  const whale=top1>=limits.single ? 'Single wallet ≥45%' : top3>=limits.topThree ? 'Top 3 wallets ≥75%' : '';
  const wash=flaggedShare>=limits.flagged ? 'Suspect volume ≥30%' : '';
  return {...stats,pulse:inspectPulse(all,rows,excluded,now,policy.maxLag),count:rows.length,unique:wallets.length,
    buyers:wallets.filter(w=>w.buys).length,sellers:wallets.filter(w=>w.sells).length,
    top1,top3,flagged,flaggedShare,breakout,
    cycles:wallets.reduce((n,w)=>n+w.cycles,0),
    repeatGroups:wallets.reduce((n,w)=>n+w.repeatGroups,0),
    top:wallets.slice(0,8).map(({examples,...stats})=>stats),
    flaggedWallets:signals.length,
    evidence:signals.slice(0,8).map(({address,flagged,examples})=>({
      address,flagged,examples:examples.map(({type,trades})=>({type,
        trades:trades.map(({hash,at,side,quantity,volume})=>({hash,at,side,quantity,volume}))}))
    })),
    status:insufficient?'UNKNOWN':whale || wash?'BLOCK':'OK',
    reason:insufficient || wash || whale || 'Flow checks passed',
    concentration:insufficient?'UNKNOWN':whale?'BLOCK':'OK',
    pattern:insufficient?'UNKNOWN':wash?'BLOCK':flagged?'WATCH':'OK'};
}

export function assess(pool,swaps,at) {
  const {id,mint,contract}=pool;
  const {pulse,...flow}=inspectFlow(pool,swaps,at);
  const token=contract?.mint===mint ? contract : {status:'UNKNOWN',reason:'Missing mint check'};
  const checks=[token,lpCheck(pool),flow].filter(Boolean);
  const gate=checks.find(c=>c.status==='BLOCK') || checks.find(c=>c.status!=='OK');
  return {id,mint,at,flow,pulse,status:gate ? gate.status==='BLOCK'?'BLOCK':'UNKNOWN' : 'OK',
    reason:gate ? gate.reason || 'Missing risk check' : 'Entry risk checks passed'};
}
