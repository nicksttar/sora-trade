'use strict';
const $ = id=>document.getElementById(id);
const root = document.documentElement;
const solScanEnabled=root.dataset.solScanEnabled==='true';
const narrow = matchMedia('(max-aspect-ratio: 1/1)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let state, wheel, chart, step, pointer, normalState;
let normalPulseMinScore=0, normalPulseSelected=null;
let original = false, down = false, pending = false, lastPaint = 0, lastScan = 0;
let marketMode = solScanEnabled&&new URLSearchParams(location.search).get('mode')==='solana'?'solana':'normal';
let normalPending=false;
const colors = ['#19bf50','#357bf5','#f3a824','#9c50ec','#f0403c','#18aadd','#14bd9d','#ee478d'];
const pct = n=>(n>0?'+':'')+n.toFixed(2)+'%';
const stamp = t=>new Date(t).toISOString().slice(11,19);
const short = n=>new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1}).format(n);
function node(tag, value, cls) {
  const el=document.createElement(tag);
  if (value!=null) el.textContent=value;
  if (cls) el.className=cls;
  return el;
}
function badge(pool, suffix=false) {
  const pair=node('span',null,'pair');
  const coin=node('span',null,'coin');
  coin.style.setProperty('--coin',pool.color || colors[pool.id.charCodeAt(0)%8]);
  coin.append(node('span',pool.name.slice(0,2)));
  pair.title = pool.mint;
  pair.append(coin, suffix?pool.name+'/SOL':'$'+pool.name);
  return pair;
}
root.classList.add('paper');
if (solScanEnabled && !document.querySelector('#marketSwitch [data-market="solana"]')) {
  const solModeButton=document.createElement('button');solModeButton.type='button';
  solModeButton.dataset.market='solana';solModeButton.setAttribute('aria-pressed','false');
  const dot=document.createElement('i');solModeButton.append(dot,document.createTextNode('SOL SCAN'));
  document.querySelector('#marketSwitch').append(solModeButton);
}
document.querySelector('.session').innerHTML = '<i></i><strong id="health">CONNECTING</strong> · Binance USDⓈ-M · <span id="clock">—</span> · paper only · <a href="/landing">Landing</a>';
document.querySelector('.account .label').textContent='Normal futures equity · USD';
$('wheelTitle').textContent='Wheel · 10 checks';
  $('wheel').setAttribute('aria-label','Sixteen Binance USDⓈ-M perpetual pairs. Percentages show five-minute price changes.');
document.querySelector('.market').setAttribute('aria-label','Binance USDⓈ-M futures chart');
document.querySelector('.chartHead > span').textContent='1m · USD';
document.querySelector('.logHead h2').textContent='$ tail -f paper.log';
$('signals').previousElementSibling.textContent='5m volume';
$('consensus').previousElementSibling.textContent='Pool score';
$('pairs').previousElementSibling.textContent='SOL pools';
$('passed').previousElementSibling.textContent='Shortlist';
$('blocked').previousElementSibling.textContent='Filtered';
$('size').previousSibling.textContent='stop ';
$('agent').previousElementSibling.textContent='Checking';
$('toggle').title='Pause or resume new entries. Open positions keep following stops and exits.';
$('toggle').lastElementChild.textContent='connecting';
$('toggle').disabled=true;
const tools=node('nav',null,'tools');
const dialog = node('dialog');
dialog.id='analysis';
document.body.append(dialog);
document.querySelector('.brand').after(tools);
for (const label of ['Pools','Pulse','Grid','Risk','Lab','History']) {
  const button = node('button',label==='Grid'?'Futures Grid':label);
  if (label==='Pulse') button.id='pulseButton';
  if (label==='Risk') button.id='riskButton';
  button.onclick=()=>openDetails(label);
  tools.append(button);
}
const helpButton=node('button','?');
helpButton.id='helpButton';helpButton.type='button';helpButton.title='Help and project guide';
helpButton.setAttribute('aria-label','Open the SORA project guide');
helpButton.onclick=()=>openHelp();tools.append(helpButton);
dialog.onclick=e=>{if(e.target===dialog)dialog.close()};
const reasonButton=node('button');
reasonButton.id='reason';
reasonButton.type='button';
$('reason').replaceWith(reasonButton);
reasonButton.onclick=()=>openDetails(reasonButton.dataset.panel || 'Pools');

const share = x=>(100*x).toFixed(1)+'%';
const tone = s=>s==='OK'?'green':s==='BLOCK'?'red':'orange';
const usdValue = n=>'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const staleSnapshot=()=>!state || !!state.error || Date.now()-state.asOf>state.interval+22000;
function addressLink(address,txLabel) {
  const link=node('a',(txLabel || address.slice(0,5)+'…'+address.slice(-5))+' ↗');
  link.href='https://solscan.io/'+(txLabel?'tx/':'account/')+address;
  link.title=address;
  link.target='_blank';
  link.rel='noopener noreferrer';
  return link;
}
function contractLines(parent,c) {
  parent.append(node('b','Mint · '+c.status+' · '+(c.issues?.join(' · ') || c.reason),tone(c.status)));
  if (!c.program) return;
  parent.append(node('p',c.program+' · Slot '+c.slot+' · Mint authority '+(c.mintAuthority || 'revoked')+
    ' · Freeze authority '+(c.freezeAuthority || 'revoked')),
    node('p','Extensions · '+(c.extensions.join(', ') || 'none')));
}

function lpLines(parent,lp,explain=false) {
  if (!lp) return;
  const status=lp.status==='NA'?'Not covered':lp.status;
  const title=node('p','LP guard · '+status+' · '+lp.reason,
    lp.status==='NA'?'col-label':tone(lp.status));
  parent.append(title);
  if (lp.supply) {
    const data=node('p','Unburned '+share(lp.share)+' · '+lp.sol.toLocaleString('en-US',{maximumSignificantDigits:5})+' SOL · Slot '+lp.slot+' · ');
    data.append(addressLink(lp.lpMint));
    parent.append(data);
    if (lp.alert) parent.append(node('b',lp.alert+' · '+stamp(lp.detected)+' UTC','orange'));
    if (lp.drop!=null) parent.append(node('p','LP supply down '+share(lp.drop)+' from peak since monitoring began.'));
  }
  if (explain) parent.append(node('p','PumpSwap only. Skip entries at ≥'+state.lpLimits.unburnedPct+'% unburned LP. External locks count as unburned. Exit after a ≥'+state.lpLimits.withdrawPct+'% LP supply drop or exposure alert on a later verified swap. No fill below '+state.lpLimits.minSol+' SOL.'));
}

function patternExamples(panel,f) {
  panel.append(node('b',f.cycles+' rapid round trips · '+f.repeatGroups+' repeated size groups'),
    node('p','Matched turnover can include legitimate trading. A match does not establish intent.'));
  if (!f.flaggedWallets) {
    panel.append(node('p',f.pattern==='UNKNOWN'?'Insufficient sample to evaluate volume.':'No matching patterns in this sample.'));
    return;
  }
  panel.append(node('p','Examples for '+f.evidence.length+' of '+f.flaggedWallets+' flagged senders · Tap a time to inspect the transaction.'));
  for (const w of f.evidence) {
    const row=node('div',null,'trade-row');
    row.append(addressLink(w.address),node('b',' · '+usdValue(w.flagged)+' flagged','orange'));
    for (const group of w.examples) {
      row.append(node('p',group.type==='round'?'Opposite swaps · Example pair':'Same-size swaps · Example group'));
      for (const s of group.trades) {
        const line=node('div',null,'evidence');
        line.append(addressLink(s.hash,stamp(s.at)),node('span',s.side,s.side==='buy'?'green':'red'),
          node('span',s.quantity.toLocaleString('en-US',{maximumSignificantDigits:6})+' tokens'),node('span',usdValue(s.volume)));
        row.append(line);
      }
    }
    panel.append(row);
  }
}

