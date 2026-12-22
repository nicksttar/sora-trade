import {isAddress} from './solana.mjs';

const day=86400000;
const positive=x=>Number.isFinite(x) && x>0;
const valid=p=>isAddress(p.id) && isAddress(p.mint) && positive(p.price);

function skipReason(p,focus,decision,holding) {
  if (holding) return 'Position occupied';
  if (p.id===focus?.id) return decision.reason;
  return p.reason || (p.signal && !p.signal.ready ? p.signal.reason : '') ||
    (p.signal?'Other candidate selected':'Outside top two');
}

function groupReason(reason) {
  for (const key of ['AGE','LIQUIDITY','VOLUME 5M','SELLS 5M','MOMENTUM','BUYERS 5M']) {
    if (reason.startsWith(key+' ')) return key;
  }
  if (reason.startsWith('Pulse ')) return 'Pulse score';
  return reason;
}

// The API identifies a pair by its pool address. Match both assets as well.
// These prices are for retrospective observation only, never for fills.
export function pairPrices(rows,targets) {
  const wanted=new Map(targets.map(p=>[p.id,p.mint]));
  const quotes=[];
  for (const p of rows) {
    if (p?.chainId!=='solana' || !wanted.has(p.pairAddress) ||
        p.baseToken?.address!==wanted.get(p.pairAddress) ||
        p.quoteToken?.address!=='So11111111111111111111111111111111111111112' ||
        !positive(Number(p.txns?.m5?.buys)+Number(p.txns?.m5?.sells))) continue;
    // Pump.fun sometimes publishes price and volume without a liquidity field.
    // A reported zero reserve is still rejected, even for an active pair.
    const activeCurve=p.dexId==='pumpfun' && p.liquidity?.usd==null && positive(Number(p.volume?.m5));
    if (!activeCurve && !positive(Number(p.liquidity?.usd))) continue;
    const price=Number(p.priceUsd);
    if (positive(price)) quotes.push({id:p.pairAddress,mint:p.baseToken.address,price,
      liquidity:activeCurve?null:Number(p.liquidity.usd)});
  }
  return quotes;
}

export async function fetchPairs(targets) {
  const ids=targets.map(t=>t.id).join(',');
  const res=await fetch('https://api.dexscreener.com/latest/dex/pairs/solana/'+ids,
    {signal:AbortSignal.timeout(6000),redirect:'error'});
  if (!res.ok) {
    const error=Error('DEX Screener HTTP '+res.status);
    const retry=res.headers.get('retry-after');
    if (res.status===429) error.retryAt=Math.max(Date.now()+60000,
      Number(retry)>0?Date.now()+1000*Number(retry):Date.parse(retry)||0);
    throw error;
  }
  const time=Date.parse(res.headers.get('date'));
  if (!Number.isFinite(time) || Math.abs(Date.now()-time)>120000) throw Error('Stale pair data');
  const data=await res.json();
  if (!Array.isArray(data.pairs)) throw Error('No matching pairs');
  return {time,quotes:pairPrices(data.pairs,targets)};
}

