import {newRun,stepRun,comparePath,scenarios,totals} from './lab.mjs';
import {policy,quoteError} from './paper.mjs';
import {observeLP,lpWait} from './liquidity.mjs';
import {caseOpened,withdrawalStudy} from './incident.mjs';

// The account owns the Dynamic position. This journal cannot debit or credit it.
export function createTrials(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS lab_runs (
    opened INTEGER PRIMARY KEY, id TEXT NOT NULL, mint TEXT NOT NULL,
    lastSwap INTEGER NOT NULL, checked INTEGER NOT NULL,
    done INTEGER NOT NULL, body TEXT NOT NULL, warning TEXT
  );
  CREATE INDEX IF NOT EXISTS lab_pending ON lab_runs(done,checked)`);
  if (!db.prepare('PRAGMA table_info(lab_quotes)').all().some(c=>c.name==='flow')) {
    db.exec('ALTER TABLE lab_quotes ADD COLUMN flow TEXT');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS shadow_entries (
    seq INTEGER PRIMARY KEY, created INTEGER NOT NULL, swap_at INTEGER NOT NULL,
    id TEXT NOT NULL, mint TEXT NOT NULL, name TEXT NOT NULL, contour TEXT NOT NULL,
    reason TEXT NOT NULL, body TEXT NOT NULL, UNIQUE(id,mint,swap_at,reason)
  );
  CREATE INDEX IF NOT EXISTS shadow_recent ON shadow_entries(created DESC,seq DESC)`);

  const record=db.prepare('INSERT INTO lab_quotes(opened,time,price,flow) VALUES(?,?,?,?)');
  const current=db.prepare('SELECT * FROM lab_runs WHERE opened=?');
  const start=db.prepare('INSERT INTO lab_runs(opened,id,mint,lastSwap,checked,done,body) VALUES(?,?,?,?,?,0,?)');
  const save=db.prepare('UPDATE lab_runs SET lastSwap=?,checked=?,done=?,body=?,warning=NULL WHERE opened=?');
  const waiting=db.prepare('UPDATE lab_runs SET checked=?,warning=?,body=? WHERE opened=?');
  const next=db.prepare(`SELECT * FROM lab_runs WHERE done=0 AND json_extract(body,'$.positions.dynamic.units')=0
    AND (warning IS NULL OR checked<=?) ORDER BY checked,opened LIMIT 1`);
  const quotes=db.prepare('SELECT time,price,flow FROM lab_quotes WHERE opened=? ORDER BY seq');
  const entries=db.prepare(`WITH buys AS (SELECT seq,body FROM trades
    WHERE json_extract(body,'$.type')='BUY' AND json_extract(body,'$.exit.stage')='START'
  ) SELECT body FROM buys WHERE seq IN (SELECT seq FROM buys ORDER BY seq DESC LIMIT 20)
    OR json_extract(body,'$.time')=? ORDER BY seq DESC`);
  const all=db.prepare('SELECT body FROM lab_runs');
  const shadowInsert=db.prepare(`INSERT OR IGNORE INTO shadow_entries
    (created,swap_at,id,mint,name,contour,reason,body) VALUES(?,?,?,?,?,?,?,?)`);
  const shadowRows=db.prepare('SELECT body FROM shadow_entries ORDER BY created DESC,seq DESC LIMIT 100');

  function append(opened,run,q) {
    stepRun(run,q);
    record.run(opened,q.time,q.price,q.flow?JSON.stringify(q.flow):null);
    save.run(q.at,q.time,Number(run.done),JSON.stringify(run),opened);
  }

  // Invoked inside the exact transaction that saves the matching paper fill.
  function observe(q,event) {
    if (q.strategy!=='dynamic') {
      record.run(q.opened,q.time,q.price,q.flow?.guard?JSON.stringify(q.flow):null);
      return;
    }
    let run;
    if (event?.type==='BUY') {
      run=newRun(event.cents,q);
      start.run(q.opened,event.id,event.mint,q.at,q.time,JSON.stringify(run));
    } else {
      const row=current.get(q.opened);
      if (!row || row.done || q.at<=row.lastSwap) return;
      run=JSON.parse(row.body);
    }
    append(q.opened,run,q);
  }

  function shadow(event) {
    if (event?.type!=='SHADOW_ENTRY') return;
    shadowInsert.run(event.time,event.at,event.id,event.mint,event.name,
      event.contour || 'EARLY_SNIPE_LITE',event.reason,JSON.stringify(event));
  }

  // Once Dynamic is flat, keep the remaining timers on fresh swaps from the
  // original pool. A secondary USD price may validate a swap, never fill it.
  async function follow(row,pool,details,market,clock,paused) {
    if (!row || paused()) return;
    const run=JSON.parse(row.body);
    if (run.positions.dynamic.units>0) return;
    const skip=reason=>waiting.run(clock(),reason,JSON.stringify(run),row.opened);
    try {
      if (!pool) {
        const {quotes,time}=await market.fetchPairs([row]);
        pool=quotes.find(q=>q.id===row.id && q.mint===row.mint);
        if (!Number.isFinite(pool?.price) || pool.price<=0 || !(pool.liquidity>0) || !Number.isSafeInteger(time) ||
            Math.abs(time-clock())>policy.maxLag) return skip('Waiting for pool price');
        if (market.inspectLiquidity) pool={...pool,lp:(await market.inspectLiquidity([pool])).get(pool.id)};
      }
      run.guard=observeLP(run.guard,pool,clock());
      const {swap}=details || await market.detail(pool,false);
      if (paused()) return;
      const now=clock();
      const reason=lpWait(run.guard,swap,pool) || quoteError(pool,swap,now);
      if (reason || swap.at<=row.lastSwap) return skip(reason || 'Awaiting new swap');
      db.exec('BEGIN IMMEDIATE');
      try {
        append(row.opened,structuredClone(run),{price:swap.price,at:swap.at,time:now,
          flow:run.guard?{kind:'unknown',guard:run.guard}:undefined});
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    } catch (e) {
      skip('Waiting for market data');
      console.warn('Lab quote unavailable:',e.message);
    }
  }

  function report(held) {
    const recorded=entries.all(caseOpened).map(row=>{
      const buy=JSON.parse(row.body);
      const {time,name,cents,pulse}=buy;
      const samples=quotes.all(time).map(q=>({...q,flow:q.flow?JSON.parse(q.flow):undefined}));
      if (!samples.length) return null;
      const run=current.get(time);
      const archive=!run;
      const position=held.find(p=>p.opened===time);
      const incident=archive?withdrawalStudy(buy,samples,policy.maxLag):undefined;
      return {name,opened:time,cost:cents,pulse,archive,count:samples.length,
        incident,unpriced:!!position?.parkedAt || !!position?.guard?.empty,
        open:archive?!!position:!run.done,warning:position?.unpriced || run?.warning,last:samples.at(-1).time,
        peak:samples.reduce((best,q)=>Math.max(best,q.price/samples[0].price),1),
        path:comparePath(samples,cents,archive,incident)};
    }).filter(Boolean);
    return {recorded,shadowCases:shadowRows.all().map(row=>JSON.parse(row.body)),
      summary:totals(all.all().map(r=>JSON.parse(r.body))),
      examples:scenarios(Math.floor(policy.initial*policy.allocation))};
  }
  return {observe,report,follow,next:now=>next.get(now-120000),shadow};
}
