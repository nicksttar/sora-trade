// Both the desk and the comparison lab use these exact fills and fees.
// Quantities are tokens. Cash, cost basis and P&L are integer cents.
export const exits = Object.freeze({
  friction:.005, stop:.08, holdMs:15*60000, idleMs:30*60000,
  longHoldMs:45*60000, reviewMs:5*60000, fadeRatio:.75, weakShare:.45,
  confirmationMs:180000,
  trimAt:1.25, trimFraction:.20, recoverAt:2, tailAt:4, tailSale:.50,
  trimTrail:.20, runTrail:.25, tailTrail:.30
});
const k=exits;
export const proceeds = (units,price)=>Math.round(units*price*(1-k.friction)*100);

export function openPosition(cost,price,now,strategy='dynamic') {
  const units=cost/100/price*(1-k.friction);
  const position={cost,units,entry:price,opened:now,high:price,realized:0,mark:price};
  // Compatibility with positions opened by the original paper desk.
  if (strategy===true || strategy==='legacy') return {...position,partial:false};
  return {...position,stage:'START',initialCost:cost,initialUnits:units,
    strategy,reviewAt:now+(strategy==='timer45'?k.longHoldMs:k.holdMs),
    stopPrice:price*(1-k.stop),peakAt:now,returned:0};
}

function trail(stage) {
  return {TRIM:k.trimTrail,RUN:k.runTrail,TAIL:k.tailTrail}[stage];
}

export function exitPlan(p) {
  if (!p) return null;
  if (!p.stage) {
    return {stage:'LEGACY',left:p.partial ? .5 : 1,next:p.partial?null:1.15,
      stopPrice:p.partial?p.high*.92:p.entry*.92,deadline:p.opened+900000};
  }
  return {stage:p.stage,strategy:p.strategy || 'timer15',flow:p.flow,review:p.review,
    left:p.units/p.initialUnits,stopPrice:p.stopPrice,
    next:({START:k.trimAt,TRIM:k.recoverAt,RUN:k.tailAt})[p.stage] ?? null,
    deadline:p.stage==='START'?(p.reviewAt??p.opened+k.holdMs):p.stage==='TRIM'?p.peakAt+k.idleMs:null,
    returned:p.returned,initialCost:p.initialCost,trail:trail(p.stage) || 0};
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
export function exitSignal(pool,swap,now,risk) {
  const pulse=risk?.pulse;
  if (risk?.id!==pool.id || risk.mint!==pool.mint || risk.at!==now ||
      !pulse || pulse.status==='UNKNOWN' || pulse.end!==swap.at || !pulse.quoteHashes?.includes(swap.hash) ||
      !pulse.current || !pulse.previous || !pulse.large || !pulse.votes) return {kind:'unknown'};
  const {current,previous,acceleration,votes,large,fresh}=pulse;
  const selling=pulse.status==='BLOCK';
  const fading=acceleration<k.fadeRatio && current.buyers<previous.buyers && current.buyShare<k.weakShare;
  const healthy=risk.flow?.status==='OK' && risk.flow.pattern!=='BLOCK';
  const growing=healthy && votes.volume && votes.buyers && pulse.status==='READY';
  const support=healthy && votes.leaders && current.buyShare>=.5;
  return {kind:selling?'selling':fading?'fading':growing?'growth':support?'support':'neutral',
    end:pulse.end,seconds:pulse.seconds,acceleration,fresh,buyers:current.buyers,priorBuyers:previous.buyers,
    buyShare:current.buyShare,leaderNet:large.net};
}

function reassess(p,now,flow) {
  p.flow=flow;
  p.review=null;
  const weak=flow.kind==='selling' || flow.kind==='fading';
  if (weak && Number.isFinite(flow.end)) {
    const gap=flow.end-(p.weakAt??-Infinity);
    if (gap>=30000 && gap<=k.confirmationMs) {
      return {type:'SELL',reason:flow.kind==='selling'?'Large sellers':'Demand faded'};
    }
    if (gap>k.confirmationMs) p.weakAt=flow.end;
    p.review=flow.kind==='selling'?'Large sellers 1/2':'Weak demand 1/2';
  } else p.weakAt=null;
  if (p.stage!=='START' || now<p.reviewAt) return;
  if (flow.kind==='growth' || flow.kind==='support') {
    p.reviewAt=now+k.reviewMs;
    p.review=flow.kind==='growth'?'Demand rising +5m':'Large buyers +5m';
    return;
  }
  return {type:'SELL',reason:flow.kind==='unknown'?'Review · no data':'Review · no support'};
}

function runnerExit(p,price,now,flow) {
  if (price<=p.stopPrice) return p.stage==='START'
    ? {type:'STOP',reason:'Stop threshold'} : {type:'SELL',reason:'Trailing exit'};

  // A gap can cross several targets. Compute one sale at the observed price,
  // skipping the small trim if principal can already be returned.
  let units=0,reason;
  if (price>=p.entry*k.recoverAt && (p.stage==='START' || p.stage==='TRIM')) {
    const due=p.initialCost-p.returned;
    units=due/100/(price*(1-k.friction));
    p.stage='RUN';
    reason='Recover stake';
  } else if (p.stage==='START' && price>=p.entry*k.trimAt) {
    units=p.initialUnits*k.trimFraction;
    p.stage='TRIM';
    reason='Trim 20%';
  }
  if (p.stage==='RUN' && price>=p.entry*k.tailAt) {
    reason=units?'Recover + halve':'Halve runner';
    units+=(p.units-units)*k.tailSale;
    p.stage='TAIL';
  }
  if (p.stage!=='START') {
    // Switching to a wider trail can never lower an existing stop.
    p.stopPrice=Math.max(p.stopPrice,p.entry,p.high*(1-trail(p.stage)));
  }
  if (units>0) {
    p.weakAt=null;
    p.review=null;
    return {type:'PARTIAL',reason,units};
  }
  if (p.strategy==='dynamic' && (p.stage==='START' || p.stage==='TRIM')) {
    const sell=reassess(p,now,flow);
    if (sell) return sell;
  } else if (p.stage==='START' && now>=(p.reviewAt??p.opened+k.holdMs)) {
    return {type:'SELL',reason:'Time limit'};
  }
  if (p.stage==='TRIM' && now-p.peakAt>=k.idleMs) return {type:'SELL',reason:'No new high'};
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