function riskView(panel) {
  const r=state.risk;
  const pool=state.pools.find(p=>p.id===r?.id && p.mint===r?.mint);
  if (!pool) {
    panel.append(node('p','Waiting for a pool and a current scan.','awaiting-risk'));
    return;
  }
  const {flow:f,holders:h}=r;
  const k=state.limits, c=pool.contract;
  const banner=node('div',null,'risk-banner');
  banner.append(badge(pool,true), node('strong',r.status+' · '+r.reason,tone(r.status)));
  panel.append(banner,node('p','Snapshot '+stamp(r.at)+' UTC · Desk '+state.type+' · '+verdictDetail()+' · Pool score '+pool.score+'/10'));
  const update=node('button',null,'new-report');
  update.id='riskRefresh';
  update.dataset.time=r.at;
  update.onclick=()=>openDetails('Risk');
  panel.append(update);

  const tiles=node('div',null,'risk-tiles');
  const mint=node('div'),wallets=node('div'),patterns=node('div');
  const pages=[mint,wallets,patterns];
  const select=page=>{
    for (const [i,el] of pages.entries()) {
      el.hidden=el!==page;
      tiles.children[i].setAttribute('aria-pressed',String(!el.hidden));
    }
  };
  const tile=(page,title,value,status,note)=>{
    const item=node('button');
    item.append(node('span',title),node('strong',value,tone(status)),node('small',note));
    item.onclick=()=>select(page);
    tiles.append(item);
  };
  tile(mint,'Token contract',c.status,c.status,c.program || c.reason);
  tile(wallets,'Wallets · '+f.concentration,f.count?f.unique:'—',f.concentration,
    f.count?f.buyers+' buyers / '+f.sellers+' sellers':'No attributed swaps');
  tile(patterns,'Flagged · '+f.pattern,f.count?share(f.flaggedShare):'—',f.pattern,
    f.count?usdValue(f.flagged)+' of '+usdValue(f.volume):'No sample');
  panel.append(tiles);
  if (f.status!=='OK' && r.reason!==f.reason) panel.append(node('strong',f.reason,tone(f.status)));
  const sampleText=node('p','GeckoTerminal · Last 5 min · '+f.count+' / '+f.available+' swaps ≥ $1 · '+
    share(f.coverage)+' coverage · '+f.duplicates+' duplicates removed');
  wallets.append(sampleText);
  patterns.append(sampleText.cloneNode(true));
  patternExamples(patterns,f);
  if (f.count) {
    if (f.top1>=k.single && f.concentration==='BLOCK') {
      wallets.append(node('p','One sender traded '+usdValue(f.top[0].volume)+' of '+usdValue(f.volume)+
        ' ('+share(f.top1)+'). The '+share(k.single)+' limit combines buys and sells. It does not measure ownership.'));
    }
    const title=node('div',null,'risk-banner');
    title.append(node('b','Top wallets by trading volume'),node('span','Top 1 '+share(f.top1)+' · Top 3 '+share(f.top3),tone(f.concentration)));
    const meter=node('div',null,'mix');
    for (const [i,w] of f.top.entries()) {
      const part=node('span');
      part.style.width=share(w.share);
      part.style.background=colors[(i+1)%colors.length];
      part.title=w.address+' · '+share(w.share);
      meter.append(part);
    }
    const grid=node('div',null,'wallets');
    for (const col of ['Sender','SOL','Buy / sell','Volume','Share','Net buys','Flagged']) grid.append(node('span',col,'col-label'));
    for (const [i,w] of f.top.entries()) {
      const link=addressLink(w.address);
      link.style.setProperty('--swatch',colors[(i+1)%colors.length]);
      const net=w.net;
      const balance=r.wallets?.balances?.[w.address];
      const sol=node('span',balance==null?'—':balance>0 && balance<.001?'<0.001':balance.toLocaleString('en-US',{maximumFractionDigits:3}));
      if (balance!=null) sol.title=balance+' SOL · slot '+r.wallets.slot;
      grid.append(link,sol,node('span',w.buys+' / '+w.sells),
        node('span',usdValue(w.volume)),node('span',share(w.share)),
        node('span',(net<0?'−':'+')+usdValue(Math.abs(net)),net<0?'red':'green'),
        node('span',w.flagged?usdValue(w.flagged):'—',w.flagged?'orange':'col-label'));
    }
    wallets.append(title,meter,grid);
  }
  const balanceNote=r.pending?'Loading SOL balances':r.wallets?.status==='OK'?'SOL at slot '+r.wallets.slot:'SOL unavailable';
  wallets.append(node('p',balanceNote+' · A sender can represent multiple users.'));
  const rules=node('details',null,'risk-rules');
  rules.append(node('summary','How the filters work'),
    node('p','Need ≥ '+k.minSample+' distinct transactions with sender and quantity, covering ≥ '+
      share(k.coverage)+' of both count and volume in the sample. Only the largest swap per transaction counts.'),
    node('p','Block when one sender accounts for ≥ '+share(k.single)+' of volume, the top three for ≥ '+
      share(k.topThree)+', or flagged swaps for ≥ '+share(k.flagged)+'.'),
    node('p','Flag ≥ '+k.cycles+' opposite pairs per address within '+k.roundMs/1000+'s per pair and '+
      share(k.tolerance)+' of token quantity, or ≥ '+k.repeats+' same-side swaps of the same size (3 significant digits). Count each swap once.'),
    node('p','A mint check reads program, supply, authorities and recognized extensions. It cannot guarantee that you can sell.'));
  lpLines(mint,pool.lp,true);
  contractLines(mint,c);
  const address=node('p','Mint address · ');
  address.append(addressLink(pool.mint));
  mint.append(address);
  if (h.status==='OK') {
    mint.append(node('b','Supply by token account · Top 1 '+share(h.top1)+' · Top 10 '+share(h.top10)),
      node('p','Slot '+h.slot+' · May include pool vaults or shared owners. Informational only.'));
    const accounts=node('details',null,'risk-rules');
    accounts.append(node('summary','Largest token accounts'));
    for (const a of h.accounts) {
      const row=node('p');
      row.append(addressLink(a.address),' · '+share(a.share));
      accounts.append(row);
    }
    mint.append(accounts);
  } else {
    mint.append(node('span','Supply by token account · UNKNOWN · '+h.reason,'orange'),
      node('p','Optional data. Wallet shares measure trading activity only.'));
  }
  panel.append(...pages,rules);
  select(c.status!=='OK' || ['BLOCK','UNKNOWN'].includes(pool.lp?.status)?mint:f.pattern==='BLOCK'?patterns:wallets);
}

const pulseTone=status=>status==='READY'?'green':status==='BLOCK'?'red':status==='UNKNOWN'?'col-label':'orange';
const pulseScore=p=>p?.score==null?'—':p.score+'/3';
const netFlow=value=>(value<0?'−':'+')+usdValue(Math.abs(value));
function entrySignal(p) {
  return 'Pulse '+p.score+'/3 · '+p.seconds+'s · Volume '+p.acceleration.toFixed(2)+'× · '+
    p.fresh+' new buyers · Large net '+netFlow(p.leaderNet);
}

function showFlatPulse(p) {
  const box=node('button',null,'flat-pulse');
  box.setAttribute('aria-label','Open entry pulse');
  box.onclick=()=>openDetails('Pulse');
  const metric=(title,val,pass)=>{
    const row=node('span');
    row.append(node('span',title),node('b',val,pass?'green':''));
    box.append(row);
  };
  if (p?.votes) {
    metric('Volume',p.acceleration.toFixed(2)+'×',p.votes.volume);
    metric('New buyers',p.fresh+' / '+p.current.buyers,p.votes.buyers);
    metric('Large net',(p.large.net<0?'−':'+')+'$'+short(Math.abs(p.large.net)),p.votes.leaders);
  } else {
    box.append(node('b',p?.reason || 'Waiting for sample','col-label'));
  }
  $('empty').replaceChildren(box);
}

function pulseView(panel) {
  const p=state.risk?.pulse,k=state.pulseRules;
  const pool=state.pools.find(x=>x.id===state.focus);
  if (!p || !pool) {
    panel.append(node('p','Waiting for a pool and a current scan.','awaiting-pulse'));
    return;
  }
  const header=node('div',null,'risk-banner');
  const reason=p.status==='BLOCK'?' · Large sellers':p.status==='WATCH'?
    (p.current.buyShare<k.buyShare?' · Weak buy volume':' · Too few signals'):'';
  header.append(badge(pool,true),node('b',p.status+' · '+pulseScore(p)+reason,pulseTone(p.status)));
  const update=node('button',null,'new-report');
  update.id='pulseRefresh';
  update.dataset.time=state.asOf;
  update.onclick=()=>openDetails('Pulse');
  panel.append(header,update,node('p','Snapshot '+stamp(state.asOf)+' UTC · Risk '+state.risk.status+
    ' · Desk '+state.type+' · '+state.reason));
  if (state.book.position?.id===state.focus && state.book.position) {
    const plan=state.exit;
    panel.append(node('p',plan.strategy!=='dynamic'?'This position keeps its original exit plan.':
      ['DERISK','TAIL'].includes(plan.stage)?'Stake and modeled costs recovered. The stop manages the remaining tail.':
      'Dynamic · '+flowText(plan.flow)+' · Holding until stop, LP guard or DERISK at 1.8×'));
  }
  const explain=node('details',null,'risk-rules');
  explain.append(node('summary','How Pulse works'),
    node('p','Compare two consecutive windows ending at the latest attributed swap. Use the longest covered pair ('+
      k.windows.join(', ')+' seconds). Each needs '+k.perWindow+' clean swaps and '+share(k.minCoverage)+
      ' clean coverage by count and USD volume. Earlier volume must be ≥ $'+k.minBaseline+'.'),
    node('p','Count each signature once. Exclude trades flagged by Risk. New buyers are distinct current buyers with no earlier buy in the available five-minute sample. They may have traded before that sample.'),
    node('p','Use up to three senders with turnover ≥ '+k.leaderSize+'× the current median per sender. They must represent ≥ '+
      share(k.leaderShare)+' of volume for their vote or veto to count. Net buying ≥ '+share(k.leaderNet)+
      ' of their turnover with at least two net buyers earns one vote. Net selling ≥ '+share(-k.distribution)+' blocks entry.'),
    node('p','Ready requires '+k.required+' of 3 votes and ≥ '+share(k.buyShare)+' buy volume. On a 15s window, the volume vote also passes when buy volume is ≥ '+
      share(state.policy.strategy.pulse.adaptiveBuyShare)+', new buyers are ≥ '+share(state.policy.strategy.pulse.adaptiveNewBuyerShare)+
      ' and combined large net is positive. Contract, pool, risk, cooldown and quote checks still apply. The score is not a return forecast.'));
  if (p.seconds) {
    panel.append(node('p','Two '+p.seconds+'s windows ending '+stamp(p.end)+' UTC · '+p.previous.count+' → '+
      p.current.count+' clean swaps · '+(p.previous.excluded+p.current.excluded)+' flagged swaps excluded'));
  }
  if (!p.votes) {
    panel.append(node('b',p.reason,'orange'),node('p','Entry on hold until both windows have enough usable data.'));
    if (p.seconds) panel.append(node('p','Clean coverage '+share(p.previous.coverage)+' → '+share(p.current.coverage)+
      ' · Volume '+usdValue(p.previous.volume)+' → '+usdValue(p.current.volume)));
    panel.append(explain);
    return;
  }
  const {current:c,previous:b,large:g,votes:v}=p;
  const tiles=node('div',null,'pulse-tiles');
  function tile(title,val,pass,caption,blocked=false) {
    const item=node('div');
    item.append(node('span',title),node('strong',val,blocked?'red':pass?'green':'orange'),node('small',caption));
    tiles.append(item);
  }
  tile('Volume',p.acceleration.toFixed(2)+'×',v.volume,
    p.adaptiveShort?'15s adaptive · buy volume ≥ '+share(state.policy.strategy.pulse.adaptiveBuyShare)+
      ' · new buyers ≥ '+share(state.policy.strategy.pulse.adaptiveNewBuyerShare):'Target ≥ '+k.acceleration+'×');
  tile('New buyers',p.fresh+' / '+c.buyers,v.buyers,'≥ '+k.freshCount+' new · ≥ '+share(k.freshShare));
  tile('Large net',netFlow(g.net),v.leaders,g.buyers+' net buyers · '+share(g.share)+' of volume',p.status==='BLOCK');
  panel.append(tiles);
  const grid=node('div',null,'pulse-grid');
  function row(a,b,c,d,cls) {
    grid.append(node('span',a),node('span',b),node('span',c),node('span',d,cls));
  }
  row('Metric','Previous','Latest','Threshold');
  row('Turnover',usdValue(b.volume),usdValue(c.volume),k.acceleration+'×',v.volume?'green':'orange');
  row('Buyers',b.buyers,c.buyers,k.buyerGrowth+'×',c.buyers>=b.buyers*k.buyerGrowth?'green':'orange');
  row('Buy volume',share(b.buyShare),share(c.buyShare),share(k.buyShare),c.buyShare>=k.buyShare?'green':'orange');
  row('Clean sample',share(b.coverage),share(c.coverage),share(k.minCoverage),'green');
  panel.append(grid,node('b','Large senders · turnover ≥ '+usdValue(g.minimum)));
  if (g.top.length) {
    const table=node('div',null,'pulse-grid');
    for (const w of g.top) table.append(addressLink(w.address),node('span',usdValue(w.volume)),
      node('span',w.net>0?'Net buy':w.net<0?'Net sell':'Flat'),node('b',netFlow(w.net),w.net<0?'red':'green'));
    panel.append(table);
  } else panel.append(node('p','No sender reached the size threshold.'));
  panel.append(node('p','Combined net '+pct(g.netShare*100)+' of large turnover · Need '+k.required+
    ' votes and '+share(k.buyShare)+' buy volume. Large sellers can veto entry.'),explain);
}

