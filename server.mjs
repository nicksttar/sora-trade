import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, mkdirSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {discover, detail, historyBars} from './market.mjs';
import {createTracker,fetchPairs} from './tracker.mjs';
import {inspectMints,inspectHolders,inspectWallets} from './solana.mjs';
import {inspectLiquidity,lpLimits} from './liquidity.mjs';
import {assess,limits} from './risk.mjs';
import {policy,rank,equity,quoteError} from './paper.mjs';
import {restoreBook,holdings,snapshot,checkInventory,planScan,settleScan,evaluateReport} from './portfolio.mjs';
import {exitPlan} from './exits.mjs';
import {createTrials} from './trials.mjs';
import {pulseRules} from './pulse.mjs';
import {createFuturesDesk} from './futures.mjs';
import {fetchBinanceFutures} from './binance-futures.mjs';
import {createGridDesk} from './grid.mjs';

const interval = 68000;
// Set true only when restoring the retired Solana paper mode.
export const SOL_SCAN_ENABLED = false;
const url = file => new URL('./'+file,import.meta.url);

export function createDesk(filename, market={discover,detail,inspectMints,inspectLiquidity,inspectHolders,inspectWallets,historyBars,fetchPairs},clock=Date.now) {
  const db = new DatabaseSync(filename);
  const futuresSource=market.normal||((now)=>fetchBinanceFutures(globalThis.fetch,now));
  const normalDesk=createFuturesDesk(db,futuresSource,clock),gridDesk=createGridDesk(db,futuresSource,clock);
  let futuresScanning=false,futuresRetryAt=0;
  async function futuresScan() {
    if (futuresScanning || clock()<futuresRetryAt) return;
    futuresScanning=true;
    try {
      const snapshot=await futuresSource(clock());
      await Promise.all([normalDesk.scan(snapshot),gridDesk.scan(snapshot)]);
    } catch (error) {
      if (error.retryAt) {
        futuresRetryAt=error.retryAt;
        error.message+=' · rate limited, retry after '+new Date(error.retryAt).toISOString().slice(11,19)+' UTC';
      }
      normalDesk.fail(error);gridDesk.fail(error);
      throw error;
    } finally {futuresScanning=false;}
  }
  db.exec(`
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS account (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS trades (seq INTEGER PRIMARY KEY, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS lab_quotes (
      seq INTEGER PRIMARY KEY, opened INTEGER NOT NULL, time INTEGER NOT NULL, price REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS quotes_by_position ON lab_quotes(opened,seq);
  `);
  let tracker,trials;
  db.exec('BEGIN IMMEDIATE');
  try {
    tracker=createTracker(db);
    trials=createTrials(db);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    db.close();
    throw e;
  }
  const update = db.prepare('INSERT OR REPLACE INTO account(id,body) VALUES(1,?)');
  const insert = db.prepare('INSERT INTO trades(body) VALUES(?)');
  const recent = db.prepare('SELECT body FROM trades ORDER BY seq DESC LIMIT 100');
  const saved = db.prepare('SELECT body FROM account WHERE id=1').get();
  let book = restoreBook(saved?JSON.parse(saved.body):undefined);
  let view = {asOf:0,pools:[],bars:[],focus:null,type:'WAIT',reason:'Loading Solana',warnings:[]};
  let scanning = false, round = book.positions.length && !book.watchlist?.length ? 1 : 0;

  function commit(candidate, rows=[],watch=null) {
    db.exec('BEGIN IMMEDIATE');
    try {
      update.run(JSON.stringify(candidate));
      for (const {decision:{event},observation} of rows) {
        if (event?.type==='SHADOW_ENTRY') trials.shadow(event);
        else if (event) insert.run(JSON.stringify(event));
        if (observation) trials.observe(observation,event);
      }
      if (watch) tracker.scan(watch);
      db.exec('COMMIT');
      book = candidate;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  function state() {
    const position=book.positions.find(p=>p.id===view.focus) || book.positions[0] || null;
    return {...view,paused:book.paused,book:{...book,position},holdings:snapshot(book),policy,limits,pulseRules,exit:exitPlan(position),equity:equity(book),interval,scanning,
      lpLimits,trades:recent.all().map(row=>JSON.parse(row.body))};
  }

  function lab() {
    return trials.report(holdings(book));
  }

  async function scan() {
    if (scanning) return;
    scanning=true;
    try {
      const feed = await market.discover(book.watchlist || [],book.positions[0],round++,undefined,book);
      const [mints,liquidity]=await Promise.allSettled([
        Promise.resolve().then(()=>market.inspectMints?.(feed.pools)),
        Promise.resolve().then(()=>market.inspectLiquidity?.(feed.pools))
      ]);
      const screened=feed.pools.map(p=>({...p,
        lp:liquidity.value?.get(p.id) || {id:p.id,mint:p.mint,status:'UNKNOWN',reason:'LP RPC unavailable'},
        contract:mints.value?.get(p.mint) ||
        {mint:p.mint,status:'UNKNOWN',reason:'Mint RPC unavailable'}}));
      const pools = rank(screened,book,clock());
      // Build the plan from a snapshot. Re-read the pause flag after all network calls.
      const candidate=structuredClone(book);
      checkInventory(candidate,pools,feed.checked || [],clock());
      const plan=planScan(candidate,pools,feed);
      const {targets}=plan;
      const shadow=!book.paused && trials.next(clock());
      const same=p=>p.id===shadow.id && p.mint===shadow.mint;
      const reuse=shadow && targets.some(same);
      const spare=targets.length<plan.budget;
      const extra=shadow && !reuse && spare;
      const historical=market.historyBars && feed.requestChart && spare && !extra && tracker.next(clock());
      const reports=await Promise.all(targets.map(async pool=>{
        try {
          const details=await market.detail(pool,!spare || historical || extra?false:feed.requestChart);
          return {pool,details};
        } catch (e) {
          return {pool,details:{swaps:[],bars:[],warnings:[e.message]}};
        }
      }));
      const now=clock();
      for (const r of reports) {
        r.risk=assess(r.pool,r.details.swaps || [],now);
        evaluateReport(r,now);
      }
      if (candidate.paused!==book.paused) return;
      const {rows,main,entry}=settleScan(candidate,plan,reports,now);
      const owned=holdings(candidate);
      candidate.watchlist=pools.filter(p=>!owned.some(held=>held.mint===p.mint)).slice(0,18).map(p=>p.id);
      const chosen=main?.report;
      const focus=chosen?.pool,risk=chosen?.risk || null;
      const {swap,bars=[],sampled=false,warnings:detailWarnings=[]}=chosen?.details || {};
      const decision=main?.decision || {type:book.paused?'PAUSED':'WAIT',
        reason:book.paused?'Paper orders paused':candidate.positions.length?'Position feed missing':
          candidate.parked.length?'Watching inactive pools':'Awaiting pools'};
      if (risk) {
        risk.pending=true;
        risk.holders={status:'UNKNOWN',reason:'Loading accounts'};
      }
      const warnings = [...feed.warnings,...detailWarnings];
      if (risk?.status==='UNKNOWN') warnings.push(risk.reason);
      if (!bars.length) warnings.push('OHLCV unavailable');
      const issue = focus ? quoteError(focus,swap,now) : 'Open pool unavailable';
      if (issue) warnings.push(issue);
      const entryDecision=rows.find(r=>r.report===entry)?.decision;
      commit(candidate,rows,{pools,focus:entry?.pool,decision:entryDecision || decision,owned,
        held:!plan.free,events:rows.map(r=>r.decision.event).filter(Boolean),paused:book.paused,now});
      const previous = view.focus===focus?.id ? view.bars : [];
      const cached = !bars.length && previous.length>0;
      const history=sampled && bars.length ? previous.filter(b=>b.minute<bars[0].minute) : [];
      const markets=rows.filter(r=>r!==main && candidate.positions.some(p=>p.id===r.report.pool.id)).map(row=>{
        const {report:{pool,details,risk},decision}=row;
        const issue=quoteError(pool,details.swap,now);
        return {focus:pool.id,bars:details.bars||[],sampled:details.sampled,cached:false,
          risk:{...risk,holders:{status:'UNKNOWN',reason:'Only queried for primary pool'}},
          type:decision.type,reason:decision.reason,swap:issue?null:details.swap,
          warnings:[...(details.warnings||[]),issue].filter(Boolean)};
      });
      view = {asOf:now,pools,bars:cached?previous:[...history,...bars].slice(-47), cached, sampled,
        focus:focus?.id || null, markets, risk, type:decision.type,reason:decision.reason,
        swap:issue?null:swap, warnings};
      console.log(new Date(now).toISOString(),pools.length,'pools',focus?.name || '—',decision.type,decision.reason,
        warnings.join(', '));
      // These reads are informational. Publish and commit the paper decision first.
      const historyJob=historical && tracker.backfill(historical,market.historyBars,now);
      const trialJob=(reuse || extra) && trials.follow(shadow,pools.find(same),
        reports.find(r=>same(r.pool))?.details,market,clock,()=>book.paused)
        .catch(e=>console.warn('Lab update:',e.message));
      if (risk) {
        const [holders,wallets]=await Promise.allSettled([
          Promise.resolve().then(()=>market.inspectHolders?.(focus.contract)),
          Promise.resolve().then(()=>market.inspectWallets?.(risk.flow.top))
        ]);
        risk.holders=holders.value || {status:'UNKNOWN',reason:'Account RPC unavailable'};
        risk.wallets=wallets.value || {status:'UNKNOWN',reason:'Balance RPC unavailable'};
        risk.pending=false;
      }
      if (historyJob) await historyJob;
      if (trialJob) await trialJob;
    } catch (e) {
      view={...view,type:'WAIT',reason:'Feed unavailable',error:'Scan failed · retrying',warnings:[e.message]};
      console.warn('Scan failed:', e.cause?.code || e.message);
    } finally { scanning=false }
  }
  return {state,scan,lab,normalState:normalDesk.state,normalScan:normalDesk.scan,normalHistory:normalDesk.history,
    gridState:gridDesk.state,gridScan:gridDesk.scan,gridHistory:gridDesk.history,gridPause:gridDesk.pause,futuresScan,
    normalPause:normalDesk.pause,missed:args=>tracker.report(args,clock()),follow:()=>tracker.poll(market.fetchPairs,clock()),close:()=>db.close(),
    history:()=>db.prepare('SELECT body FROM trades ORDER BY seq DESC').all().map(row=>JSON.parse(row.body)),
    pause(value) {
      commit({...book,paused:value});
      view={...view,type:value?'PAUSED':'WAIT',reason:value?'Paper orders paused':'Next scan pending'};
    }
  };
}

const allowed = new Set(['index.html','landing.html','landing.css','landing.js','roadmap.html','roadmap.css','roadmap.js','reference.css','styles.css','live.css','live.js','lab.js',
  'wheel.js','common.js','chart.js','app.js','replay.js','missed.js']);
const mime = {js:'text/javascript',css:'text/css',html:'text/html'};

export function httpDesk(desk, port, {normalOnly=false,solScanEnabled=SOL_SCAN_ENABLED}={}) {
  return createServer((req,res)=>{
    const send=(code,body,type='application/json')=>{
      res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'"});
      res.end(typeof body==='string'?body:JSON.stringify(body));
    };
    try {
      const host = req.headers.host;
      if (host!=='127.0.0.1:'+port && host!=='localhost:'+port) return send(403,{error:'Local only'});
      if (normalOnly && req.method==='GET' && req.url==='/') {
        res.writeHead(302,{'Location':'/?mode=normal','Cache-Control':'no-store'});
        return res.end();
      }
      const path=req.url.split('?')[0];
      const disabledSolRoute=(req.method==='POST' && ['/api/pause','/api/resume'].includes(path)) ||
        (req.method==='GET' && ['/api/state','/api/lab','/api/history'].includes(path)) ||
        (req.method==='GET' && path==='/api/missed');
      if (!solScanEnabled && disabledSolRoute) return send(410,{error:'This paper mode is disabled'});
      if (req.method==='POST' && ['/api/pause','/api/resume','/api/normal/pause','/api/normal/resume',
          '/api/grid/pause','/api/grid/resume'].includes(req.url)) {
        if (req.headers.origin!=='http://'+host || req.headers['x-nova']!=='paper') return send(403,{error:'Origin'});
        const grid=req.url.startsWith('/api/grid/'),normal=req.url.startsWith('/api/normal/');
        if (grid) desk.gridPause(req.url==='/api/grid/pause');
        else if (normal) desk.normalPause(req.url==='/api/normal/pause');
        else desk.pause(req.url==='/api/pause');
        return send(200,grid?desk.gridState():normal?{...desk.normalState(),grid:desk.gridState()}:desk.state());
      }
      if (req.method!=='GET') return send(405,{error:'Method'});
      if (req.url==='/api/state') return send(200,desk.state());
      if (req.url==='/api/normal') return send(200,{...desk.normalState(),grid:desk.gridState()});
      if (req.url==='/api/normal/history') {
        res.setHeader('Content-Disposition','attachment; filename="nova-normal-futures-paper.json"');
        return send(200,desk.normalHistory());
      }
      if (req.url==='/api/grid') return send(200,desk.gridState());
      if (req.url==='/api/grid/history') {
        res.setHeader('Content-Disposition','attachment; filename="nova-futures-grid-paper.json"');
        return send(200,desk.gridHistory());
      }
      if (req.url==='/api/lab') return send(200,desk.lab());
      if (req.url==='/api/missed' || req.url.startsWith('/api/missed?')) {
        const q=new URL(req.url,'http://'+host).searchParams;
        return send(200,desk.missed({kind:q.get('kind'),cause:q.get('cause'),
          threshold:Number(q.get('threshold')),page:Number(q.get('page')),search:q.get('search'),sort:q.get('sort')}));
      }
      if (req.url==='/api/history') {
        res.setHeader('Content-Disposition','attachment; filename="nova-paper.json"');
        return send(200,desk.history());
      }
      const key = path==='/' || path==='/demo' ? 'index.html' : path==='/landing' || path==='/landing/' ? 'landing.html' : path.slice(1);
      if (!allowed.has(key)) return send(404,{error:'Not found'});
      let content = readFileSync(url(key),'utf8');
      if (key==='index.html' || key==='landing.html') {
        content=content.replace('data-sol-scan-enabled="false"','data-sol-scan-enabled="'+String(solScanEnabled)+'"');
      }
      if (key==='index.html') {
        if (req.url==='/demo') {
          content=content.replace('<title>SORA · Normal Futures Paper Desk</title>', '<title>SORA · Normal Futures Demo</title>');
        } else {
          content = content.replace('<script defer src="replay.js"></script>', '')
            .replace('<script defer src="app.js"></script>', '<script defer src="missed.js"></script><script defer src="lab.js"></script><script defer src="live.js"></script>');
        }
      }
      return send(200,content,mime[key.split('.').pop()]);
    } catch (error) {
      console.error(error.message);
      return send(500,{error:'Local server error'});
    }
  });
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const portArg=process.argv.find(arg=>/^--port=\d+$/.test(arg));
  const port=portArg?Number(portArg.slice(7)):4173;
  if (port<1024 || port>65535) throw new Error('Port must be 1024–65535');
  const normalOnly=!SOL_SCAN_ENABLED || process.argv.includes('--normal-only');
  mkdirSync(url('data/'),{recursive:true});
  const desk = createDesk(fileURLToPath(url('data/nova.sqlite')));
  const server = httpDesk(desk,port,{normalOnly,solScanEnabled:SOL_SCAN_ENABLED});
  server.on('error',e=>{
    console.error(e.code==='EADDRINUSE'?'Port 4173 is already in use.':e.message);
    desk.close();
    process.exitCode = 1;
  });
  server.listen(port,'127.0.0.1',()=>{
    console.log('Nova Bot | NORMAL FUTURES PAPER'+
      ' | http://127.0.0.1:'+port+' | Ctrl+C to stop');
    if (SOL_SCAN_ENABLED && !normalOnly) {
      desk.scan();
      setInterval(desk.scan,interval);
      const follow=()=>desk.follow().catch(e=>console.warn('Price tracking:',e.message));
      follow();
      setInterval(follow,4000);
    }
    const scanFutures=()=>desk.futuresScan().catch(error=>console.warn('Futures scan:',error.message));
    scanFutures();
    setInterval(scanFutures,15000);
  });
}
