import {openPosition,advance,exitPlan,proceeds} from './exits.mjs';

// Each point gives minutes since entry and a price relative to the entry price.
// These paths exist only inside the comparison view and never reach the ledger.
const examples=[
  ['2× → 5×',[[0,1],[2,1.08],[4,1.25],[6,1.48],[9,1.36],[12,1.72],[15,2],[18,2.4],[21,2.13],[25,3.2],[32,4],[38,5],[45,4.2],[52,3.4]]],
  ['Sharp reversal',[[0,1],[2,1.16],[4,1.32],[6,1.5],[8,1.34],[9,1.17],[12,.94]]],
  ['Gap to 4×',[[0,1],[5,1.06],[15,4.2],[20,5.4],[25,4.4],[35,6.1],[40,4.2]]],
  ['Slow start',[[0,1],[5,1.03],[10,1.12],[15,1.08,'growth'],[18,1.04],[20,1.15,'support'],[24,1.43],[27,2.1],[33,1.45]]],
  ['Large sellers',[[0,1],[4,1.17],[5,1.14,'selling'],[6,1.11,'selling'],[10,1.02],[13,.89]]],
  ['Late breakout',[[0,1],[10,1.03],[15,1.01],[22,1.18],[31,2.5],[39,5.2],[45,3.2]]]
];

export const plans=['dynamic','timer15','timer45'];

export function newRun(cost,quote,archive=false) {
  const {price,time}=quote;
  const positions={};
  for (const key of archive?['runner','legacy']:plans) {
    const p=openPosition(cost,price,time,key==='runner'?'timer15':key);
    positions[key]={...p,bestValue:cost,drawdown:0};
  }
  return {cost,units:positions[archive?'runner':'dynamic'].units,positions,peak:1,count:0,done:false};
}

function point(p,fill,cost,units,initial,time) {
  const closed=p.units===0;
  const returned=cost-p.cost+p.realized;
  const left=p.units/units;
  const value=returned+proceeds(p.units,p.mark);
  p.bestValue=Math.max(p.bestValue,value);
  p.drawdown=Math.max(p.drawdown,1-value/p.bestValue);
  if (closed && fill) {
    p.closedAt=time;
    p.exitReason=fill.reason;
  }
  return {stage:closed?'CLOSED':p.stage || 'LEGACY',left,returned,realized:p.realized,
    pnl:value-cost,drawdown:p.drawdown,elapsed:(p.closedAt??time)-p.opened,
    stop:closed?null:exitPlan(p).stopPrice/p.entry,
    action:initial?'Entry':fill?.reason || p.exitReason || p.review || 'Hold',
    sold:fill?fill.units/units:0};
}

// Each open variant receives one copy of each accepted observation.
export function stepRun(run,q) {
  const initial=run.count===0;
  const first=Object.values(run.positions)[0];
  const result={ms:q.time-first.opened,multiple:q.price/first.entry,flow:q.flow};
  if (q.flow?.guard) run.guard=q.flow.guard;
  run.peak=Math.max(run.peak,result.multiple);
  run.count++;
  run.done=true;
  for (const [key,p] of Object.entries(run.positions)) {
    const flow=key==='guarded' && q.time===run.incident.exit?
      {guard:{alert:'LP withdrawal'}}:q.flow;
    const fill=!initial && p.units>0 ? advance(p,q.price,q.time,flow) : null;
    result[key]=point(p,fill,run.cost,run.units,initial,q.time);
    if (p.units>0) run.done=false;
  }
  return result;
}

export function comparePath(quotes,cost,archive=false,incident) {
  const run=newRun(cost,quotes[0],archive);
  if (archive && incident) {
    run.incident=incident;
    run.positions.guarded=structuredClone(run.positions.runner);
  }
  const path=[];
  const stride=Math.max(1,Math.ceil(quotes.length/240));
  for (const [i,q] of quotes.entries()) {
    const step=stepRun(run,q);
    if (i%stride===0 || i===quotes.length-1 || Object.keys(run.positions).some(k=>step[k].sold)) path.push(step);
  }
  return path;
}

// Completed matched trades only. These are independent trades, not three portfolios.
export function totals(runs) {
  const scores=Object.fromEntries(plans.map(k=>[k,{net:0,wins:0,drawdown:0,held:0,x2:0,x5:0,x10:0}]));
  let closed=0,open=0;
  for (const run of runs) {
    if (!run.done) {open++; continue}
    closed++;
    for (const k of plans) {
      const p=run.positions[k],s=scores[k];
      s.net+=p.realized;
      s.wins+=Number(p.realized>0);
      s.drawdown=Math.max(s.drawdown,p.drawdown);
      s.held+=p.closedAt-p.opened;
      for (const n of [2,5,10]) if (p.high/p.entry<n && run.peak>=n) s['x'+n]++;
    }
  }
  return {closed,open,scores};
}

export function scenarios(cost) {
  return examples.map(([name,points])=>({name,cost,path:comparePath(points.map(([minutes,price,kind='neutral'])=>
    ({time:minutes*60000,price,flow:{kind,end:minutes*60000}})),cost)}));
}