function showScanNotice() {
  const button=$('riskRefresh') || $('pulseRefresh');
  if (!button) return;
  const old=down || staleSnapshot();
  button.hidden=!old && Number(button.dataset.time)===state?.asOf;
  button.textContent=old?'Stale snapshot · waiting for new data':'New scan available · open latest →';
  button.disabled=old;
}

let latestDesk,selectedMarket=null;
function activeMarket(next) {
  const alt=next.markets?.find(m=>m.focus===selectedMarket);
  if (!alt || next.paused || next.error) return next;
  const pos=next.holdings.find(p=>p.id===alt.focus);
  return {...next,...alt,book:{...next.book,position:pos},exit:pos.exit};
}

function selectHolding(id) {
  if (latestDesk?.focus!==id && !latestDesk?.markets?.some(m=>m.focus===id)) {
    openDetails('Positions');
    return;
  }
  selectedMarket=id;
  state=activeMarket(latestDesk);
  pointer=null;
  render();
}

function holdingGain(p) {
  return p.exit.initialCost?(p.value+p.exit.returned)/p.exit.initialCost-1:p.value/p.cost-1;
}

function portfolioView(panel) {
  const {book:b,holdings:list,policy:k}=state;
  panel.classList.add('portfolio');
  panel.append(node('b',b.positions.length+' / '+k.slots+' active · '+b.parked.length+' unpriced · '+dollars(b.cash)+' free'),
    node('p','Paper only · Base slot '+k.allocation*100+'% of free cash. EARLY_SNIPE_LITE uses 0.5×; MOMENTUM_CONT uses 1.0×. One position per mint. Times in UTC.'));
  for (const p of list) {
    const row=node('div',null,'trade-row');
    const header=node('div',null,'lab-bar');
    header.append(badge(p,true),node('b',p.parkedAt?'UNPRICED':p.status==='WAIT'?'WAIT':p.stage || 'LEGACY',p.parkedAt?'orange':'lab-blue'));
    row.append(header,node('p','Entry $'+priceText(p.entry)+' · '+labDate(p.opened)+' · '+p.units.toPrecision(6)+' units left'),
      node('p','Last mark $'+priceText(p.mark)+' · '+labDate(p.markAt)+' · Stop $'+priceText(p.exit.stopPrice)));
    if (p.exit.initialCost) row.append(node('p','Stake '+dollars(p.initialCost)+' · Returned '+dollars(p.returned)+' · Realized '+signed(p.realized)));
    lpLines(row,p.guard);
    if (p.parkedAt) {
      row.append(node('b',p.unpriced+' · Excluded from equity','orange'),
        node('p','Monitoring since '+labDate(p.parkedAt)+' · Last check '+labDate(p.lastCheck)+'. No sale booked.'));
    } else {
      const deadline=p.exit.deadline?' · '+(p.exit.stage==='START' && p.strategy==='dynamic'?'Review ':'Timeout ')+stamp(p.exit.deadline):'';
      row.append(node('p',(p.statusReason || 'Watching')+' · Value '+dollars(p.value)+' · Net '+pct(holdingGain(p)*100)+deadline));
      if (latestDesk.focus===p.id || latestDesk.markets?.some(m=>m.focus===p.id)) {
        const button=node('button','View chart','lab-refresh');
        button.onclick=()=>{dialog.close();selectHolding(p.id)};
        row.append(button,' · ');
      }
    }
    row.append(addressLink(p.mint));
    panel.append(row);
  }
  if (b.parked.length) panel.append(node('p','Unpriced tokens remain in the journal and do not use a trading slot. A fresh validated swap and an available slot are needed to resume their original plan.'));
}

const inventory=node('div',null,'slot-list');
$('open').after(inventory);
const headingButton=node('button',null,'slots-title');
headingButton.setAttribute('aria-label','Open paper positions');
headingButton.onclick=()=>openDetails('Positions');
document.querySelector('.position h3').replaceChildren(headingButton);

function renderInventory() {
  const {book:b,holdings:list,policy:k}=state;
  const active=list.filter(p=>!p.parkedAt);
  const one=active.length===1?active[0]:null;
  const idle=b.parked.length;
  const heading=active.length+'/'+k.slots+' · '+(idle?idle+' unpriced':one?one.exit.stage+' · '+share(one.exit.left):active.length?'Positions':'Scanning');
  headingButton.textContent=heading+' ↗';
  headingButton.classList.toggle('orange',!!idle);
  $('empty').hidden=!!active.length;
  $('open').hidden=!one;
  $('open').parentNode.classList.toggle('active',!!active.length);
  $('open').parentNode.title=one?exitSummary(one.exit):'';
  inventory.hidden=active.length<2;
  inventory.replaceChildren();
  if (!active.length) showFlatPulse(state.risk?.pulse);
  if (one) {
    $('held').replaceChildren(badge(one));
    $('entry').textContent=priceText(one.entry);
    $('size').textContent=priceText(one.exit.stopPrice);
    const gain=holdingGain(one);
    $('pnl').title='Total trade P&L including partial sales';
    $('pnl').textContent=pct(gain*100);
    $('pnl').className=gain>=0?'green':'red';
    $('progress').style.width=100*clamp(one.exit.left)+'%';
    $('open').onclick=()=>selectHolding(one.id);
  } else for (const p of active) {
    const button=node('button');
    const gain=holdingGain(p);
    button.setAttribute('aria-pressed',String(p.id===state.focus));
    button.title=exitSummary(p.exit);
    button.append(badge(p),node('b',pct(gain*100),gain>=0?'green':'red'),
      node('small',(p.status==='WAIT'?'WAIT':p.exit.stage)+' · Stop '+priceText(p.exit.stopPrice)));
    button.onclick=()=>selectHolding(p.id);
    inventory.append(button);
  }
}

function openDetails(label) {
  if (marketMode==='normal') {openNormalDetails(label);return}
  const panel=node('section');
  const head=node('div',null,'modal-head');
  const exit=node('button','×');
  exit.setAttribute('aria-label','Close');
  exit.onclick=()=>dialog.close();
  const heading=node('h2',{Pools:'SOL pools · 10 checks',Pulse:state?.book?.position && state.book.position.id===state.focus?'Position pulse':'Entry pulse',Risk:'Risk analysis',Positions:'Paper positions',Lab:'Trading lab',History:'Paper history'}[label]);
  heading.id='panelTitle';
  dialog.setAttribute('aria-labelledby',heading.id);
  head.append(heading,exit);
  panel.append(head);
  if (!state) panel.append(node('p','Waiting for the local server.','awaiting-'+label.toLowerCase()));
  else if (label==='Pulse') pulseView(panel);
  else if (label==='Risk') riskView(panel);
  else if (label==='Positions') portfolioView(panel);
  else if (label==='Lab') labView(panel,state.policy);
  else if (label==='Pools') {
    panel.append(node('p','Snapshot '+(state.asOf?stamp(state.asOf)+' UTC':'pending')+
      ' · Pool age ≤ 24h at discovery. Open positions stay tracked. Select a row to inspect the data.'));
    panel.append(node('p','Entries use EARLY_SNIPE_LITE or MOMENTUM_CONT after Token contract, LP guard, Risk, Pulse and fresh-swap checks. The pool score is diagnostic; contour rules select entries. Shadow entries are listed in Lab and do not touch the paper balance.'));
    const columns=node('div',null,'pool-grid col-label');
    for (const title of ['Pool','Liquidity','Volume 5m','Δ 5m','Score']) columns.append(node('span',title));
    panel.append(columns);
    for (const p of state.pools) {
      const row=node('details');
      row.open=p.id===state.focus;
      const title=node('summary',null,'pool-grid');
      title.append(badge(p), node('span','$'+short(p.liquidity)),node('span','$'+short(p.volume)),
        node('span',pct(p.change),p.change>=0?'green':'red'),node('span',p.score+'/10',p.reason?'orange':'green'));
      const info=node('div',null,'explain');
      const link=node('a','Open pool on GeckoTerminal ↗');
      link.href='https://www.geckoterminal.com/solana/pools/'+p.id;
      link.target='_blank';
      link.rel='noopener noreferrer';
      info.append(node('b',p.reason || 'Shortlisted',p.reason?'orange':'green'),node('p','Mint · '+p.mint),
        node('p','Pool · '+p.id),link);
      if (p.id===state.focus) info.prepend(node('p','Desk · '+state.type+' · '+verdictDetail(),'lab-blue'));
      if (p.contract) {
        const checks=node('div',null,'risk-mint');
        lpLines(checks,p.lp);
        contractLines(checks,p.contract);
        const signal=p.signal;
        checks.append(node('p',signal?'Wallets & volume '+signal.flow+' · Pulse '+pulseScore(signal)+' · '+
          (signal.contour?signal.contour+' · ':'')+signal.status+' · '+signal.reason:'Wallets & volume · Not sampled'));
        info.append(checks);
      }
      for (const check of p.checks) {
        const rule=node('div',null,'rule');
        rule.append(node('span',check.label+(check.required?' *':'')),node('span',check.value),
          node('span',check.target),node('span',check.pass?'OK':'FAIL',check.pass?'green':'red'));
        info.append(rule);
      }
      row.append(title,info);
      panel.append(row);
    }
  } else {
    const {book:b,policy:k}=state;
    const link=node('a','Download full JSON ↓');
    link.href='/api/history';
    panel.append(node('p','Cash '+dollars(b.cash)+' · Equity '+dollars(state.equity)+' · '+b.wins+'W / '+b.losses+'L'),link);
    if (state.holdings.length) {
      const details=node('button',b.positions.length+' active · '+b.parked.length+' unpriced · View positions ↗','lab-refresh');
      details.onclick=()=>openDetails('Positions');
      panel.append(' · ',details);
      for (const p of state.holdings) panel.append(node('p',p.name+' · '+
        (p.parkedAt?'Unpriced · '+p.unpriced:exitSummary(p.exit))));
    }
    panel.append(node('p','Paper only · '+k.allocation*100+'% base slot; EARLY_SNIPE_LITE uses half and MOMENTUM_CONT uses the full slot · '+k.friction*100+
      '% assumed costs per side · Re-entry cooldown 30 min. Lab compares Dynamic, 15 min and 45 min. Stops use sampled prices, with no guaranteed fill.'));
    panel.append(node('p','Last 100 executions · UTC. P&L on each sale is net of modeled costs. Pausing suspends all orders including exits.'));
    if (!state.trades.length) panel.append(node('p','No paper executions yet.'));
    for (const t of state.trades) {
      const row=node('div',null,'trade-row');
      row.append(node('b',new Date(t.time).toISOString().slice(0,19).replace('T',' ')+' · '+t.type+' · '+t.name),
        node('p',t.reason+' · '+dollars(t.cents)+' @ $'+priceText(t.price)+' · '+t.units.toPrecision(6)+' tokens'),
        node('p','Cash '+dollars(t.cash)+(t.pnl==null?'':' · P&L '+signed(t.pnl))+(t.total==null?'':' · Closed '+signed(t.total))),
        node('small',t.mint));
      if (t.risk) row.append(node('p',t.risk.program+' · '+t.risk.unique+' senders / '+t.risk.count+
        ' swaps · Top 3 '+share(t.risk.top3)+' · Flagged '+share(t.risk.flaggedShare)));
      if (t.pulse) row.append(node('p',entrySignal(t.pulse)));
      lpLines(row,t.guard || t.risk?.lp);
      if (t.exit) row.append(node('p',t.exit.left===0?'Closed · Peak '+t.exit.peak.toFixed(2)+'× · Returned '+dollars(t.exit.returned)+
        (t.exit.flow?' · '+flowText(t.exit.flow):'')
        :(t.exit.sold?'Sold '+share(t.exit.sold)+' · ':'')+exitSummary(t.exit)));
      panel.append(row);
    }
  }
  dialog.replaceChildren(panel);
  showScanNotice();
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop=0;
}

