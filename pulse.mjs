// Pulse is a paper entry condition, not a probability estimate.
// Time is anchored to the last observed swap so API latency does not truncate
// the most recent window. Never estimate an earlier rate from a partial window.
import {strategyConfig} from './strategy.mjs';
export const pulseRules=Object.freeze({
  windows:Object.freeze([60,30,15]), perWindow:5, minCoverage:.8, minBaseline:50,
  acceleration:strategyConfig.pulse.acceleration, buyerGrowth:1.2, freshCount:3, freshShare:.5,
  leaderSize:1.5, leaderShare:.2, leaderNet:.2, distribution:-.4, buyShare:.55, required:2
});

const k=pulseRules;
const sum=rows=>rows.reduce((v,r)=>v+r.volume,0);
const ratio=(a,b)=>b>0?a/b:0;
const buyerSet=rows=>new Set(rows.filter(r=>r.side==='buy').map(r=>r.wallet));

function interval(all,valid,excluded,begin,end) {
  const within=r=>r.at>begin && r.at<=end;
  const raw=all.filter(within);
  const known=valid.filter(within);
  const clean=known.filter(r=>!excluded.has(r));
  const volume=sum(clean);
  const buys=sum(clean.filter(r=>r.side==='buy'));
  return {clean,summary:{count:clean.length,volume,buys,buyShare:ratio(buys,volume),
    buyers:buyerSet(clean).size,excluded:known.length-clean.length,
    coverage:Math.min(ratio(clean.length,raw.length),ratio(volume,sum(raw)))}};
}

function leaders(rows,total) {
  const byAddress=new Map();
  for (const s of rows) {
    const row=byAddress.get(s.wallet) || {address:s.wallet,volume:0,net:0};
    row.volume+=s.volume;
    row.net+=s.side==='buy'?s.volume:-s.volume;
    byAddress.set(s.wallet,row);
  }
  const sorted=[...byAddress.values()].sort((a,b)=>b.volume-a.volume ||
    a.address.localeCompare(b.address));
  const mid=Math.floor(sorted.length/2);
  const median=(sorted[mid].volume+sorted[Math.floor((sorted.length-1)/2)].volume)/2;
  const minimum=median*k.leaderSize;
  const top=sorted.filter(row=>row.volume>=minimum).slice(0,3);
  const volume=sum(top);
  const net=top.reduce((n,r)=>n+r.net,0);
  return {top,minimum,share:ratio(volume,total),net,netShare:ratio(net,volume),
    buyers:top.filter(r=>r.net>0).length};
}

export function inspectPulse(all,valid,excluded,now,maxLag) {
  const end=valid.at(-1)?.at;
  const base={end:end??null,status:'UNKNOWN',score:null};
  if (!end || now-end>maxLag) return {...base,reason:'No recent swaps'};
  const span=end-valid[0].at;
  const seconds=k.windows.find(s=>span>=2*s*1000);
  if (!seconds) return {...base,reason:'Short trade history'};
  const cut=end-seconds*1000;
  const before=interval(all,valid,excluded,cut-seconds*1000,cut);
  const after=interval(all,valid,excluded,cut,end);
  const previous=before.summary,current=after.summary;
  const metrics={...base,seconds,previous,current};
  if (Math.min(previous.coverage,current.coverage)<k.minCoverage)
    return {...metrics,reason:'Low window coverage'};
  if (Math.min(previous.count,current.count)<k.perWindow)
    return {...metrics,reason:'Thin trade window'};
  if (previous.volume<k.minBaseline) return {...metrics,reason:'Low base volume'};

  // Exclude suspect trades from the votes, but remember their buyers so they
  // never masquerade as newly arriving addresses.
  const seen=buyerSet(valid.filter(r=>r.at<=cut));
  const fresh=[...buyerSet(after.clean)].filter(address=>!seen.has(address)).length;
  const large=leaders(after.clean,current.volume);
  const acceleration=current.volume/previous.volume;
  const significant=large.share>=k.leaderShare;
  const freshShare=ratio(fresh,current.buyers);
  const adaptiveShort=seconds===strategyConfig.pulse.shortWindowSeconds &&
    current.buyShare>=strategyConfig.pulse.adaptiveBuyShare &&
    freshShare>=strategyConfig.pulse.adaptiveNewBuyerShare && large.net>0;
  const votes={
    volume:acceleration>=k.acceleration || adaptiveShort,
    buyers:fresh>=k.freshCount && fresh>=k.freshShare*current.buyers &&
      current.buyers>=previous.buyers*k.buyerGrowth,
    leaders:significant && large.buyers>=2 && large.netShare>=k.leaderNet
  };
  const score=Object.values(votes).filter(Boolean).length;
  const distribution=significant && large.netShare<=k.distribution;
  const ready=score>=k.required && current.buyShare>=k.buyShare;
  const quoteHashes=after.clean.filter(s=>s.at===end).map(s=>s.hash);
  return {...metrics,acceleration,fresh,freshShare,adaptiveShort,large,votes,score,quoteHashes,
    status:distribution?'BLOCK':ready?'READY':'WATCH',
    reason:distribution?'Large sellers':current.buyShare<k.buyShare?'Weak buy volume':
      !ready?'Pulse '+score+'/3 · wait':'Pulse '+score+'/3'};
}

export function pulseSnapshot(p) {
  return {score:p.score,seconds:p.seconds,end:p.end,votes:p.votes,acceleration:p.acceleration,
    fresh:p.fresh,buyers:p.current.buyers,priorBuyers:p.previous.buyers,
    volume:p.current.volume,priorVolume:p.previous.volume,buyShare:p.current.buyShare,
    freshShare:p.freshShare,adaptiveShort:!!p.adaptiveShort,
    leaderNet:p.large.net,leaderShare:p.large.share,leaderBuyers:p.large.buyers};
}
