import {exits,openPosition,advance,exitPlan,proceeds,exitSignal} from './exits.mjs';
import {pulseSnapshot} from './pulse.mjs';
import {lpCheck,observeLP,lpWait} from './liquidity.mjs';
import {strategyConfig} from './strategy.mjs';
// All cash, costs and realized P&L are integer USD cents. Prices are USD per token.
export const policy = Object.freeze({
  ...exits, initial:5000, allocation:.15, maxLag:90000, cooldown:1800000,
  slots:2, inactiveMs:600000, strategy:strategyConfig
});
const usd = n => '$'+Math.round(n).toLocaleString('en-US');
const percent = n => (n*100).toFixed(1)+'%';

export function evaluate(pool, now) {
  const age = (now-pool.created)/60000;
  const volume = pool.volume, liq = pool.liquidity, count = pool.buys+pool.sells;
  const ratio = pool.buys/Math.max(count,1);
  const diversity = pool.buyers/Math.max(pool.buys,1);
  const turnover = volume/Math.max(liq,1);
  const checks = [
    ['AGE',Math.floor(age)+' min','A 1–15 min · B 3 min–24 h', age>=0 && age<=1440, true],
    ['LIQUIDITY',usd(liq),'≥ $10,000',liq>=10000,true],
    ['VOLUME 5M',usd(volume),'≥ $500',volume>=500],
    ['SELLS 5M',String(pool.sells),'≥ 5',pool.sells>=5],
    ['MOMENTUM',pool.change.toFixed(2)+'%','Contour A ≤ +60% · B ≤ +45% or volume breakout',
      pool.change>0 && pool.change<=60],
    ['BUYERS 5M',String(pool.buyers),'≥ 10',pool.buyers>=10],
    ['SWAPS 5M',String(count),'≥ 40',count>=40],
    ['BUY SHARE',percent(ratio),'Contour A ≥ 65% · B ≥ 55%',ratio>=.55],
    ['BUYERS / BUYS',percent(diversity),'≥ 32%',diversity>=.32],
    ['VOL / LIQ',turnover.toFixed(2)+'×','≤ 2.50×',turnover<=2.5]
  ].map(([label,value,target,pass,required=false])=>({label,value,target,pass,required}));
  const score = checks.filter(c=>c.pass).length;
  const failed = checks.find(c=>c.required && !c.pass);
  const reason = failed ? failed.label+' '+failed.value : '';
  return {...pool,checks,score,reason};
}

export function initialBook() {
  return {cash:policy.initial, position:null, wins:0,losses:0,best:0,paused:false,
    cooldown:{},pendingMismatch:{},lastSwap:0};
}

export function rank(pools, book, now) {
  const eligible = pools.map(p=>evaluate(p,now));
  for (const p of eligible) {
    if (!p.reason && book.cooldown[p.mint]>now) p.reason = 'Re-entry cooldown';
    if (!p.reason && (p.contract?.mint!==p.mint || p.contract.status!=='OK')) {
      p.reason=p.contract?.reason || 'Missing mint check';
    }
    const lp=lpCheck(p);
    if (!p.reason && lp && lp.status!=='OK') p.reason=lp.reason;
  }
  return eligible.sort((a,b)=>Number(!!a.reason)-Number(!!b.reason) ||
    b.score-a.score || b.volume-a.volume || a.id.localeCompare(b.id));
}

export function priceMismatch(pool,swap) {
  if (!Number.isFinite(pool?.price) || pool.price<=0 || !Number.isFinite(swap?.price) || swap.price<=0) return null;
  const delta=Math.abs(swap.price/pool.price-1);
  if (delta>strategyConfig.mismatch.hard) return 'HARD_MISMATCH';
  if (delta>strategyConfig.mismatch.soft) return 'SOFT_MISMATCH';
  return null;
}

export function quoteError(pool, swap, now) {
  if (lpCheck(pool)?.empty) return 'PumpSwap reserve depleted';
  if (!Number.isFinite(pool?.price) || pool.price<=0) return 'Missing pool price';
  if (!swap || swap.id!==pool.id || swap.mint!==pool.mint ||
      !Number.isFinite(swap.price) || swap.price<=0 || !Number.isFinite(swap.at)) return 'Missing swap';
  if (now-swap.at>policy.maxLag || swap.at>now+5000) return 'Stale swap';
  if (priceMismatch(pool,swap)==='HARD_MISMATCH') return 'HARD_MISMATCH';
  if (!(pool.liquidity>0)) return 'No liquidity';
  return '';
}