function renderFeed() {
  const list=$('feed');
  const rows=Math.max(1,Math.floor(list.clientHeight/(parseFloat(getComputedStyle(list).fontSize)*3.05)));
  const entries = state.trades.slice(0,rows);
  list.replaceChildren();
  $('count').textContent=entries.length+' latest';
  if (!entries.length) {
    list.append(node('li','Waiting for first paper fill','placeholder'));
    return;
  }
  for (const t of entries) {
    const item=node('li');
    item.dataset.type=t.type;
    const line=node('div',null,'line');
    line.append(node('time',stamp(t.time).slice(0,5)),node('b',t.type,'tag'),badge(t),
      node('span',t.pnl==null?dollars(t.cents):signed(t.pnl),'result'));
    item.append(line,node('div','↳ '+t.reason+' · $'+priceText(t.price),'detail'));
    list.append(item);
  }
}

function exitSummary(plan) {
  const next=plan.next?' · Next '+plan.next+'×':'';
  const returned=plan.initialCost?' · Returned '+dollars(plan.returned)+' / '+dollars(plan.initialCost):'';
  const dynamic=plan.strategy==='dynamic';
  const deadline=plan.deadline?(dynamic && plan.stage==='START'?' · Review ':' · Timeout ')+stamp(plan.deadline)+' UTC':'';
  return (dynamic?'Dynamic · ':'')+plan.stage+' · '+share(plan.left)+' left · Stop $'+priceText(plan.stopPrice)+next+returned+deadline+
    (plan.flow?' · '+flowText(plan.flow):'');
}

function graph() {
  const {bars,book,focus,exit}=state;
  if (!bars.length) {
    const c=$('chart').getContext('2d');
    c.save();
    c.resetTransform();
    c.clearRect(0,0,c.canvas.width,c.canvas.height);
    c.textAlign='center';
    c.fillStyle='#ab939d';
    c.font=c.canvas.width/50+'px Consolas, monospace';
    c.fillText('No candles available',c.canvas.width/2,c.canvas.height/2);
    c.restore();
    return;
  }
  const pos=book.position?.id===focus?book.position:null;
  const levels = [[1,'ENTRY','#dacfd5']];
  if (pos && exit) levels.push([exit.stopPrice/pos.entry,exit.stage==='START'?'SL':'TRAIL','#ff4569']);
  if (exit?.next) levels.push([exit.next,exit.next+'×','#abf6ae']);
  chart(bars,{live:true,levels,holding:!!pos,trade:{coin:focus,entry:pos?.entry},
    rows:state.trades.filter(t=>t.id===focus).map(t=>[Math.floor(t.at/60000),t.type,focus,t.pnl])
  },0,pointer);
}
function verdictDetail() {
  if (state.type!=='BLOCK') return state.reason;
  const pool=state.pools.find(p=>p.id===state.focus);
  const rule=pool?.checks.find(c=>c.required && !c.pass && state.reason===c.label+' '+c.value);
  if (rule?.label==='MOMENTUM') return '5m '+pct(pool.change)+' · see contour limits';
  if (rule) return state.reason+' · need '+rule.target;
  if (state.reason==='Single wallet ≥45%' && state.risk?.flow?.top1)
    return 'Wallet '+share(state.risk.flow.top1)+' ≥ 45%';
  return state.reason;
}

function health() {
  const stale=staleSnapshot();
  const risk=state?.risk;
  const indicator=down || stale || !risk ? 'UNKNOWN' :
    risk.status==='OK' && risk.flow.pattern==='WATCH'?'WATCH':risk.status;
  $('riskButton').dataset.status=indicator;
  $('riskButton').title='Risk · '+indicator+(!stale && !down && risk?' · '+risk.reason:'');
  const pulse=down || stale?null:risk?.pulse;
  $('pulseButton').dataset.status=pulse?.status || 'UNKNOWN';
  $('pulseButton').title=pulse?pulse.status+' · '+pulse.reason:'Waiting for a fresh scan';
  showScanNotice();
  const label=down?'OFFLINE':!state||(!state.asOf&&!state.error)?'CONNECTING':stale?'STALE':state.warnings.length?'LIMITED':'PAPER';
  $('health').textContent=label;
  $('health').parentNode.classList.toggle('warn',label!=='PAPER');
  $('clock').textContent=state?.asOf?stamp(state.asOf)+' UTC':'—';
  $('toggle').disabled=down || pending || !state;
  $('toggle').lastElementChild.textContent=down?'disconnected':state?.paused?'resume paper':'pause paper';
  $('toggle').setAttribute('aria-pressed',String(!!state?.paused));
  const status=down||stale?'WAIT':state.type;
  $('action').textContent=status;
  $('action').dataset.type=status;
  const limited=state?.warnings.some(m=>/429|cooldown/.test(m));
  $('reason').textContent=down?'Server unreachable':limited && status==='WAIT'?'API cooldown':stale?'Awaiting data':verdictDetail();
  reasonButton.dataset.panel=/wallet|volume ≥30|LP|PumpSwap/i.test(state?.reason)?'Risk':
    /Pulse|Large sellers|Weak buy/.test(state?.reason)?'Pulse':'Pools';
  $('reason').title=[$('reason').textContent,...(state?.warnings||[])].join(' · ');
  if (state?.reason==='Single wallet ≥45%' && risk?.flow?.top1) {
    $('reason').title='One sender handled '+share(risk.flow.top1)+' of sampled turnover, buys and sells combined. See Risk → Wallets.';
  }
  reasonButton.title+=' · Open '+reasonButton.dataset.panel;
  $('health').title=$('reason').title;
  $('status').textContent=stale || state?.cached || down ? 'STALE' : state.book.position && state.book.position.id===state.focus?'HOLDING':'FLAT';
  $('status').classList.toggle('long',$('status').textContent==='HOLDING');
}

function render() {
  health();
  const {pools,book:b,trades,bars}=state;
  const pool=pools.find(p=>p.id===state.focus);
  const pos=b.position?.id===state.focus?b.position:null;
  const tokens=[...(pool?[pool]:[]),...pools.filter(p=>p!==pool)].slice(0,8)
    .map(p=>({...p,color:colors[p.id.charCodeAt(0)%8]}));
  const total=b.wins+b.losses;
  $('trades').nextSibling.textContent=' closed · ';
  const passed=pools.filter(p=>!p.reason && !state.holdings.some(h=>h.mint===p.mint)).length;
  const score=pool?.score || 0;
  step = {live:true,type:state.type,index:0,tokens,coin:pool?0:-1,consensus:score*10,holding:!!pos};
  $('pairs').textContent=pools.length;
  $('signals').textContent=pool?'$'+short(pool.volume):'—';
  $('passed').textContent=passed;
  $('blocked').textContent=pools.length-passed;
  $('consensus').textContent=pool?score+'/10':'—';
  $('symbol').replaceChildren(pool?badge(pool):'—');
  $('balance').textContent=dollars(state.equity);
  $('balance').className=state.equity<state.policy.initial?'red':'green';
  $('balance').title='Cash '+dollars(b.cash)+' · '+b.positions.length+' active · '+b.parked.length+' unpriced'+(pos?' · Last mark '+stamp(pos.markAt)+' UTC':'');
  $('trades').textContent=total;
  $('wins').textContent=b.wins+'W';
  $('losses').textContent=b.losses+'L';
  $('multiple').textContent=$('growth').textContent=(state.equity/state.policy.initial).toFixed(2)+'×';
  $('rate').textContent=total?Math.round(b.wins/total*100)+'%':'—';
  $('best').textContent=b.best?signed(b.best):'—';
  renderInventory();

  $('marketPair').replaceChildren(pool?badge(pool,true):'—');
  const last=bars.at(-1);
  document.querySelector('.chartHead > span').textContent=state.sampled?'1m · sample':'1m · USD';
  $('chart').title=state.sampled?'Partial candles from recent swaps · USD':'GeckoTerminal · USD';
  $('last').textContent=last?priceText(last.price):'—';
  $('change').textContent=pool?pct(pool.change)+' 5m':'';
  $('change').className=pool?.change>=0?'green':'red';
  let fast,slow;
  for (const bar of bars) {
    bar.fast=fast=fast==null?bar.price:fast+.25*(bar.price-fast);
    bar.slow=slow=slow==null?bar.price:slow+.105*(bar.price-slow);
  }
  renderFeed();
  graph();
  draw(performance.now());
}

function normalCoin(symbol) {
  const name=symbol?.replace('USDT','')||'BTC';
  const color=normalState?.policy?.colors?.[symbol]||'#7da5ff';
  return {id:symbol||'BTCUSDT',name,color,mint:symbol+' perpetual'};
}

function normalPairBadge(symbol) {
  const result=badge(normalCoin(symbol));
  result.lastChild.textContent=(symbol||'BTCUSDT').replace('USDT','/USDT')+' · PERP';
  return result;
}

function normalWarriorsFor(signal) {
  const checks=signal?.checks||[];
  return normalWarriors.map((fallback,i)=>{
    const check=checks[i];
    if (!check) return fallback;
    return [check.label,fallback[1],
      'L '+(check.long?'✓':'·')+' / S '+(check.short?'✓':'·'),fallback[3]];
  });
}

