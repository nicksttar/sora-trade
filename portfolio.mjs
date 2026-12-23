import {initialBook,policy,processTick,quoteError,entryAssessment} from './paper.mjs';
import {exitPlan,proceeds} from './exits.mjs';
import {lpCheck,observeLP} from './liquidity.mjs';

export const matches=(a,b)=>a?.id===b?.id && a?.mint===b?.mint;

export function restoreBook(source=initialBook()) {
  const {position,lastSwap,...book}=source;
  book.positions??=position?[position]:[];
  book.parked??=[];
  book.pendingMismatch??={};
  for (const p of book.positions) {
    p.processedAt??=p.markAt??lastSwap??p.opened;
    if (p.strategy==='dynamic' && ['TRIM','RUN'].includes(p.stage)) {
      p.stage=p.stage==='RUN' && p.high/p.entry>=policy.tailAt?'TAIL':'DERISK';
      p.stopPrice=Math.max(p.stopPrice || 0,p.entry);
    }
    if (p.strategy==='dynamic' && p.stage) p.contour??='MOMENTUM_CONT';
  }
  return book;
}

export function holdings(book) {
  return [...book.positions,...book.parked];
}

export function snapshot(book) {
  return holdings(book).map(p=>({...p,exit:exitPlan(p),value:p.parkedAt || p.guard?.empty?0:proceeds(p.units,p.mark)}));
}

// A confirmed empty pool with a stale mark cannot be valued at its last print.
// Missing or quiet pools require repeated checks. An HTTP failure is not a check.
export function checkInventory(book,pools,checked,now) {
  const moved=[];
  if (book.paused) return moved;
  for (const p of [...book.positions]) {
    const pool=pools.find(row=>matches(p,row));
    if (!pool && !checked.includes(p.id)) continue;
    const lp=pool && lpCheck(pool);
    const depleted=lp?.empty && p.guard?.empty && lp.lpMint===p.guard.lpMint && lp.slot>p.guard.slot;
    if (pool) p.guard=observeLP(p.guard,pool,now);
    const empty=pool?.liquidity===0;
    const quiet=!pool || pool.buys+pool.sells===0;
    p.quietChecks=empty || quiet?(p.quietChecks||0)+1:0;
    if (!depleted && (now-(p.markAt??p.opened)<policy.inactiveMs || (!empty && p.quietChecks<3))) continue;
    p.parkedAt=now;
    p.unpriced=depleted?'PumpSwap reserve depleted':empty?'Zero liquidity':pool?'No recent swaps':'Pool missing';
    p.lastCheck=now;
    book.parked.push(p);
    book.positions.splice(book.positions.indexOf(p),1);
    moved.push(p);
  }
  for (const p of book.parked) if (checked.includes(p.id) || pools.some(row=>matches(p,row))) p.lastCheck=now;
  return moved;
}

export function planScan(book,pools,feed) {
  const find=p=>pools.find(pool=>matches(pool,p));
  const owned=new Set(holdings(book).map(p=>p.mint));
  const held=book.positions.map(find).filter(Boolean);
  const free=policy.slots-book.positions.length;
  const recovery=free && !book.paused?book.parked.map(find).find(p=>{
    if (!p || !(p.liquidity>0) || !(p.buys+p.sells>0)) return false;
    const lp=lpCheck(p);
    return !lp || (lp.supply && !lp.empty);
  }):null;
  const available=pools.filter(p=>!owned.has(p.mint));
  const targets=recovery?[...held,recovery]:[...held];
  const budget=feed.requestChart===false?1:2;
  const entries=[];
  if (free && !recovery) {
    for (const pool of available) {
      if (targets.length>=budget || (targets.length && pool.reason)) break;
      if (entries.length && !feed.requestChart) break;
      entries.push(pool);
      targets.push(pool);
    }
  }
  return {targets,entries,recovery,held,free,budget};
}

// Run the original single-position fill engine against one holding and shared
// cash. Only the matching position's swap cursor can suppress a duplicate.
function apply(book,pos,report,now) {
  const {pool,details:{swap},risk}=report;
  const leg={...book,position:pos,lastSwap:pos?.processedAt??0};
  const decision=processTick(leg,pool,swap,now,risk);
  for (const k of ['cash','wins','losses','best','cooldown']) book[k]=leg[k];
  if (!pos && leg.position) book.positions.push(leg.position);
  if (pos && !leg.position) book.positions.splice(book.positions.indexOf(pos),1);
  const p=pos || leg.position;
  if (p) {
    p.lastCheck=now;
    p.status=decision.type;
    p.statusReason=decision.reason;
  }
  const observation=p?.stage && (decision.event || decision.type==='HOLD')
    ? {opened:p.opened,time:now,price:swap.price,at:swap.at,strategy:p.strategy,flow:p.flow}:null;
  return {report,decision,observation};
}

export function settleScan(book,plan,reports,now) {
  const rows=[];
  const lookup=pool=>reports.find(r=>r.pool.id===pool.id);
  for (const p of [...book.positions]) {
    const report=reports.find(r=>matches(r.pool,p));
    if (report) rows.push(apply(book,p,report,now));
    else {
      p.status='WAIT';
      p.statusReason='Position feed missing';
    }
  }
  if (plan.recovery && !book.paused && book.positions.length<policy.slots) {
    const r=lookup(plan.recovery);
    const p=book.parked.find(p=>matches(r.pool,p));
    const swap=r.details.swap;
    if (!quoteError(r.pool,swap,now) && swap.at>Math.max(p.processedAt||0,p.markAt||0)) {
      book.parked.splice(book.parked.indexOf(p),1);
      delete p.parkedAt;
      delete p.unpriced;
      p.quietChecks=0;
      book.positions.push(p);
      rows.push(apply(book,p,r,now));
    }
  }
  const candidates=plan.entries.map(lookup);
  const entry=candidates.find(r=>r.ready) || candidates[0];
  if (entry && book.positions.length<policy.slots && !holdings(book).some(p=>p.mint===entry.pool.mint)) {
    rows.push(apply(book,null,entry,now));
  }
  const main=rows.find(r=>['STOP','SELL'].includes(r.decision.type)) ||
    rows.find(r=>r.decision.event) || rows.find(r=>r.report===entry) ||
    rows.find(r=>r.decision.type!=='WAIT') || rows[0];
  return {rows,main,entry};
}

export function evaluateReport(report,now) {
  const {pool,risk,details:{swap}}=report;
  const admission=entryAssessment(pool,swap,now,risk);
  report.ready=admission.type==='READY' && !pool.reason;
  report.contour=admission.contour || null;
  pool.signal={status:admission.type==='SHADOW'?'SHADOW':risk.pulse.status,score:risk.pulse.score,
    contour:admission.contour || null,reason:admission.reason || quoteError(pool,swap,now) || risk.pulse.reason,
    flow:risk.flow.status,ready:report.ready,
    top1:risk.flow.top1,top3:risk.flow.top3,volume:risk.flow.volume,leader:risk.flow.top[0]?.address};
}