export function createTracker(db) {
  const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='watch_cases'").get();
  db.exec(`CREATE TABLE IF NOT EXISTS watch_cases (
    seq INTEGER PRIMARY KEY, mint TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
    kind TEXT NOT NULL, started INTEGER NOT NULL, until INTEGER NOT NULL, base REAL NOT NULL,
    cause TEXT NOT NULL, reason TEXT NOT NULL, info TEXT NOT NULL,
    peak REAL, peakAt INTEGER, source TEXT, firstSeen INTEGER, lastSeen INTEGER, samples INTEGER DEFAULT 0,
    due INTEGER NOT NULL, priority INTEGER NOT NULL, backfill INTEGER DEFAULT 0, filledTo INTEGER DEFAULT 0,
    UNIQUE(mint,started,kind)
  );
  CREATE INDEX IF NOT EXISTS watch_mints ON watch_cases(mint,until);
  CREATE INDEX IF NOT EXISTS watch_due ON watch_cases(due);
  CREATE INDEX IF NOT EXISTS watch_backfill ON watch_cases(backfill) WHERE backfill>0;`);
  const add=db.prepare(`INSERT OR IGNORE INTO watch_cases
    (mint,id,name,kind,started,until,base,cause,reason,info,due,priority,backfill)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const active=db.prepare('SELECT seq FROM watch_cases WHERE mint=? AND until>?');
  const end=db.prepare(`UPDATE watch_cases SET until=?,due=0,backfill=CASE WHEN kind='SOLD' THEN 1 ELSE 0 END
    WHERE mint=? AND started<=? AND until>?`);
  const update=db.prepare(`UPDATE watch_cases SET
    peakAt=CASE WHEN peak IS NULL OR peak<? THEN ? ELSE peakAt END,
    source=CASE WHEN peak IS NULL OR peak<? THEN ? ELSE source END,
    peak=max(coalesce(peak,0),?),samples=samples+1,
    firstSeen=min(coalesce(firstSeen,?),?),lastSeen=max(coalesce(lastSeen,?),?)
    WHERE seq=? AND started<? AND until>?`);
  function observe(seq,price,time,source) {
    if (positive(price)) update.run(price,time,price,source,price,time,time,time,time,seq,time,time);
  }

  function execution(t,imported=false) {
    if (!t || !valid(t) || !Number.isSafeInteger(t.time)) return;
    if (t.type==='BUY') {
      end.run(t.time,t.mint,t.time,t.time);
    } else if (t.type==='SELL' || t.type==='STOP') {
      const reason=t.reason || t.type;
      add.run(t.mint,t.id,t.name,'SOLD',t.time,t.time+day,t.price,reason,reason,
        JSON.stringify({origin:t.type,total:t.total}),t.time+60000,1,imported?1:t.time+day);
    }
  }

  // Replay only historical executions. No skipped opportunity is invented.
  if (!exists) {
    for (const row of db.prepare('SELECT body FROM trades ORDER BY seq').iterate()) {
      execution(JSON.parse(row.body),true);
    }
  }
  // Resume interrupted historical downloads on launch. Normal final checks wait for expiry.
  db.exec("UPDATE watch_cases SET backfill=1 WHERE backfill>1 AND backfill<>until");

  function writeBatch(write) {
    db.exec('BEGIN IMMEDIATE');
    try {
      write();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  const match=db.prepare('SELECT seq FROM watch_cases WHERE mint=? AND id=? AND started<? AND until>?');
  function scan({pools,focus,decision,held,paused,now,owned=held?[held]:[],events=[decision.event]}) {
    // Close the watch before recording the new buy or any prices from that scan.
    for (const event of events) execution(event);
    const excluded=new Set([...owned,...events].filter(Boolean).map(p=>p.mint));
    const seen=new Set();
    for (const p of pools) {
      if (!valid(p) || excluded.has(p.mint) || seen.has(p.mint)) continue;
      const live=match.get(p.mint,p.id,now,now);
      if (live && p.liquidity>0 && p.buys+p.sells>0) observe(live.seq,p.price,now,'GeckoTerminal');
      if (paused || active.get(p.mint,now) || !(p.liquidity>0)) continue;
      const reason=skipReason(p,focus,decision,!!held);
      const info={origin:held?'BUSY':p.id===focus?.id?decision.type:p.signal?'REVIEW':'SCREEN',
        score:p.score,pulse:p.signal?.score,top1:p.signal?.top1,top3:p.signal?.top3,
        volume:p.signal?.volume,leader:p.signal?.leader};
      add.run(p.mint,p.id,p.name,'SKIP',now,now+day,p.price,groupReason(reason),reason,
        JSON.stringify(info),now+60000,p.signal?1:0,0);
      seen.add(p.mint);
    }
  }

  const due=db.prepare(`SELECT seq,id,mint,priority,started FROM watch_cases
    WHERE due>0 AND due<=? AND until>? AND priority=? ORDER BY due,seq LIMIT ?`);
  const fresh=db.prepare(`SELECT seq,id,mint,priority,started FROM watch_cases
    WHERE due>0 AND due<=? AND started>? AND until>? AND priority=0 ORDER BY due,seq LIMIT 6`);
  const later=db.prepare('UPDATE watch_cases SET due=? WHERE seq=?');
  const clear=db.prepare('UPDATE watch_cases SET due=0 WHERE until<=? AND due>0');
  let busy=false,retryAt=0,warning='',lastPoll=0;
  async function poll(request,now=Date.now()) {
    if (!request || busy || now<retryAt) return;
    clear.run(now);
    // Reserve room for new skips even with a day's worth of older mints queued.
    const urgent=due.all(now,now,1,25);
    const recent=fresh.all(now,now-300000,now);
    const other=due.all(now,now,0,25);
    const ordered=[...urgent.slice(0,10),...recent,...other,...urgent];
    const batch=[...new Map(ordered.map(t=>[t.seq,t])).values()].slice(0,25);
    if (!batch.length) return;
    busy=true;
    try {
      writeBatch(()=>{
        for (const t of batch) later.run(now+(t.priority || now-t.started<300000?65000:120000),t.seq);
      });
      const {time,quotes}=await request(batch);
      if (!Number.isSafeInteger(time) || time>Math.max(Date.now(),now)+5000) throw Error('Invalid pair timestamp');
      writeBatch(()=>{
        for (const t of batch) {
          const q=quotes.find(q=>q.id===t.id && q.mint===t.mint);
          if (q) observe(t.seq,q.price,time,'DEX Screener');
        }
      });
      lastPoll=now;
      warning='';
    } catch (e) {
      warning=e.message;
      retryAt=e.retryAt || now+30000;
    } finally {busy=false}
  }

  const next=db.prepare(`SELECT seq,id,mint,started,until,filledTo FROM watch_cases
    WHERE backfill>0 AND backfill<=? ORDER BY backfill,started DESC LIMIT 1`);
  const finish=db.prepare('UPDATE watch_cases SET backfill=?,filledTo=? WHERE seq=?');
  const bounds=db.prepare('SELECT until FROM watch_cases WHERE seq=?');
  async function backfill(t,request,now) {
    try {
      const stop=Math.min(t.until,now);
      const bars=await request(t.id,stop);
      // A concurrent re-entry can shorten the window during a network call.
      const until=Math.min(stop,bounds.get(t.seq).until);
      writeBatch(()=>{
        for (const bar of bars) {
          if (!Number.isSafeInteger(bar.at) || bar.at<=t.started || bar.at<t.filledTo || bar.at+300000>until ||
              !positive(bar.volume) || !positive(bar.high)) continue;
          observe(t.seq,bar.high,bar.at,'Gecko 5m high');
        }
        finish.run(until===stop && t.until>now?t.until:0,Math.floor(until/300000)*300000,t.seq);
      });
    } catch (e) {
      console.warn('Historical candles unavailable:',e.message);
      finish.run(now+180000,t.filledTo,t.seq);
    }
  }

  function report({kind='',cause='',threshold=0,page=0,search='',sort='peak'}={},now=Date.now()) {
    const args=[];
    const filters=['1'];
    if (['SKIP','SOLD'].includes(kind)) {filters.push('kind=?');args.push(kind)}
    if (search) {
      filters.push('(instr(lower(name),lower(?))>0 OR instr(mint,?)>0)');
      args.push(search.slice(0,64),search.slice(0,64));
    }
    const where=()=>filters.join(' AND ');
    const causes=db.prepare(`SELECT cause,count(DISTINCT mint) AS total,
      count(DISTINCT CASE WHEN samples>0 THEN mint END) AS sampled,
      count(DISTINCT CASE WHEN peak>=2*base THEN mint END) AS doubled,
      count(DISTINCT CASE WHEN peak>=5*base THEN mint END) AS x5,
      count(DISTINCT CASE WHEN peak>=10*base THEN mint END) AS x10
      FROM watch_cases WHERE ${where()} GROUP BY cause ORDER BY doubled DESC,total DESC,cause`).all(...args);
    if (cause) {filters.push('cause=?');args.push(cause)}
    const summary=db.prepare(`SELECT count(DISTINCT mint) AS total,
      count(DISTINCT CASE WHEN samples>0 THEN mint END) AS sampled,
      count(DISTINCT CASE WHEN until>? THEN mint END) AS active,
      count(CASE WHEN backfill>0 AND (backfill<>until OR backfill<=?) THEN 1 END) AS pending,
      count(DISTINCT CASE WHEN peak>=2*base THEN mint END) AS x2,
      count(DISTINCT CASE WHEN peak>=5*base THEN mint END) AS x5,
      count(DISTINCT CASE WHEN peak>=10*base THEN mint END) AS x10
      FROM watch_cases WHERE ${where()}`).get(now,now,...args);
    if ([2,5,10].includes(threshold)) {filters.push('peak>=?*base');args.push(threshold)}
    const count=db.prepare('SELECT count(*) AS n FROM watch_cases WHERE '+where()).get(...args).n;
    const size=6;
    const pages=Math.max(1,Math.ceil(count/size));
    const index=Math.min(pages-1,Number.isSafeInteger(page) && page>0?page:0);
    const rows=db.prepare(`SELECT id,mint,name,kind,started,until,base,cause,reason,info,
      peak,peakAt,source,firstSeen,lastSeen,samples,backfill FROM watch_cases WHERE ${where()}
      ORDER BY ${sort==='recent'?'':'peak/base DESC,'} started DESC,seq DESC LIMIT ? OFFSET ?`).all(...args,size,index*size)
      .map(row=>({...row,info:JSON.parse(row.info)}));
    return {asOf:now,summary,causes,count,rows,page:index,pages,warning,lastPoll};
  }
  return {scan,poll,report,next:now=>next.get(now),backfill};
}