function renderNormalPulse(panel) {
  const all=(normalState?.evaluated||[]).slice().sort((a,b)=>
    Math.max(b.longScore,b.shortScore)-Math.max(a.longScore,a.shortScore)||a.symbol.localeCompare(b.symbol));
  const filtered=all.filter(row=>Math.max(row.longScore,row.shortScore)>=normalPulseMinScore);
  if (!filtered.some(row=>row.symbol===normalPulseSelected)) normalPulseSelected=null;
  panel.append(node('p','Latest Normal scan · '+(normalState?.asOf?stamp(normalState.asOf)+' UTC':'waiting for first scan')+
    ' · pairs sorted by best directional score · entry needs 10/10 on a fresh 6h close.'));
  const filters=node('div',null,'normal-pulse-filters');
  for (const [threshold,label] of [[0,'All'],[7,'7/10+'],[10,'10/10']]) {
    const button=node('button',label,threshold===normalPulseMinScore?'active':'');
    button.type='button';button.setAttribute('aria-pressed',String(threshold===normalPulseMinScore));
    button.onclick=()=>{normalPulseMinScore=threshold;openNormalDetails('Pulse')};
    filters.append(button);
  }
  filters.append(node('span',filtered.length+' / '+all.length+' pairs','normal-pulse-count'));
  panel.append(filters);
  const list=node('div',null,'normal-pulse-list');
  if (!filtered.length) list.append(node('p',normalState?.error||normalState?.reason||
    'No scored markets yet. Waiting for current Binance data.'));
  for (const market of filtered) {
    const score=Math.max(market.longScore,market.shortScore);
    const item=node('details',null,'normal-pulse-row');
    item.open=market.symbol===normalPulseSelected;
    item.addEventListener('toggle',()=>{
      if (item.open) normalPulseSelected=market.symbol;
      else if (normalPulseSelected===market.symbol) normalPulseSelected=null;
    });
    const summary=node('summary',null,'normal-pulse-summary');
    const badgeRow=node('span',null,'normal-pulse-pair');
    badgeRow.append(normalPairBadge(market.symbol));
    const scoreCell=node('span',null,'normal-pulse-score');
    scoreCell.append(node('b',score+'/10'),node('small','L '+market.longScore+' · S '+market.shortScore));
    const status=node('span',market.side||'WAIT','tag');status.dataset.type=market.side||'WAIT';
    summary.append(badgeRow,scoreCell,status,node('span',market.reason,'normal-pulse-reason'));
    const detail=node('div',null,'normal-pulse-detail');
    const bars=market.bars||[];
    const changeAt=back=>bars.length>back&&bars.at(-back-1)?.price>0
      ? pct((bars.at(-1).price/bars.at(-back-1).price-1)*100):'—';
    const metrics=[
      ['Mark price',Number.isFinite(market.markPrice)?priceText(market.markPrice):'—'],
      ['5m move',changeAt(1)],['15m move',changeAt(3)],
      ['Funding',Number.isFinite(market.fundingRate)?(market.fundingRate*100).toFixed(4)+'%':'unknown'],
      ['Last 6h close',market.candleTime?stamp(market.candleTime+1)+' UTC':'—'],['Spread',Number.isFinite(market.spreadPct)?market.spreadPct.toFixed(3)+'%':'unknown'],
      ['24h turnover',Number.isFinite(market.quoteVolume24h)?usdValue(market.quoteVolume24h):'unknown'],
      ['6h ATR',Number.isFinite(market.atrPct)?market.atrPct.toFixed(2)+'%':'unknown']
    ];
    const metricGrid=node('div',null,'normal-pulse-metrics');
    for (const [label,value] of metrics) {
      const cell=node('div');cell.append(node('small',label),node('b',value));metricGrid.append(cell);
    }
    detail.append(node('b',market.reason,'normal-pulse-verdict'),metricGrid);
    const checks=node('div',null,'normal-pulse-checks');
    const columns=node('div',null,'rule normal-rule normal-pulse-check-head');
    columns.append(node('span','Check'),node('span','Value'),node('span','Target'),node('span','Long / short'));
    checks.append(columns);
    for (const check of market.checks||[]) {
      const line=node('div',null,'rule normal-rule');
      line.append(node('span',check.label),node('span',check.value),node('span',check.target),
        node('span',(check.long?'L✓ ':'L· ')+(check.short?'S✓':'S·'),check.long||check.short?'green':'orange'));
      checks.append(line);
    }
    detail.append(checks);
    item.append(summary,detail);list.append(item);
  }
  panel.append(list);
}

function gridSvgPart(tag,attrs={},value=null) {
  const element=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [key,item] of Object.entries(attrs)) element.setAttribute(key,String(item));
  if (value!=null) element.textContent=value;
  return element;
}

function gridLiveChart(grid,preview=false) {
  const width=760,height=260,left=86,right=710,top=22,bottom=222;
  const span=grid.upper-grid.lower,levels=Math.max(2,Number(grid.levelCount)||4);
  const yFor=price=>top+(grid.upper-Math.max(grid.lower,Math.min(grid.upper,price)))/span*(bottom-top);
  const svg=gridSvgPart('svg',{viewBox:'0 0 '+width+' '+height,role:'img',
    'aria-label':'Live '+(preview?'preview':'futures grid')+' for '+grid.symbol+', mark '+priceText(grid.lastMark)+
      ', range '+priceText(grid.lower)+' to '+priceText(grid.upper)+', '+levels+' intervals, '+(grid.lots?.length||0)+' open lots'});
  svg.append(gridSvgPart('rect',{x:0,y:0,width,height,rx:9,fill:'#090b13'}));
  svg.append(gridSvgPart('rect',{x:left,y:top,width:right-left,height:bottom-top,fill:'#0d111b',stroke:'#273146'}));
  for (let index=0;index<=levels;index++) {
    const price=grid.lower+span*index/levels,y=yFor(price),edge=index===0||index===levels;
    svg.append(gridSvgPart('line',{x1:left,y1:y,x2:right,y2:y,stroke:edge?'#8876a4':'#313849',
      'stroke-width':edge?1.6:1,'stroke-dasharray':edge?'5 4':'2 4'}));
    svg.append(gridSvgPart('text',{x:left-8,y:y+4,'text-anchor':'end',fill:edge?'#c7addf':'#8791a6',
      'font-size':11,'font-family':'Consolas,monospace'},priceText(price)));
  }
  const marks=(grid.marks||[]).filter(row=>Number.isFinite(Number(row.price))).slice(-60);
  const points=marks.map((row,index)=>{
    const x=left+(marks.length>1?index/(marks.length-1):1)*(right-left);
    return x.toFixed(1)+','+yFor(Number(row.price)).toFixed(1);
  });
  if (points.length>1) svg.append(gridSvgPart('polyline',{points:points.join(' '),fill:'none',stroke:'#8eb7ff',
    'stroke-width':2,'stroke-linecap':'round','stroke-linejoin':'round'}));
  const markY=yFor(Number(grid.lastMark));
  svg.append(gridSvgPart('line',{x1:left,y1:markY,x2:right,y2:markY,stroke:'#8eb7ff','stroke-width':1,
    'stroke-dasharray':'7 5',opacity:.8}));
  svg.append(gridSvgPart('circle',{cx:right,cy:markY,r:4.5,fill:'#a9c5ff',stroke:'#090b13','stroke-width':2}));
  for (const [index,lot] of (grid.lots||[]).entries()) {
    const x=right-20-(index%3)*14,entryY=yFor(lot.entryPrice),targetPrice=grid.lower+grid.step*lot.targetIndex;
    const targetY=yFor(targetPrice),color=lot.side==='LONG'?'#64e792':'#ff6684';
    svg.append(gridSvgPart('line',{x1:x,y1:entryY,x2:x,y2:targetY,stroke:color,'stroke-width':2.5}));
    svg.append(gridSvgPart('circle',{cx:x,cy:entryY,r:5,fill:color,stroke:'#090b13','stroke-width':1.5}));
    const direction=targetY<entryY?-1:1,tipY=targetY;
    svg.append(gridSvgPart('path',{d:'M '+(x-4)+' '+(tipY-direction*5)+' L '+(x+4)+' '+(tipY-direction*5)+' L '+x+' '+tipY+' Z',fill:color}));
    svg.append(gridSvgPart('text',{x:x-8,y:entryY-7,'text-anchor':'end',fill:color,'font-size':10,
      'font-weight':'bold','font-family':'Consolas,monospace'},lot.side==='LONG'?'L':'S'));
  }
  svg.append(gridSvgPart('text',{x:left,y:244,fill:'#b7a9c1','font-size':11,'font-family':'Consolas,monospace'},'LOWER'));
  svg.append(gridSvgPart('text',{x:right,y:244,'text-anchor':'end',fill:'#b7a9c1','font-size':11,
    'font-family':'Consolas,monospace'},'UPPER'));
  const figure=node('figure',null,'grid-live-chart');
  figure.append(svg,node('figcaption',(preview?'LIVE PREVIEW · no grid orders yet':'LIVE GRID · mark '+priceText(grid.lastMark)+
    ' · updated '+stamp(grid.marks?.at(-1)?.time||Date.now()))+' · '+levels+' levels · step '+grid.stepPct.toFixed(2)+'%'+
    (preview&&grid.previewReason?' · '+grid.previewReason:'')+' · blue=mark · green L→up · red S→down'));
  return figure;
}