export function equity(book) {
  if (book.positions) return book.positions.reduce((value,p)=>value+(p.guard?.empty?0:proceeds(p.units,p.mark)),book.cash);
  const p = book.position;
  return book.cash + (p && !p.guard?.empty ? proceeds(p.units,p.mark) : 0);
}

// Shared by the shortlist selector and the final pre-fill check.
export function entryAssessment(pool,swap,now,risk,options={}) {
  const wait=(reason,extra={})=>({type:'WAIT',reason,...extra});
  const block=(reason,extra={})=>({type:'BLOCK',reason,...extra});
  const shadow=(reason,extra={})=>({type:'SHADOW',reason,...extra});
  if (!pool || risk?.id!==pool.id || risk.mint!==pool.mint || risk.at!==now ||
      pool.contract?.mint!==pool.mint) return wait('Missing risk check');
  const evaluated=evaluate(pool,now);
  if (evaluated.reason && !evaluated.reason.startsWith('AGE')) return wait(evaluated.reason);
  const age=(now-pool.created)/60000;
  if (!Number.isFinite(age) || age<0) return wait('Invalid pool age');
  if (pool.contract.status==='BLOCK') return block(pool.contract.reason || 'Token contract veto');
  if (pool.contract.status!=='OK') return wait(pool.contract.reason || 'Missing mint check');
  const lp=lpCheck(pool);
  if (lp?.status==='BLOCK') return block(lp.reason);
  if (lp && lp.status!=='OK') return wait(lp.reason);
  if (risk.status==='BLOCK' || risk.flow?.status==='BLOCK') return block(risk.reason || risk.flow.reason);
  if (risk.pulse?.status==='BLOCK') return block(risk.pulse.reason || 'Pulse veto');
  if (risk.status!=='OK' || risk.flow?.status!=='OK') return wait(risk.reason || 'Incomplete checks');
  const pulse=risk.pulse;
  if (!pulse || pulse.status==='UNKNOWN' || !pulse.current || !pulse.large)
    return wait(pulse?.reason || 'Missing pulse');
  if (pulse.end!==swap.at || !pulse.quoteHashes?.includes(swap.hash)) return wait('Unverified swap');
  const mismatch=priceMismatch(pool,swap);
  if (mismatch==='HARD_MISMATCH' && !options.confirmedMismatch) return wait('HARD_MISMATCH');
  if (mismatch==='SOFT_MISMATCH' && strategyConfig.shadowMode)
    return shadow('SOFT_MISMATCH',{contour:'EARLY_SNIPE_LITE'});
  const flagged=Number(risk.flow.flaggedShare ?? 1);
  const buyShare=Number(pulse.current.buyShare ?? 0);
  const largeNet=Number(pulse.large.net ?? 0);
  const largeBuyers=Number(pulse.large.buyers ?? 0);
  const momentum=Number(pool.change);
  const early=strategyConfig.contours.EARLY_SNIPE_LITE;
  const momentumContour=strategyConfig.contours.MOMENTUM_CONT;
  const pulseReady=pulse.status==='READY' && pulse.score>=momentumContour.minPulseScore;
  const earlyMetrics=flagged===early.maxFlagged && momentum>early.minMomentum && momentum<=early.maxMomentum &&
    buyShare>=early.minBuyShare && largeNet>0 && largeBuyers>=early.minLargeBuyers;
  const earlyAge=age>=early.minAge && age<=early.maxAge;
  const earlyVolume=pulse.votes?.volume===true || pulse.adaptiveShort===true;
  const earlyReady=earlyAge && earlyVolume && earlyMetrics;
  if (earlyReady) return {type:'READY',contour:'EARLY_SNIPE_LITE',
    slotMultiplier:early.slotMultiplier,reason:'EARLY_SNIPE_LITE · buy-side + large net'};
  const breakout=!!risk.flow.breakout?.confirmed;
  const momentumOK=(momentum>momentumContour.minMomentum && momentum<=momentumContour.maxMomentum) || breakout;
  const continuationSignal=pulseReady || largeNet>0 && buyShare>=momentumContour.minBuyShare;
  const continuationReady=age>=momentumContour.minAge && age<=momentumContour.maxAge &&
    flagged<=momentumContour.maxFlagged && momentumOK && continuationSignal;
  if (continuationReady) return {type:'READY',contour:'MOMENTUM_CONT',
    slotMultiplier:momentumContour.slotMultiplier,reason:'MOMENTUM_CONT · '+
      (breakout && !(momentum>0 && momentum<=momentumContour.maxMomentum)?'Volume breakout':
        pulseReady?'Pulse '+pulse.score+'/3':'Large net + buy share')};
  if (strategyConfig.shadowMode && earlyMetrics && !earlyAge)
    return shadow('EARLY_SNIPE_LITE · AGE',{contour:'EARLY_SNIPE_LITE'});
  if (strategyConfig.shadowMode && earlyAge && earlyMetrics && !earlyVolume)
    return shadow('EARLY_SNIPE_LITE · VOLUME',{contour:'EARLY_SNIPE_LITE'});
  if (!momentumOK) return wait('Momentum outside both contours');
  if (flagged>momentumContour.maxFlagged) return wait('Flagged volume above 15%');
  return wait('No entry contour qualified');
}

