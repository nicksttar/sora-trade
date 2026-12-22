'use strict';
const $ = id=>document.getElementById(id);
const root = document.documentElement;
const narrow = matchMedia('(max-aspect-ratio: 1/1)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let state, wheel, chart, step, pointer;
let original = false, down = false, pending = false, lastPaint = 0, lastScan = 0;
let marketMode = 'solana';
let normalBarsCache = null;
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
document.querySelector('.session').innerHTML = '<i></i><strong id="health">CONNECTING</strong> · Solana · <span id="clock">—</span> · GeckoTerminal · <a href="/landing">Landing</a>';
document.querySelector('.account .label').textContent='Paper equity · USD';
$('wheelTitle').textContent='Wheel · 10 checks';
$('wheel').setAttribute('aria-label','Screened Solana pools. Percentages show five-minute price changes.');
document.querySelector('.market').setAttribute('aria-label','GeckoTerminal USD chart');
document.querySelector('.chartHead > span').textContent='1m · USD';
document.querySelector('.logHead h2').textContent='$ tail -f paper.log';
$('signals').previousElementSibling.textContent='5m volume';
$('consensus').previousElementSibling.textContent='Pool score';
$('pairs').previousElementSibling.textContent='SOL pools';
$('passed').previousElementSibling.textContent='Shortlist';
$('blocked').previousElementSibling.textContent='Filtered';
$('size').previousSibling.textContent='stop ';
$('agent').previousElementSibling.textContent='Checking';
$('toggle').title='Pause or resume all virtual orders. Prices still update.';
$('toggle').lastElementChild.textContent='connecting';
$('toggle').disabled=true;
const tools=node('nav',null,'tools');
const dialog = node('dialog');
dialog.id='analysis';
document.body.append(dialog);
document.querySelector('.brand').after(tools);
for (const label of ['Pools','Pulse','Risk','Lab','History']) {
  const button = node('button',label);
  if (label==='Pulse') button.id='pulseButton';
  if (label==='Risk') button.id='riskButton';
  button.onclick=()=>openDetails(label);
  tools.append(button);
}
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
      ['RUN','TAIL'].includes(plan.stage)?'Stake recovered. The trailing stop now manages the remaining units.':
      'Dynamic · '+(plan.review || flowText(plan.flow))+
        (plan.stage==='START'?' · Next review '+stamp(plan.deadline)+' UTC':' · Monitoring demand after trim')));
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
    node('p','Ready requires '+k.required+' of 3 votes and ≥ '+share(k.buyShare)+' buy volume. Contract, pool, risk, cooldown and quote checks still apply. The score counts conditions and does not forecast a return.'));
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
  tile('Volume',p.acceleration.toFixed(2)+'×',v.volume,'Target ≥ '+k.acceleration+'×');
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
    node('p','Paper only · Each new entry uses '+k.allocation*100+'% of free cash. One position per mint. Times in UTC.'));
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
    panel.append(node('p','Shortlist requires 8/10, all required checks (*), mint and applicable LP checks, and no cooldown. Entry also needs Risk, Pulse and a fresh swap.'));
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
          signal.status+' · '+signal.reason:'Wallets & volume · Not sampled'));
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
    panel.append(node('p','Paper only · '+k.allocation*100+'% of free cash per entry · '+k.friction*100+
      '% assumed costs per side · Re-entry cooldown 30 min. Lab compares Dynamic, 15 min and 45 min on new entries. Stops use sampled prices, with no guaranteed fill.'));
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
  if (rule?.label==='MOMENTUM') return '5m '+pct(pool.change)+(pool.change>30?' > +30%':' ≤ 0%');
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