function renderGridPanel(panel) {
  const grid=normalState?.grid,book=grid?.book,policy=grid?.policy;
  if (!grid||!book||!policy) {
    panel.append(node('p','Grid paper account is waiting for its first Binance scan.'));
    return;
  }
  panel.append(node('p',policy.marketType+' · neutral LONG/SHORT grid · 2× paper leverage · separate account · no spot inventory or real orders. A grid starts only in a low-trend range and stops when price breaks its fixed bounds.'));
  const controls=node('div',null,'modal-controls');
  const pause=node('button',grid.paused?'Resume Grid':'Pause Grid');
  pause.type='button';
  pause.onclick=async()=>{
    pause.disabled=true;
    try {
      const response=await fetch('/api/grid/'+(grid.paused?'resume':'pause'),{
        method:'POST',headers:{'X-Nova':'paper'},signal:AbortSignal.timeout(6000)
      });
      if (!response.ok) throw Error('HTTP '+response.status);
      normalState.grid=await response.json();
      openNormalDetails('Grid');
    } catch (error) {
      controls.append(node('span','Grid control failed · '+error.message,'red'));
      pause.disabled=false;
    }
  };
  controls.append(pause,node('span',(grid.paused?'PAUSED · ':'RUNNING · ')+(grid.asOf?stamp(grid.asOf):'waiting for first scan')));
  panel.append(controls);
  if (policy.newGrids===false) panel.append(node('p','New grids are off: Grid lost money before costs in every backtest. A running grid finishes by its own rules.','orange'));
  if (grid.error) panel.append(node('p','Feed error · '+grid.error,'red'));
  panel.append(node('p','Equity '+dollars(grid.equity)+' · cash '+dollars(book.balance)+' · closed cycles '+book.wins+'W / '+book.losses+'L · '+
    book.grids.length+' / '+policy.maxActiveGrids+' active grids · leverage '+policy.leverage+'× · margin = notional / 2 · gross cap '+policy.maxGrossExposure+'× equity'));
  const link=node('a','Download grid paper history ↓');link.href='/api/grid/history';panel.append(link);
  const activeTitle=node('h3','Active grids · '+book.grids.length);activeTitle.className='section-title';panel.append(activeTitle);
  if (!book.grids.length) {
    panel.append(node('p','No active grid right now. A live range preview shows the levels without placing paper orders.'));
    const preview=(grid.evaluated||[]).find(row=>row.status==='READY')||
      (grid.evaluated||[]).find(row=>Number.isFinite(row.rangePct)&&Number.isFinite(row.adx));
    if (preview&&preview.upper>preview.lower) panel.append(gridLiveChart({...preview,lastMark:preview.markPrice,
      marks:[{time:preview.asOf,price:preview.markPrice}],lots:[],previewReason:book.paused?'grid paused':preview.reason},true));
  }
  for (const row of book.grids) {
    const metrics=grid.metrics?.[row.symbol]||{openLots:0,notional:0,margin:0,netCents:0,roiPct:0};
    const item=node('div',null,'trade-row');
    item.append(node('b',row.symbol+' · NEUTRAL GRID'),
      node('p','Range '+usdValue(row.lower)+' – '+usdValue(row.upper)+' · mark '+usdValue(row.lastMark)),
      node('p',row.levelCount+' intervals · step '+row.stepPct.toFixed(2)+'% · ADX '+row.adx.toFixed(1)+' · 15m range '+row.rangePct.toFixed(2)+'%'),
      node('p',metrics.openLots+' open lots · notional '+usdValue(metrics.notional)+' · margin '+usdValue(metrics.margin)+' · net '+
        signed(metrics.netCents)+' · ROI '+pct(metrics.roiPct),metrics.netCents>=0?'green':'red'));
    item.append(gridLiveChart(row));
    for (const lot of row.lots) {
      item.append(node('p',lot.side+' · '+usdValue(lot.entryPrice)+' → level '+lot.targetIndex+
        ' · '+usdValue(lot.notional)+' notional · '+lot.qty.toPrecision(6)+' contracts'));
    }
    panel.append(item);
  }
  const scanTitle=node('h3','Range scan · '+(grid.evaluated?.length||0)+' pairs');scanTitle.className='section-title';panel.append(scanTitle);
  for (const row of grid.evaluated||[]) {
    const item=node('div',null,'trade-row');
    const tone=row.status==='READY'?'green':row.status==='ACTIVE'?'orange':row.status==='BLOCK'?'red':'';
    item.append(node('b',row.symbol+' · '+row.status,tone),node('p',row.reason));
    if (Number.isFinite(row.rangePct)&&Number.isFinite(row.adx)) item.append(node('p','Band '+usdValue(row.lower)+' – '+usdValue(row.upper)+
      ' · width '+row.rangePct.toFixed(2)+'% · ADX '+row.adx.toFixed(1)+' · '+row.levelCount+' levels · step '+row.stepPct.toFixed(2)+'%'));
    panel.append(item);
  }
  const historyTitle=node('h3','Recent grid events');historyTitle.className='section-title';panel.append(historyTitle);
  if (!grid.trades?.length) panel.append(node('p','No grid events yet.'));
  for (const trade of (grid.trades||[]).slice(0,8)) {
    panel.append(node('p',new Date(trade.time).toISOString().slice(0,19).replace('T',' ')+
      ' · '+trade.type+' · '+trade.symbol+' · '+trade.reason+
      (trade.pnl==null?'':' · '+signed(trade.pnl)+' · total ROI '+pct(trade.roiPct||0))));
  }
}

const guideSections=[
  {id:'start',label:'Старт',title:'SORA — локальный futures paper-тестбенч',
    intro:'Система получает публичные данные Binance USDⓈ-M, принимает виртуальные решения и записывает их в локальный SQLite. Реальные сделки, API-ключи и кошелёк не используются.',
    blocks:[
      {title:'Два независимых режима',items:[
        'Normal Futures ищет направленные сделки LONG или SHORT по десяти проверкам.',
        'Futures Grid ставит виртуальные LONG/SHORT циклы на уровнях в диапазоне.',
        'У режимов отдельные paper-счета по $100: позиции, equity и статистика не смешиваются.'
      ]},
      {title:'Как читать результат',text:'Equity включает cash, открытый P&L и оценочные расходы закрытия. ROI позиции считается относительно расчётной маржи. Win rate и итоговая equity описывают только записанный paper-период и не доказывают будущую доходность.'}
    ]},
  {id:'normal',label:'Normal Futures',title:'Направленная стратегия Normal Futures',
    intro:'Пары Binance USDT perpetual оцениваются отдельно для LONG и SHORT. Решение принимается после закрытия 6-часовой свечи: вход возможен, только если совпали все 10 проверок. Обычно это около 10 сделок в месяц на все пары.',
    blocks:[
      {title:'Десять проверок',text:'По 6-часовым свечам: EMA20/50, цена относительно EMA200, RSI, MACD, VWAP за 6 дней, относительный объём и taker flow. Ещё три — защитные фильтры волатильности, funding и ликвидности.'},
      {title:'Плечо и размер',text:'Плечо всегда 2×. Размер считается так, чтобы стоп стоил около 1% equity. На маленьком счёте берётся минимум $10, если риск не выше 2.5%. Одна позиция не больше 0.75× equity, все вместе не больше 2×.'},
      {title:'Пример',example:'При notional $100 и плече 2× расчётная маржа — $50. Движение цены на +2% даёт примерно +$2 gross P&L и около +4% ROI на маржу до комиссии, проскальзывания и funding. Плечо повторно к денежному P&L не умножается.'}
    ]},
  {id:'grid',label:'Futures Grid',title:'Нейтральный фьючерсный Grid',
    intro:'Это сетка по Binance USDⓈ-M perpetual, а не покупка и хранение spot-монет. На уровнях диапазона открываются paper LONG и SHORT позиции с плечом 2×.',
    blocks:[
      {title:'Новые сетки выключены',text:'В бэктестах Grid теряет деньги ещё до комиссий, поэтому новые сетки не открываются. Уже запущенная сетка доработает по своим правилам.'},
      {title:'Когда Grid запускается',text:'Диапазон строится по high/low последних 24 закрытых свечей 15m. Нужны ADX ≤22, ширина 1.6–12%, цена в центральных 70% диапазона, достаточный оборот, узкий spread и допустимый funding. Сетка делит диапазон на 4–12 уровней с шагом от 0.40%.'},
      {title:'Пример цикла',example:'Допустим, уровни стоят через $0.50. Цена пересекает уровень $101.50 вниз — Grid открывает LONG с целью на $102.00. Если цена доходит до следующего уровня вверх, LONG закрывается. При движении вверх отдельный уровень может открыть SHORT с целью на уровень ниже.'},
      {title:'Защита диапазона',text:'На одну пару можно открыть до двух лотов; одновременно работает до двух сеток. Выход цены за фиксированную границу закрывает оставшиеся лоты и ставит пару на часовую паузу. В живой схеме синяя линия — mark price, зелёная L — LONG с целью выше, красная S — SHORT с целью ниже.'},
      {title:'Если активной сетки пока нет',text:'Grid ждёт подходящего режима рынка. LIVE PREVIEW показывает реальный текущий диапазон кандидата и причину фильтрации, но не создаёт позиции.'}
    ]},
  {id:'pnl',label:'P&L и маржа',title:'Как читать notional, маржу и ROI',
    intro:'Notional — полная номинальная стоимость фьючерсной позиции. Маржа — расчётная сумма под позицию: notional / выбранное плечо.',
    blocks:[
      {title:'Формула',text:'Для линейного USDⓈ-M контракта gross P&L = изменение цены × количество контрактов × знак стороны. LONG выигрывает на росте, SHORT — на падении. ROI = net P&L / расчётная маржа × 100%.'},
      {title:'Что вычитается',items:[
        'Комиссия на входе и выходе: paper-модель закладывает 0.05% на сторону.',
        'Проскальзывание: 0.02% на сторону.',
        'Funding на времени расчёта. Берётся расчётная ставка Binance, а пока её нет — последняя известная.'
      ]},
      {title:'Пример знака',example:'На позиции LONG notional $100 движение цены −1% даёт около −$1 gross. На SHORT то же движение даёт около +$1 gross. Net P&L будет меньше/больше на комиссии, проскальзывание и funding.'}
    ]},
  {id:'risk',label:'Входы и выходы',title:'Стопы, трейл и пауза',
    intro:'Каждая стратегия управляет своими позициями и своей паузой. Пауза запрещает новые входы, но оставляет выходы уже открытых позиций активными.',
    blocks:[
      {title:'Normal Futures',items:[
        'Начальный stop — 3 ATR 6-часовых свечей.',
        'После каждого закрытия 6-часовой свечи stop подтягивается на 5 ATR от лучшей цены.',
        'Позиция закрывается целиком, когда EMA20 и EMA50 пересекаются против неё. Лимита времени и частичной фиксации нет.'
      ]},
      {title:'Futures Grid',text:'Лот закрывается на следующем уровне сетки. Если mark выходит за верхнюю или нижнюю границу, система закрывает оставшиеся лоты и включает cooldown на час.'},
      {title:'Граница paper-модели',text:'Исполнение моделируется по публичному mark price с заданными расходами. Очередь лимитных ордеров и цену ликвидации биржи проект не симулирует.'}
    ]},
  {id:'screens',label:'Разделы экрана',title:'Где смотреть данные',
    intro:'Верхние кнопки открывают локальные панели с текущим состоянием тестбенча.',
    blocks:[
      {title:'Панели',items:[
        'Pools — десять directional checks Normal Futures для выбранной пары.',
        'Pulse — список Normal-пар, отсортированный по оценке LONG/SHORT.',
        'Futures Grid — диапазоны, live-схема уровней, открытые лоты, equity, пауза и журнал Grid.',
        'Risk — текущие проверки рынка и ограничения Normal.',
        'Positions — открытые позиции Normal; History — события его счёта.'
      ]},
      {title:'Файлы проекта',items:[
        'futures.mjs — score, размер позиции и выходы Normal Futures.',
        'grid.mjs — диапазоны, уровни, позиции и выходы Futures Grid.',
        'server.mjs — локальный сервер, API и общий цикл сканирования.',
        'live.js и live.css — интерфейс рабочего стола и справки.'
      ]},
      {title:'Запуск и хранение',text:'Запусти Start Nova.cmd или node server.mjs при Node.js 22. Paper-счета сохраняются локально в data/nova.sqlite. Сервер обновляет обе стратегии по одному общему снимку рынка каждые 15 секунд; вкладку можно закрыть, пока сервер работает.'}
    ]}
];

