// Shared paper accounting: the price path between two scans and funding settlement.
const MINUTE=60_000, HOUR=60*MINUTE, FUNDING_JITTER=5*MINUTE;
export const defaultFundingInterval=8*HOUR;

const usable=bars=>(bars||[]).filter(b=>[b.openTime,b.closeTime,b.open,b.high,b.low,b.close].every(Number.isFinite))
  .sort((a,b)=>a.openTime-b.openTime);

// What has already been seen of the forming minute. Only movement after this point may trigger an order.
export function pathState(market,now) {
  const last=usable(market.bars1m).at(-1);
  return last?{seen:now,next:last.openTime+MINUTE,openTime:last.openTime,high:last.high,low:last.low}:
    {seen:now,next:now};
}

// Unseen price segments since the previous scan, oldest first. Minute mark-price candles are used when they
// reach far enough back; a longer outage is filled with 5m and then 15m last-price candles.
export function unseenPath(market,state,now) {
  if (!state) return [];
  const minutes=usable(market.bars1m);
  let bars=minutes.filter(b=>b.openTime>=state.next);
  let covered=minutes[0]?.openTime??Infinity;
  if (covered>state.next) for (const source of [market.bars5m,market.bars15m]) {
    const coarse=usable(source).filter(b=>b.closeTime<=now && b.openTime>=state.seen && b.openTime<covered);
    if (!coarse.length) continue;
    const end=coarse.at(-1).closeTime;
    bars=[...coarse,...bars.filter(b=>b.openTime>end)];
    covered=coarse[0].openTime;
  }
  const path=bars.map(b=>({time:b.openTime,open:b.open,high:b.high,low:b.low,close:b.close}));
  const same=state.openTime==null?null:minutes.find(b=>b.openTime===state.openTime);
  if (same && (same.high>state.high || same.low<state.low)) path.unshift({time:state.seen,open:null,
    high:same.high>state.high?same.high:null,low:same.low<state.low?same.low:null,close:same.close});
  return path;
}

export function nextFunding(market,time) {
  const interval=market.fundingIntervalMs>=HOUR?market.fundingIntervalMs:defaultFundingInterval;
  const later=[...(market.fundingHistory||[]).map(row=>row.time),Number(market.nextFundingTime)]
    .filter(value=>value>time+FUNDING_JITTER);
  return Math.min(time+interval,...later);
}

export function scheduleFunding(market,from,time) {
  let next=Number(from)||Number(market.nextFundingTime)||0;
  while (next>0 && next<=time) next=nextFunding(market,next);
  return next;
}

// Charges every funding period due by `until`. The exchange's settled rate is preferred; the last rate seen
// before settlement is the fallback. Fractions of a cent are carried to the next period.
export function settleFundingDue(holder,market,until,cents,charge) {
  let next=Number(holder.nextFundingTime)||0;
  if (!next) {holder.nextFundingTime=scheduleFunding(market,0,until);return;}
  while (next<=until) {
    const settled=(market.fundingHistory||[]).find(row=>Math.abs(row.time-next)<=FUNDING_JITTER);
    const rate=[settled?.rate,holder.fundingRate,Number(market.fundingRate)].find(Number.isFinite);
    if (rate!=null) {
      const exact=cents(rate)+(holder.fundingCarry||0),amount=Math.trunc(exact);
      holder.fundingCarry=exact-amount;
      if (amount) charge(amount,rate,next);
    }
    next=nextFunding(market,next);
  }
  holder.nextFundingTime=next;
}