export function entryGate(pool,swap,now,risk,options) {
  const a=entryAssessment(pool,swap,now,risk,options);
  return a.type==='READY'?null:{type:a.type,reason:a.reason,event:null,contour:a.contour};
}

// A tick can produce at most one paper fill. It never submits a transaction.
export function processTick(book, pool, swap, now, risk) {
  const pos = book.position;
  const verdict = (type,reason,event=null)=>({type,reason,event});
  if (!pool || (pos && (pos.id!==pool.id || pos.mint!==pool.mint))) return verdict('WAIT','Position feed missing');
  if (pos) {
    pos.guard=observeLP(pos.guard,pool,now);
    const wait=lpWait(pos.guard,swap,pool);
    if (wait) return verdict(book.paused?'PAUSED':'WAIT',wait);
  }
  let error = quoteError(pool,swap,now);
  // A verified, fresh swap can still manage an open position. Hard mismatch
  // is an entry veto, not a reason to suppress stop or LP exits.
  if (pos && error==='HARD_MISMATCH') error='';
  let confirmedMismatch=false;
  if (error==='HARD_MISMATCH' && !pos) {
    const pulse=risk?.pulse;
    const verified=risk?.id===pool.id && risk.mint===pool.mint && risk.at===now &&
      risk.status==='OK' && risk.flow?.status==='OK' && pulse?.status!=='BLOCK' && pulse?.status!=='UNKNOWN' &&
      pulse?.end===swap.at && pulse.quoteHashes?.includes(swap.hash);
    const prior=book.pendingMismatch?.[pool.mint];
    if (verified && prior && swap.at>prior.at &&
        Math.abs(swap.price/prior.price-1)<=strategyConfig.mismatch.soft) {
      delete book.pendingMismatch[pool.mint];
      confirmedMismatch=true;
    } else {
      if (verified) {
        book.pendingMismatch ||= {};
        book.pendingMismatch[pool.mint]={at:swap.at,price:swap.price};
      }
      return verdict('WAIT','HARD_MISMATCH · awaiting confirmed swap');
    }
  } else if (!pos && book.pendingMismatch?.[pool?.mint]) {
    const pulse=risk?.pulse;
    const verified=risk?.id===pool.id && risk.mint===pool.mint && risk.at===now &&
      risk.status==='OK' && risk.flow?.status==='OK' && pulse?.status!=='BLOCK' && pulse?.status!=='UNKNOWN' &&
      pulse?.end===swap?.at && pulse.quoteHashes?.includes(swap?.hash);
    if (verified) delete book.pendingMismatch[pool.mint];
  }
  if (error && !confirmedMismatch) return verdict('WAIT',error);
  if (pos && swap.at<pos.markAt) return verdict('WAIT','Out-of-order swap');
  if (pos) {
    pos.mark = swap.price;
    pos.markAt = swap.at;
  }
  if (book.paused) return verdict('PAUSED','Paper orders paused');
  if (swap.at<=Math.max(book.lastSwap,pos?.processedAt || 0)) return verdict('WAIT','Awaiting new swap');

  const {price,at} = swap;
  const {id,mint,name,score} = pool;
  const fill = (type,reason,cents,units,pnl=null,total=null)=>{
    book.lastSwap = at;
    return verdict(type,reason,{time:now,at,id,mint,name,price,type,reason,score,cents,units,pnl,total,cash:book.cash});
  };
  if (!pos) {
    if (book.cooldown[mint]>now) return verdict('WAIT','Re-entry cooldown');
    const admission=entryAssessment(pool,swap,now,risk,{confirmedMismatch});
    if (admission.type==='SHADOW') return verdict('SHADOW',admission.reason,{
      type:'SHADOW_ENTRY',time:now,at,id,mint,name,price,contour:admission.contour || 'EARLY_SNIPE_LITE',
      reason:admission.reason,poolPrice:pool.price,deviation:Math.abs(price/pool.price-1),
      pulse:risk?.pulse?.current?pulseSnapshot(risk.pulse):null
    });
    if (admission.type==='BLOCK') return verdict('BLOCK',admission.reason);
    if (admission.type!=='READY') return verdict('WAIT',admission.reason);
    const {pulse}=risk;
    const cost = Math.floor(book.cash*policy.allocation*admission.slotMultiplier);
    if (cost<100) return verdict('WAIT','Below $1 order');
    book.cash -= cost;
    const guard=observeLP(null,pool,now);
    book.position = {...openPosition(cost,price,now,'dynamic',admission.contour),
      id,mint,name,contour:admission.contour,slotMultiplier:admission.slotMultiplier,markAt:at,processedAt:at,guard,
      lastReserve:Number.isFinite(pool.lp?.sol)?pool.lp.sol:pool.liquidity,
      flow:{...exitSignal(pool,swap,now,risk),guard}};
    const decision=fill('BUY',admission.reason,cost,book.position.units);
    decision.event.pulse=pulseSnapshot(pulse);
    decision.event.exit=exitPlan(book.position);
    decision.event.contour=admission.contour;
    const {count,unique,coverage,top1,top3,flaggedShare,cycles,repeatGroups}=risk.flow;
    const {program,slot,extensions}=pool.contract;
    decision.event.risk={program,slot,extensions,count,unique,coverage,top1,top3,flaggedShare,cycles,repeatGroups,lp:pool.lp};
    return decision;
  }
  pos.processedAt=at;
  const reserve=Number.isFinite(pool.lp?.sol)?pool.lp.sol:pool.liquidity;
  const reserveDrop=Number.isFinite(pos.lastReserve) && Number.isFinite(reserve) &&
    reserve<=pos.lastReserve*(1-strategyConfig.exits.reserveDrop);
  if (Number.isFinite(reserve)) pos.lastReserve=reserve;
  const action=advance(pos,price,now,{...exitSignal(pool,swap,now,risk,{reserveDrop}),guard:pos.guard});
  if (pos.guard && pos.strategy!=='dynamic') pos.flow={kind:'unknown',guard:pos.guard};
  if (!action) {
    const stageLabel={START:'Holding to 1.8×',DERISK:'Stake recovered · holding tail',TAIL:'Moonbag trail active'};
    return verdict('HOLD',pos.review || stageLabel[pos.stage] || (pos.partial?'Trailing active':'Monitoring swaps'));
  }
  const {type,reason,cents,units,pnl,total}=action;
  book.cash += cents;
  if (total!==null) {
    if (pos.realized>0) book.wins++; else book.losses++;
    book.best = Math.max(pos.realized,book.best);
    book.cooldown = Object.fromEntries(Object.entries(book.cooldown).filter(([,until])=>until>now));
    book.cooldown[mint] = now+policy.cooldown;
    book.position = null;
  }
  const decision=fill(type,reason,cents,units,pnl,total);
  if (pos.guard) decision.event.guard=pos.guard;
  if (pos.stage) decision.event.exit={...exitPlan(pos),peak:pos.high/pos.entry,sold:units/pos.initialUnits};
  return decision;
}