function renderNormalDesk() {
  const lead = normalCoins[0];
  const nowMin = Math.floor(Date.now()/60000);
  if (!normalBarsCache) normalBarsCache = buildNormalBars(lead.entry, nowMin, 47);
  const bars = normalBarsCache;
  const last = bars.at(-1);
  const sl = +(lead.entry * .976).toFixed(2);
  const tp = +(lead.entry * 1.045).toFixed(2);

  document.querySelector('.session').innerHTML = '<i></i><strong id="health">NORMAL</strong> · Spot &amp; Perps · <span id="clock">'+stamp(Date.now())+' UTC</span> · Preview · <a href="/landing">Landing</a>';
  $('pairs').previousElementSibling.textContent='USDT pairs';
  $('signals').previousElementSibling.textContent='24h volume';
  $('consensus').previousElementSibling.textContent='Market score';
  $('pairs').textContent = '148';
  $('signals').textContent = '$1.8B';
  $('passed').textContent = '18';
  $('blocked').textContent = '6';
  $('consensus').textContent = '8.6/10';
  $('action').textContent = 'BUY';
  $('action').dataset.type = 'BUY';
  $('symbol').replaceChildren(badge({id:lead.id,name:lead.name,color:lead.color,mint:'Spot & Perps'}));
  reasonButton.textContent = 'CVD rising · VWAP reclaim';
  reasonButton.title = 'Normal Market Preview · Switch back to SOL SCAN for live paper orders';
  $('empty').hidden = true;
  $('open').hidden = false;
  $('open').parentNode.classList.add('active');
  $('held').replaceChildren(badge({id:lead.id,name:lead.name,color:lead.color,mint:'BTC/USDT'}));
  $('entry').textContent = priceText(lead.entry);
  $('size').textContent = priceText(sl);
  const gain = (last.price/lead.entry-1)*100;
  $('pnl').textContent = pct(gain);
  $('pnl').className = gain>=0?'green':'red';
  $('progress').style.width = '64%';
  const mp = badge({id:lead.id,name:lead.name,color:lead.color,mint:'BTC/USDT'});
  mp.lastChild.textContent = lead.name+'/USDT';
  $('marketPair').replaceChildren(mp);
  document.querySelector('.chartHead > span').textContent = '1m · SPOT/PERP';
  $('last').textContent = priceText(last.price);
  $('change').textContent = pct((last.price/bars.at(-2).price-1)*100)+' 1m';
  $('change').className = last.price>=bars.at(-2).price?'green':'red';
  $('status').textContent = 'HOLDING';
  $('status').classList.add('long');

  const levels = [[1,'ENTRY','#dacfd5'],[sl/lead.entry,'SL','#ff4569'],[tp/lead.entry,'TP','#abf6ae']];
  chart(bars,{live:true,levels,holding:true,trade:{coin:lead.id,entry:lead.entry},rows:[[nowMin-12,'BUY',lead.id,0]]},0,pointer);

  const feedRows = [
    ['BUY', 'BTC', 'CVD rising · VWAP reclaim · SL −2.4%', 'size 15%'],
    ['PARTIAL', 'SOL', 'TRIM +4.5% · stop to breakeven', '+$4.12'],
    ['HOLD', 'ETH', 'OI delta +3.8% · funding neutral', '+2.14%'],
    ['BLOCK', 'AVAX', 'Funding +0.06% · crowded long', 'skip'],
    ['HOLD', 'SUI', '4h bull div · depth $4.2M ok', '8.4/10']
  ];
  $('count').textContent = 'preview';
  $('feed').replaceChildren(...feedRows.map(([type, sym, note, res])=>{
    const c = normalCoins.find(x=>x.name===sym) || lead;
    const li = node('li');
    li.dataset.type = type;
    const line = node('div',null,'line');
    line.append(node('time',stamp(Date.now()).slice(0,5)), node('span',type,'tag'), badge({id:c.id,name:c.name,color:c.color,mint:sym+'/USDT'}), node('span',res,'result'));
    li.append(line, node('div','↳ '+note,'detail'));
    return li;
  }));

  step = {live:true,type:'BUY',index:1,tokens:normalCoins,coin:0,consensus:86,holding:true,warriors:normalWarriors};
  draw(performance.now());
}

function setMarketMode(mode) {
  if (mode !== 'solana' && mode !== 'normal') return;
  marketMode = mode;
  for (const b of document.querySelectorAll('#marketSwitch button')) {
    const active = b.dataset.market === mode;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  }
  if (mode === 'normal') {
    renderNormalDesk();
    return;
  }
  document.querySelector('.session').innerHTML = '<i></i><strong id="health">CONNECTING</strong> · Solana · <span id="clock">—</span> · GeckoTerminal · <a href="/landing">Landing</a>';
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
    const [name,color,signal]=normalWarriors[agent];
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
$('toggle').onclick=()=>refresh(state.paused?'resume':'pause');
$('aspect').onclick=()=>{original=!original;layout()};
document.addEventListener('keydown',e=>{
  if (!dialog.open && e.code==='KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey) $('aspect').click();
});
$('chart').onpointermove=e=>{pointer={x:e.offsetX};if(marketMode==='normal') renderNormalDesk();else if(state) graph()};
$('chart').onpointerleave=()=>{pointer=null;if(marketMode==='normal') renderNormalDesk();else if(state) graph()};
window.addEventListener('resize',layout);
layout();
refresh();
setInterval(refresh,3000);
requestAnimationFrame(animate);