function openHelp(sectionId='start') {
  const active=guideSections.find(section=>section.id===sectionId)||guideSections[0];
  const panel=node('section',null,'help-view'),head=node('div',null,'modal-head'),exit=node('button','×');
  exit.setAttribute('aria-label','Close project guide');exit.onclick=()=>dialog.close();
  const heading=node('h2','SORA · база знаний');heading.id='panelTitle';heading.dataset.panel='Help';
  head.append(heading,exit);panel.append(head);
  const nav=node('div',null,'help-nav');nav.setAttribute('role','group');nav.setAttribute('aria-label','Разделы справки');
  for (const section of guideSections) {
    const button=node('button',section.label,section.id===active.id?'active':'');
    button.type='button';button.setAttribute('aria-pressed',String(section.id===active.id));
    button.onclick=()=>openHelp(section.id);nav.append(button);
  }
  const content=node('div',null,'help-content');
  content.append(node('h3',active.title),node('p',active.intro));
  for (const block of active.blocks) {
    const article=node('article',null,'help-block');
    if (block.title) article.append(node('h4',block.title));
    if (block.text) article.append(node('p',block.text));
    if (block.items) {
      const list=node('ul');
      for (const item of block.items) list.append(node('li',item));
      article.append(list);
    }
    if (block.example) {
      const example=node('div',null,'help-example');
      example.append(node('strong','Пример'),node('p',block.example));article.append(example);
    }
    content.append(article);
  }
  panel.append(nav,content);dialog.replaceChildren(panel);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop=0;
}

function refreshVisibleGrid() {
  if (!dialog.open||dialog.querySelector('#panelTitle')?.dataset.panel!=='Grid') return;
  const old=dialog.querySelector('#gridLiveContent');
  if (!old) return;
  const scroll=dialog.scrollTop,next=node('div');next.id='gridLiveContent';
  renderGridPanel(next);old.replaceWith(next);dialog.scrollTop=scroll;
}

function openNormalDetails(label) {
  const panel=node('section'),head=node('div',null,'modal-head'),exit=node('button','×');
  exit.setAttribute('aria-label','Close');exit.onclick=()=>dialog.close();
  const titles={Pools:'USDT perpetuals · 10 checks',Pulse:'Normal Pulse · score-ranked pairs',Risk:'Futures risk model',
    Grid:'Binance USDⓈ-M Futures Grid',Positions:'Normal paper positions',Lab:'Normal paper test',History:'Normal futures history'};
  const heading=node('h2',titles[label]||'Normal futures');heading.id='panelTitle';heading.dataset.panel=label;
  dialog.setAttribute('aria-labelledby',heading.id);head.append(heading,exit);panel.append(head);
  const checks=normalState?.signal?.checks||[];
  if (label==='Pulse') {
    renderNormalPulse(panel);
  } else if (label==='Grid') {
    const content=node('div');content.id='gridLiveContent';renderGridPanel(content);panel.append(content);
  } else if (label==='Pools'||label==='Risk') {
    panel.append(node('p','Binance USDⓈ-M public data · USDT perpetuals · '+(normalState?.asOf?stamp(normalState.asOf)+' UTC':'waiting for first scan')+
      ' · LONG and SHORT are paper decisions only. Entry threshold '+(normalState?.policy?.minScore||10)+'/10.'));
    if (!checks.length) panel.append(node('p',normalState?.error||normalState?.reason||'Waiting for closed candle data.'));
    for (const row of checks) {
      const line=node('div',null,'rule normal-rule');
      line.append(node('span',row.label),node('span',row.value),node('span',row.target),
        node('span',(row.long?'L✓ ':'L· ')+(row.short?'S✓':'S·'),row.long||row.short?'green':'orange'));
      panel.append(line);
    }
    panel.append(node('p','All ten checks must agree within one hour after a 6h candle closes. Missing funding or candle data means WAIT.'));
  } else if (label==='Positions') {
    const positions=normalState?.book?.positions||[];
    if (!positions.length) panel.append(node('p','No open futures paper positions.'));
    for (const p of positions) {
      const metrics=normalState?.positionMetrics?.[p.symbol];
      const row=node('div',null,'trade-row');
      row.append(node('b',p.symbol+' · '+p.side),
        node('p','Entry '+usdValue(p.entryPrice)+' · mark '+usdValue(p.mark)+' · stop '+usdValue(p.stopPrice)),
        node('p','Notional '+usdValue(metrics?.notional??p.qty*p.mark)+' · margin '+usdValue(metrics?.margin??0)+' · '+(p.leverage||1)+'×'),
        node('p','Net P&L '+(metrics?signed(metrics.netCents):'—')+' · ROI on margin '+(metrics?pct(metrics.roiPct):'—')+
          ' · realized '+signed(p.realized)));
      panel.append(row);
    }
  } else if (label==='Lab') {
    panel.append(node('p','This is the live paper log. Run node backtest.mjs for the historical test with a separate holdout period.'));
    const link=node('a','Download normal futures paper JSON ↓');link.href='/api/normal/history';panel.append(link);
  } else {
    const link=node('a','Download normal futures paper JSON ↓');link.href='/api/normal/history';panel.append(link);
    const trades=normalState?.trades||[];
    if (!trades.length) panel.append(node('p','No normal futures paper executions yet.'));
    for (const t of trades) {
      const row=node('div',null,'trade-row');
      row.append(node('b',new Date(t.time).toISOString().slice(0,19).replace('T',' ')+' · '+t.type+' · '+t.symbol),
        node('p',t.reason+' · '+usdValue(t.price)+' · '+t.qty.toPrecision(6)+' contracts'),
        node('p','P&L '+(t.pnl==null?'—':signed(t.pnl))+' · total ROI '+(t.roiPct==null?'—':pct(t.roiPct))+
          ' · score '+(t.score||'—')+'/10'));
      panel.append(row);
    }
  }
  dialog.replaceChildren(panel);if (!dialog.open) dialog.showModal();dialog.scrollTop=0;
}

