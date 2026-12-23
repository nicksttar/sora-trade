// Both the desk and the comparison lab use these exact fills and fees.
// Quantities are tokens. Cash, cost basis and P&L are integer cents.
import {strategyConfig} from './strategy.mjs';
export const exits = Object.freeze({
  friction:.005, stop:.08, holdMs:15*60000, idleMs:30*60000,
  longHoldMs:45*60000, reviewMs:5*60000, fadeRatio:.75, weakShare:.45,
  confirmationMs:180000, deriskAt:strategyConfig.exits.deriskAt,
  tailAt:strategyConfig.exits.tailAt, tailBase:strategyConfig.exits.tailBase,
  deriskStop:strategyConfig.exits.deriskStop, tailTrail:strategyConfig.exits.tailTrail,
  moonbagTrail:strategyConfig.exits.moonbagTrail
});
const k=exits;
export const proceeds = (units,price)=>Math.round(units*price*(1-k.friction)*100);

export function openPosition(cost,price,now,strategy='dynamic',contour='MOMENTUM_CONT') {
  const units=cost/100/price*(1-k.friction);
  const position={cost,units,entry:price,opened:now,high:price,realized:0,mark:price};
  // Compatibility with positions opened by the original paper desk.
  if (strategy===true || strategy==='legacy') return {...position,partial:false};
  const stop=strategyConfig.exits.startStop[contour] ?? k.stop;
  return {...position,stage:'START',contour,initialCost:cost,initialUnits:units,
    strategy,reviewAt:now+(strategy==='timer45'?k.longHoldMs:k.holdMs),
    stopPrice:price*(1-stop),peakAt:now,returned:0};
}

function trail(p) {
  if (p.stage!=='TAIL') return 0;
  return p.high/p.entry>k.tailBase?k.moonbagTrail:k.tailTrail;
}

export function exitPlan(p) {
  if (!p) return null;
  if (!p.stage) {
    return {stage:'LEGACY',left:p.partial ? .5 : 1,next:p.partial?null:1.15,
      stopPrice:p.partial?p.high*.92:p.entry*.92,deadline:p.opened+900000};
  }
  return {stage:p.stage,strategy:p.strategy || 'timer15',flow:p.flow,review:p.review,
    left:p.units/p.initialUnits,stopPrice:p.stopPrice,
    contour:p.contour || 'MOMENTUM_CONT',
    next:({START:k.deriskAt,DERISK:k.tailAt})[p.stage] ?? null,
    deadline:p.strategy==='dynamic'?null:p.stage==='START'?(p.reviewAt??p.opened+k.holdMs):null,
    returned:p.returned,initialCost:p.initialCost,trail:trail(p)};
}

// Preserve the previous rules for old positions and the lab comparison.
function legacyExit(p,price,now) {
  if (price<=p.entry*.92) return {type:'STOP',reason:'Stop threshold'};
  if (p.partial && price<=p.high*.92) return {type:'SELL',reason:'Trailing exit'};
  if (now-p.opened>=900000) return {type:'SELL',reason:'Time limit'};
  if (!p.partial && price>=p.entry*1.15) {
    p.partial=true;
    return {type:'PARTIAL',reason:'Take half',units:p.units/2};
  }
}

// A signal belongs to a single verified swap. Missing evidence is never a sell vote.
export function exitSignal(pool,swap,now,risk,context={}) {
  const pulse=risk?.pulse;
  if (risk?.id!==pool.id || risk.mint!==pool.mint || risk.at!==now ||
      !pulse || pulse.status==='UNKNOWN' || pulse.end!==swap.at || !pulse.quoteHashes?.includes(swap.hash) ||
      !pulse.current || !pulse.previous || !pulse.large || !pulse.votes) return {kind:'unknown'};
  const {current,previous,acceleration,votes,large,fresh}=pulse;
  const largeSellers=pulse.status==='BLOCK';
  const selling=largeSellers && context.reserveDrop===true;
  const fading=acceleration<k.fadeRatio && current.buyers<previous.buyers && current.buyShare<k.weakShare;
  const healthy=risk.flow?.status==='OK' && risk.flow.pattern!=='BLOCK';
  const growing=healthy && votes.volume && votes.buyers && pulse.status==='READY';
  const support=healthy && votes.leaders && current.buyShare>=.5;
  return {kind:selling?'selling':fading?'fading':growing?'growth':support?'support':'neutral',
    end:pulse.end,seconds:pulse.seconds,acceleration,fresh,buyers:current.buyers,priorBuyers:previous.buyers,
    buyShare:current.buyShare,leaderNet:large.net,largeSellers,reserveDrop:!!context.reserveDrop};
}

function runnerExit(p,price,now,flow) {
  if (price<=p.stopPrice) return p.stage==='START'
    ? {type:'STOP',reason:'Stop threshold'} : {type:'SELL',reason:'Trailing exit'};
  if (flow.kind==='selling' && flow.reserveDrop===true)
    return {type:'SELL',reason:'Large sellers + reserve drop'};

  let units=0,reason;
  if (p.stage==='START' && price>=p.entry*k.deriskAt) {
    const target=Math.ceil(p.initialCost*(1+k.friction));
    const due=Math.max(0,target-p.returned);
    units=Math.min(p.units,due/100/(price*(1-k.friction)));
    p.stage='DERISK';
    p.stopPrice=Math.max(p.stopPrice,p.entry*(1+k.deriskStop));
    reason='Recover stake + costs';
  }
  if (p.stage==='DERISK' && price>=p.entry*k.tailAt) p.stage='TAIL';
  if (p.stage==='TAIL') {
    const multiple=p.high/p.entry;
    const distance=multiple>k.tailBase?k.moonbagTrail:k.tailTrail;
    p.stopPrice=Math.max(p.stopPrice,p.high*(1-distance));
  }
  if (units>0) {
    return {type:'PARTIAL',reason,units};
  }
  if (p.strategy!=='dynamic' && p.stage==='START' && now>=(p.reviewAt??p.opened+k.holdMs)) {
    return {type:'SELL',reason:'Time limit'};
  }
}

// Called once per accepted quote. No use of candle highs or future samples.
export function advance(p,price,now,flow={kind:'unknown'}) {
  p.mark=price;
  if (price>p.high) {
    p.high=price;
    if (p.stage) p.peakAt=now;
  }
  if (p.strategy==='dynamic') p.flow=flow;
  const action=flow.guard?.alert ? {type:'SELL',reason:flow.guard.alert} :
    p.stage?runnerExit(p,price,now,flow):legacyExit(p,price,now);
  if (!action) return null;
  const {type,reason,units=p.units}=action;
  const closed=type!=='PARTIAL';
  const cents=proceeds(units,price);
  const remaining=closed?0:p.units-units;
  const basis=closed?0:p.stage?Math.round(p.initialCost*remaining/p.initialUnits):Math.ceil(p.cost/2);
  const pnl=cents-(p.cost-basis);
  p.cost=basis;
  p.units=remaining;
  p.realized+=pnl;
  if (p.stage) p.returned+=cents;
  return {type,reason,cents,units,pnl,total:closed?p.realized:null};
}
