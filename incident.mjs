import {classifyLP,observeLP,lpWait} from './liquidity.mjs';
import {openPosition,advance} from './exits.mjs';

// Historical case study only. Public PumpSwap transactions, amounts in raw
// units. No address or event from this module is used by the live risk engine.
const ryoshi={
  id:'Gd7d2VisGg7XHT5XLdMAqKjgCtLrTyvMTiJzrtPkvR3b',
  mint:'HVLJ4L2WzkQHi2oWtaZoQNpjYBDQsVzCALD6HRLmpump',
  lpMint:'5kywPSKSRLsDX9giyWYUK1safBH5Z5hr7buquS1Bb8Qc',
  issued:'11357816691500',remaining:'8518362518625',
  // Pool.lp_supply after both withdraw burns, from the on-chain pool account.
  residual:100n,
  events:[
    {time:Date.parse('2026-12-22T09:04:51Z'),slot:484543549,tx:'3xrB8aUQ2LX617KMcrWA7rN49PtuvKGdnDh217izP5enotfPNba5yrTr2sQT5YXSBdHa4wMyQ11jkUmRbLzRJAdM',after:'129000000000'},
    {time:Date.parse('2026-12-22T10:32:14Z'),slot:484567747,tx:'31FJ57n9xNruoUf2tvg8Vs2qda6sYZx9JZ7vYaDNXknxDegmqScbiMLBroexWTVvBhKp8cb36ADE3EaLUteyqBQ4',before:'364680172735',after:'273510129553'},
    {time:Date.parse('2026-12-22T10:54:39Z'),slot:484573999,tx:'5SaytPhNx1hCPgFh4z4v8PyCqkpBnFnqtCNjvSa7yoeSBJgGK4Cg5KJF2JoWQDMiD3xTec5aUPLNyad2aoaUQTVV',before:'365338075513',after:'5'}
  ]
};

export const caseOpened=1797930518356;

export function withdrawalStudy(buy,quotes,maxLag) {
  const {id,mint,lpMint,issued,remaining,residual,events}=ryoshi;
  const [created,first,final]=events;
  if (buy.time!==caseOpened || buy.id!==id || buy.mint!==mint ||
      quotes[0]?.time!==buy.time || quotes[0].price!==buy.price) return;
  const high=String(BigInt(issued)+residual);
  const entry=classifyLP(high,issued,created.after);
  const lp={id,mint,lpMint,slot:first.slot,
    ...classifyLP(String(BigInt(remaining)+residual),remaining,first.after)};
  // Isolate only the withdrawal rule: the current entry filter would skip
  // this pool altogether. Use the original Runner up to the alert.
  const runner=openPosition(buy.cents,buy.price,buy.time,'timer15');
  let guard;
  for (const q of quotes.slice(1)) {
    if (q.time>=final.time || !runner.units) break;
    if (q.time>=first.time) {
      guard=observeLP(guard || {lpMint,high,slot:created.slot},{id,mint,lp},q.time);
      // Old lab_quotes lack swap timestamps. Even the earliest possible swap
      // within the accepted age limit must be newer than our detection.
      if (lpWait(guard,{at:q.time-maxLag},{id,mint,lp})) continue;
    }
    const before=runner.returned;
    const sale=advance(runner,q.price,q.time,{kind:'unknown',guard});
    if (guard?.alert && sale?.reason===guard.alert) {
      return {events,entryShare:entry.share,entryStatus:entry.status,drop:guard.drop,
        detected:guard.detected,exit:q.time,price:q.price,multiple:q.price/buy.price,
        before,extra:sale.cents,net:sale.total,maxLag};
    }
  }
}
