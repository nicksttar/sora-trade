import {exits,openPosition,advance,exitPlan,proceeds,exitSignal} from './exits.mjs';
import {pulseSnapshot} from './pulse.mjs';
import {lpCheck,observeLP,lpWait} from './liquidity.mjs';
// All cash, costs and realized P&L are integer USD cents. Prices are USD per token.
export const policy = Object.freeze({
  ...exits, initial:5000, allocation:.15, minScore:8, maxLag:90000, cooldown:1800000,
  slots:2, inactiveMs:600000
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
    ['AGE',Math.floor(age)+' min','3 min – 24 h', age>=3 && age<=1440, true],
    ['LIQUIDITY',usd(liq),'≥ $10,000',liq>=10000,true],
    ['VOLUME 5M',usd(volume),'≥ $500',volume>=500,true],
    ['SELLS 5M',String(pool.sells),'≥ 5',pool.sells>=5,true],
    ['MOMENTUM',pool.change.toFixed(2)+'%','>0 to +30% (5m)',pool.change>0 && pool.change<=30,true],
    ['BUYERS 5M',String(pool.buyers),'≥ 10',pool.buyers>=10,true],
    ['SWAPS 5M',String(count),'≥ 40',count>=40],
    ['BUY SHARE',percent(ratio),'≥ 52%',ratio>=.52],
    ['BUYERS / BUYS',percent(diversity),'≥ 32%',diversity>=.32],
    ['VOL / LIQ',turnover.toFixed(2)+'×','≤ 2.50×',turnover<=2.5]
  ].map(([label,value,target,pass,required=false])=>({label,value,target,pass,required}));
  const score = checks.filter(c=>c.pass).length;
  const failed = checks.find(c=>c.required && !c.pass);
  const reason = failed ? failed.label+' '+failed.value : score<policy.minScore ? 'Score below 8' : '';
  return {...pool,checks,score,reason};
}

export function initialBook() {
  return {cash:policy.initial, position:null, wins:0,losses:0,best:0,paused:false,cooldown:{},lastSwap:0};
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

export function quoteError(pool, swap, now) {
  if (lpCheck(pool)?.empty) return 'PumpSwap reserve depleted';
  if (!swap || swap.id!==pool.id || swap.mint!==pool.mint ||
      !Number.isFinite(swap.price) || swap.price<=0 || !Number.isFinite(swap.at)) return 'Missing swap';
  if (now-swap.at>policy.maxLag || swap.at>now+5000) return 'Stale swap';
  if (Math.abs(swap.price/pool.price-1)>.15) return 'Price mismatch';
  if (!(pool.liquidity>0)) return 'No liquidity';
  return '';
}

export function equity(book) {
  if (book.positions) return book.positions.reduce((value,p)=>value+(p.guard?.empty?0:proceeds(p.units,p.mark)),book.cash);
  const p = book.position;
  return book.cash + (p && !p.guard?.empty ? proceeds(p.units,p.mark) : 0);
}

// Shared by the shortlist selector and the final pre-fill check.
export function entryGate(pool,swap,now,risk) {
  const wait=reason=>({type:'WAIT',reason,event:null});
  const block=reason=>({type:'BLOCK',reason,event:null});
  if (risk?.id!==pool.id || risk.mint!==pool.mint || risk.at!==now || pool.contract?.mint!==pool.mint)
    return wait('Missing risk check');
  const lp=lpCheck(pool);
  if (lp?.status==='BLOCK') return block(lp.reason);
  if (lp && lp.status!=='OK') return wait(lp.reason);
  if (risk.status==='BLOCK') return block(risk.reason);
  if (risk.status!=='OK' || pool.contract.status!=='OK' || risk.flow?.status!=='OK')
    return wait(risk.reason || 'Incomplete checks');
  const pulse=risk.pulse;
  if (pulse?.status==='BLOCK') return block(pulse.reason);
  if (pulse?.status!=='READY') return wait(pulse?.reason || 'Missing pulse');
  if (pulse.end!==swap.at || !pulse.quoteHashes?.includes(swap.hash)) return wait('Unverified swap');
  return null;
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
  const error = quoteError(pool,swap,now);
  if (error) return verdict('WAIT',error);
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
    const {reason,score:rating} = evaluate(pool,now);
    if (reason) return verdict('BLOCK',reason);
    if (book.cooldown[mint]>now) return verdict('WAIT','Re-entry cooldown');
    const gate=entryGate(pool,swap,now,risk);
    if (gate) return gate;
    const {pulse}=risk;
    const cost = Math.floor(book.cash*policy.allocation);
    if (cost<100) return verdict('WAIT','Below $1 order');
    book.cash -= cost;
    const guard=observeLP(null,pool,now);
    book.position = {...openPosition(cost,price,now),id,mint,name,markAt:at,processedAt:at,guard,
      flow:{...exitSignal(pool,swap,now,risk),guard}};
    const decision=fill('BUY',rating+'/10 · Pulse '+pulse.score+'/3',cost,book.position.units);
    decision.event.pulse=pulseSnapshot(pulse);
    decision.event.exit=exitPlan(book.position);
    const {count,unique,coverage,top1,top3,flaggedShare,cycles,repeatGroups}=risk.flow;
    const {program,slot,extensions}=pool.contract;
    decision.event.risk={program,slot,extensions,count,unique,coverage,top1,top3,flaggedShare,cycles,repeatGroups,lp:pool.lp};
    return decision;
  }
  pos.processedAt=at;
  const action=advance(pos,price,now,{...exitSignal(pool,swap,now,risk),guard:pos.guard});
  if (pos.guard && pos.strategy!=='dynamic') pos.flow={kind:'unknown',guard:pos.guard};
  if (!action) {
    const stageLabel={START:'Monitoring swaps',TRIM:'Trail active',RUN:'Stake recovered',TAIL:'Runner active'};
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