function renderNormalDesk() {
  const data=normalState,markets=data?.markets||[],evaluated=data?.evaluated||[];
  const signal=data?.signal||evaluated[0],symbol=signal?.symbol||data?.focus||'BTCUSDT';
  const market=markets.find(row=>row.symbol===symbol);
  const position=data?.book?.positions?.find(row=>row.symbol===symbol);
  const positions=data?.book?.positions||[];
  const eq=data?.equity??10000,closed=(data?.book?.wins||0)+(data?.book?.losses||0);
  const stale=!data?.asOf || Date.now()-data.asOf>45000 || !!data.error;
  const health=data?.error?'OFFLINE':stale?data?.asOf?'STALE':'CONNECTING':data.warnings?.length?'LIMITED':'PAPER';
  const indicatorRows=signal?.checks||[];
  const colors=data?.policy?.colors||{};
  const tokens=evaluated.map(row=>{
    const bars=row.bars||[],prior=bars.at(-2),last=bars.at(-1);
    return {id:row.symbol,name:row.symbol.replace('USDT',''),
      color:colors[row.symbol]||'#7da5ff',
      change:prior?.price>0&&last?.price>0?(last.price/prior.price-1)*100:undefined};
  });
  if (!tokens.length) tokens.push(normalCoin('BTCUSDT'));
  const tokenIndex=Math.max(0,tokens.findIndex(row=>row.id===symbol));
  const bars=(signal?.bars||[]).slice(-47).map(bar=>({...bar}));
  // Use two independently smoothed chart lines; entry signals use their own closed-candle EMAs.
  let fast,slow;
  for (const bar of bars) {bar.fast=fast=fast==null?bar.price:fast+.25*(bar.price-fast);bar.slow=slow=slow==null?bar.price:slow+.105*(bar.price-slow)}

  document.querySelector('.session').innerHTML='<i></i><strong id="health">'+health+'</strong> · Binance USDⓈ-M · '+
    (data?.paused?'PAUSED · ':'')+'<span id="clock">'+(data?.asOf?stamp(data.asOf)+' UTC':'—')+'</span> · paper only · <a href="/landing">Landing</a>';
  document.querySelector('.account .label').textContent='Normal futures equity · USD';
  $('multiple').nextSibling.textContent=' from '+dollars(data?.policy?.initial||10000)+' · ';
  $('trades').nextSibling.textContent=' closed · ';
  $('wins').nextSibling.textContent=' / ';
  $('pairs').previousElementSibling.textContent='Perp pairs';$('signals').previousElementSibling.textContent='24h turnover';
  $('passed').previousElementSibling.textContent='Ready';$('blocked').previousElementSibling.textContent='Filtered';
  $('consensus').previousElementSibling.textContent='Top score';
  $('pairs').textContent=evaluated.length||'—';
  $('signals').textContent=market?usdValue(market.quoteVolume24h):'—';
  $('passed').textContent=evaluated.filter(row=>row.side!=='WAIT').length;
  $('blocked').textContent=evaluated.filter(row=>row.status==='BLOCK').length;
  $('consensus').textContent=signal?Math.max(signal.longScore,signal.shortScore)+'/10':'—';
  $('balance').textContent=dollars(eq);$('balance').className=eq<(data?.policy?.initial||10000)?'red':'green';
  $('balance').title='Balance '+dollars(data?.book?.balance||10000)+' · '+positions.length+' open · fees '+((data?.policy?.feeRate||.0005)*100).toFixed(3)+'%/side';
  $('trades').textContent=closed;$('wins').textContent=(data?.book?.wins||0)+'W';$('losses').textContent=(data?.book?.losses||0)+'L';
  $('multiple').textContent=$('growth').textContent=(eq/(data?.policy?.initial||10000)).toFixed(2)+'×';
  $('rate').textContent=closed?Math.round((data.book.wins/closed)*100)+'%':'—';
  $('best').textContent=data?.book?.best?signed(data.book.best):'—';
  $('action').textContent=data?.type||'WAIT';$('action').dataset.type=data?.type||'WAIT';
  $('symbol').replaceChildren(normalPairBadge(symbol));
  reasonButton.textContent=data?.error?'Feed error · '+data.error:signal?Math.max(signal.longScore,signal.shortScore)+'/10 · '+signal.reason:'Waiting for market data';
  reasonButton.title=data?.error||'Open the ten Normal Futures indicator checks';
  reasonButton.onclick=()=>openNormalDetails('Pools');
  $('empty').hidden=!!position;$('open').hidden=!position;
  $('open').parentNode.classList.toggle('active',!!position);
  $('open').parentNode.classList.add('normal');
  $('empty').replaceChildren(node('span',data?.error?'feed unavailable':'flat'),
    node('small',data?.error||data?.reason||'Waiting for 10/10 on a 6h close'));
  const positionHeading=document.querySelector('.position h3'),positionLink=positionHeading.querySelector('button');
  if (positionLink) positionLink.textContent=positions.length+' / '+(data?.policy?.maxOpen||4)+' open · 2×';
  else positionHeading.textContent=positions.length+' / '+(data?.policy?.maxOpen||4)+' open · 2×';
  $('open').parentNode.title=position?position.side+' · '+position.symbol+' · stop '+usdValue(position.stopPrice):'';
  inventory.hidden=true;
  $('size').previousSibling.textContent='notional / margin ';
  if (position) {
    const metrics=data?.positionMetrics?.[position.symbol];
    $('held').replaceChildren(normalPairBadge(position.symbol));$('entry').textContent=priceText(position.entryPrice);
    $('size').textContent=metrics?usdValue(metrics.notional)+' / '+usdValue(metrics.margin)+' · '+metrics.leverage+'×':'—';
    $('pnl').textContent=metrics?signed(metrics.netCents)+' · '+pct(metrics.roiPct)+' ROI':'—';
    $('pnl').className=metrics&&metrics.netCents>=0?'green':'red';
    $('progress').style.width=Math.max(0,Math.min(100,50+(metrics?.roiPct||0)))+'%';
  }
  const marketPair=normalPairBadge(symbol);$('marketPair').replaceChildren(marketPair);
  document.querySelector('.chartHead > span').textContent='5m · Binance PERP';
  $('chart').title='5m Binance USDⓈ-M candles, the last one still forming · market data only';
  $('last').textContent=market&&Number.isFinite(market.markPrice)?priceText(market.markPrice):'—';
  const prior=signal?.bars?.at(-2),last=signal?.bars?.at(-1);
  const change=prior&&last?(last.price/prior.price-1)*100:0;
  $('change').textContent=prior?pct(change)+' 5m':'';$('change').className=change>=0?'green':'red';
  $('status').textContent=stale?'STALE':position?.side||'FLAT';
  $('status').classList.toggle('long',position?.side==='LONG');$('status').classList.toggle('short',position?.side==='SHORT');
  if (bars.length>1) {
    const levels=position?[[1,'ENTRY','#dacfd5'],[position.stopPrice/position.entryPrice,'SL','#ff4569']]:[];
    const rows=(data?.trades||[]).filter(row=>row.symbol===symbol).map(row=>[
      Math.floor((row.time||0)/60_000),row.type,
      symbol,row.pnl||0]);
    chart(bars,{live:true,type:data?.type||'WAIT',levels,holding:!!position,
      trade:{coin:symbol,entry:position?.entryPrice||last.price},rows},0,pointer);
  } else {
    const ctx=$('chart').getContext('2d');ctx.clearRect(0,0,$('chart').width,$('chart').height);
  }
  step={live:true,type:data?.type||'WAIT',index:0,tokens,coin:tokenIndex,
    consensus:signal?Math.max(signal.longScore,signal.shortScore)*10:0,holding:!!position,
    warriors:normalWarriorsFor(signal)};
  $('agent').parentNode.style.setProperty('--signal',normalWarriors[0][1]);
  $('agent').textContent=indicatorRows[0]?.label||'BINANCE';
  $('message').textContent=indicatorRows[0]?
    (indicatorRows[0].long?'Long pass · ':'Long · ')+(indicatorRows[0].short?'Short pass':'Short · '):
    data?.error||'Waiting for public futures data';
  $('feed').replaceChildren();
  const feed=[...(data?.trades||[]).slice(0,7)];
  if (!feed.length) $('feed').append(node('li','No normal paper executions yet. The feed uses public data only.','placeholder'));
  for (const trade of feed) {
    const li=node('li');li.dataset.type=trade.type;
    const line=node('div',null,'line');
    line.append(node('time',stamp(trade.time)),node('span',trade.type,'tag'),normalPairBadge(trade.symbol),
      node('span',trade.pnl==null?'score '+(trade.score||'—')+'/10':signed(trade.pnl),'result'));
    li.append(line,node('div','↳ '+trade.reason,'detail'));$('feed').append(li);
  }
  $('count').textContent=(data?.source||'Binance public feed')+(data?.scanning?' · scanning':'');
  $('toggle').disabled=normalPending||!data;
  $('toggle').lastElementChild.textContent=normalPending?'updating':data?.paused?'resume paper':'pause paper';
  $('toggle').setAttribute('aria-pressed',String(!!data?.paused));
  draw(performance.now());
}

function setMarketMode(mode) {
  if (mode==='solana'&&!solScanEnabled) return;
  if (mode !== 'solana' && mode !== 'normal') return;
  marketMode = mode;
  lastScan=performance.now();
  for (const b of document.querySelectorAll('#marketSwitch button')) {
    const active = b.dataset.market === mode;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  }
  if (mode === 'normal') {
    renderNormalDesk();
    refreshNormal();
    return;
  }
  document.querySelector('.session').innerHTML = '<i></i><strong id="health">CONNECTING</strong> · Solana · <span id="clock">—</span> · GeckoTerminal · <a href="/landing">Landing</a>';
  document.querySelector('.account .label').textContent='Paper equity · USD';
  $('open').parentNode.classList.remove('normal');$('status').classList.remove('short');
  $('size').previousSibling.textContent='stop ';
  reasonButton.onclick=()=>openDetails(reasonButton.dataset.panel || 'Pools');
  $('pairs').previousElementSibling.textContent='SOL pools';
  $('signals').previousElementSibling.textContent='5m volume';
  $('consensus').previousElementSibling.textContent='Pool score';
  if (state) render();
}

for (const b of document.querySelectorAll('#marketSwitch button')) {
  b.onclick = () => setMarketMode(b.dataset.market);
}

function draw(now) {
  const agent=Math.floor(now/2600)%10;
  if (marketMode==='normal') {
    const [name,color,signal]=(step?.warriors||normalWarriors)[agent];
    $('agent').parentNode.style.setProperty('--signal',color);
    $('agent').textContent=name;
    $('message').textContent=signal;
    if (step) wheel(step,reduced.matches?0:now/1000,(now-lastScan)/1000,agent);
    return;
  }
  const check=step?.tokens[step.coin]?.checks[agent];
  $('agent').parentNode.style.setProperty('--signal',agents[agent][1]);
  $('agent').textContent=check?.label || 'SOLANA';
  $('message').textContent=check ? check.value+(check.pass?' · OK':' · FAIL') : 'No quote';
  if (step) wheel(step,reduced.matches?0:now/1000,(now-lastScan)/1000,agent);
}
function animate(now) {
  if (now-lastPaint>=(reduced.matches?1000:33) && !dialog.open && (!down || marketMode==='normal') && step) {
    draw(now);
    lastPaint=now;
  }
  requestAnimationFrame(animate);
}
function layout() {
  root.classList.toggle('portrait',original || narrow.matches);
  $('aspect').disabled=narrow.matches;
  $('aspect').setAttribute('aria-pressed',String(original || narrow.matches));
  wheel=createWheel($('wheel'));
  chart=createChart($('chart'));
  pointer=null;
  if (marketMode==='normal') renderNormalDesk();
  else if (state) render();
}

async function refresh(action) {
  if (marketMode==='normal') return refreshNormal(action);
  if (pending) return;
  pending=true;
  const change=action==='pause' || action==='resume';
  if (change) $('toggle').disabled=true;
  let next;
  try {
    const res=await fetch('/api/'+(change?action:'state'),{
      method:change?'POST':'GET',headers:{'X-Nova':'paper'},signal:AbortSignal.timeout(4500)
    });
    if (!res.ok) throw Error(res.status);
    next=await res.json();
    down=false;
  } catch {
    down=true;
  } finally {
    pending=false;
    const enriched=latestDesk?.risk?.pending && next?.risk?.at===latestDesk.risk.at && !next.risk.pending;
    if (next && (enriched || next.asOf!==state?.asOf || next.paused!==state?.paused || next.error!==state?.error)) {
      latestDesk=next;
      if (!next.book.positions.some(p=>p.id===selectedMarket)) selectedMarket=null;
      state=activeMarket(next);
      lastScan=performance.now();
      if (marketMode==='solana') render();
      if (dialog.open && dialog.querySelector('.awaiting-risk') && next.risk) openDetails('Risk');
      if (dialog.open && dialog.querySelector('.awaiting-pulse') && next.risk) openDetails('Pulse');
      if (enriched && dialog.open && Number($('riskRefresh')?.dataset.time)===next.asOf) {
        const idx=[...dialog.querySelectorAll('.risk-tiles button')].findIndex(b=>b.getAttribute('aria-pressed')==='true');
        openDetails('Risk');
        dialog.querySelectorAll('.risk-tiles button')[idx]?.click();
      }
    }
    if (marketMode==='solana') health();
  }
}
async function refreshNormal(action) {
  if (normalPending) return;
  normalPending=true;
  if (action) $('toggle').disabled=true;
  try {
    const change=action==='pause'||action==='resume';
    const res=await fetch('/api/normal'+(change?'/'+action:''),{
      method:change?'POST':'GET',headers:{'X-Nova':'paper'},signal:AbortSignal.timeout(6000)
    });
    if (!res.ok) throw Error('HTTP '+res.status);
    normalState=await res.json();
  } catch (error) {
    normalState={...(normalState||{}),asOf:normalState?.asOf||0,error:'Normal feed unavailable · '+error.message,
      reason:'Waiting for Binance public data',markets:normalState?.markets||[],evaluated:normalState?.evaluated||[],
      trades:normalState?.trades||[],book:normalState?.book||{balance:10000,wins:0,losses:0,best:0,positions:[]},equity:normalState?.equity||10000};
  } finally {
    normalPending=false;
    if (marketMode==='normal') {renderNormalDesk();refreshVisibleGrid();}
  }
}
$('toggle').onclick=()=>marketMode==='normal'
  ? refreshNormal(normalState?.paused?'resume':'pause')
  : refresh(state.paused?'resume':'pause');
$('aspect').onclick=()=>{original=!original;layout()};
document.addEventListener('keydown',e=>{
  if (!dialog.open && e.code==='KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey) $('aspect').click();
});
$('chart').onpointermove=e=>{pointer={x:e.offsetX};if(marketMode==='normal') renderNormalDesk();else if(state) graph()};
$('chart').onpointerleave=()=>{pointer=null;if(marketMode==='normal') renderNormalDesk();else if(state) graph()};
window.addEventListener('resize',layout);
layout();
if (marketMode==='normal') setMarketMode('normal');
else refresh();
setInterval(refresh,3000);
requestAnimationFrame(animate);
