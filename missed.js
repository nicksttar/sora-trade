'use strict';

function labView(panel,k) {
  const tabs=node('div',null,'lab-tabs');
  const results=node('button','Results');
  const missed=node('button','Missed moves');
  const exit=node('button','Exit replay');
  const area=node('div');
  tabs.append(results,exit,missed);
  panel.querySelector('.modal-head button').before(tabs);
  panel.append(area);
  function open(which,opened) {
    for (const b of tabs.children) b.setAttribute('aria-pressed',String(b===which));
    area.replaceChildren();
    dialog.scrollTop=0;
    if (which===missed) missedView(area);
    else if (which===results) resultsView(area,k,id=>open(exit,id));
    else replayView(area,k,opened);
  }
  results.onclick=()=>open(results);
  missed.onclick=()=>open(missed);
  exit.onclick=()=>open(exit);
  open(results);
}

function missedView(container) {
  const box=node('div',null,'missed');
  container.append(box);
  const toolbar=node('div',null,'watch-filters');
  const kind=node('select'),cause=node('select'),search=node('input'),reload=node('button','Refresh');
  kind.setAttribute('aria-label','Decision type');
  cause.setAttribute('aria-label','Decision reason');
  search.setAttribute('aria-label','Search by symbol or mint');
  search.type='search';
  search.placeholder='Symbol or mint';
  for (const [label,value] of [['All decisions',''],['Skipped','SKIP'],['After sale','SOLD']]) kind.append(new Option(label,value));
  cause.append(new Option('All reasons',''));
  toolbar.append(kind,cause,search,reload);
  const cards=node('div',null,'watch-cards');
  const stats=node('div',null,'watch-stats');
  const list=node('div'),footer=node('div',null,'lab-bar watch-pages');
  const reasons=node('details',null,'risk-rules watch-reasons');
  const table=node('div');
  reasons.append(node('summary','Breakdown by first reason'),table);
  const explain=node('details',null,'risk-rules');
  explain.append(node('summary','How missed moves are counted'),
    node('p','Track a mint for 24 hours after the first skip or full exit, ending early on a new buy. A skip uses the pool price when first passed over. Sold uses the final sale price, including stops. Partial sales stay in Exit replay.'),
    node('p','Cards count distinct mints. A 10× mint also counts toward 5× and 2×. Rows show individual decisions. The reason selector shows 2× mints / total mints for each reason.'),
    node('p','Prices come from the same pool on GeckoTerminal and DEX Screener. Historical sales can include highs of complete five-minute candles. Gaps may hide peaks. A price touch does not guarantee a fill or imply lost profit.'),
    node('p','Single wallet ≥45% means one address accounted for at least 45% of sampled USD turnover, buys and sells combined. It does not measure token ownership.'));
  box.append(toolbar,cards,stats,reasons,list,footer,explain);
  let page=0,threshold=0,version=0,delay,sort='peak';
  const time=t=>new Date(t).toISOString().slice(5,16).replace('T',' ');
  function formatMultiple(peak,base) {
    const m=peak/base;
    for (const n of [2,5,10]) if (m<n && m>=n-.005) return '<'+n+'×';
    return m.toFixed(2)+'×';
  }
  function entry(r,now) {
    const row=node('details',null,'watch-row');
    const line=node('summary',null,'watch-grid');
    const multiple=r.peak==null?'—':formatMultiple(r.peak,r.base);
    const reason=node('span',r.reason);
    reason.title=r.reason;
    line.append(node('b',r.name),node('span',r.kind==='SOLD'?'Sold':'Skip',r.kind==='SOLD'?'lab-blue':'orange'),
      node('time',time(r.started)),node('strong',multiple,r.peak>=2*r.base?'green':''),
      reason);
    const info=node('div',null,'watch-detail');
    const ref=r.kind==='SOLD'?'Sale':'Skip';
    info.append(node('b',r.info.origin+' · '+r.reason),
      node('p',ref+' $'+priceText(r.base)+' · '+time(r.started)+' UTC · '+
        (r.until>now?'Watching until ':r.until-r.started<86400000?'Bought again ':'Ended ')+time(r.until)+' UTC'));
    if (r.peak!=null) info.append(node('p','Peak $'+priceText(r.peak)+' · '+multiple+' · '+
      (r.source==='Gecko 5m high'?'Bar starting ':'')+time(r.peakAt)+' UTC · '+r.source),
      node('p',r.samples+' price checks · Last '+time(r.lastSeen)+' UTC'));
    else info.append(node('p',r.until>now?'Awaiting a price from the same pool.':'No later price observed for this window.'));
    if (r.backfill && (r.backfill!==r.until || r.backfill<=now)) info.append(node('p','Historical candles pending.'));
    if (r.info.total!=null) info.append(node('p','Closed paper P&L '+signed(r.info.total)));
    if (r.info.score!=null) info.append(node('p','Pool score '+r.info.score+'/10 · Pulse '+pulseScore({score:r.info.pulse})));
    if (r.info.leader) {
      const sender=node('p','Top sender · '+share(r.info.top1)+' of '+usdValue(r.info.volume)+' turnover · ');
      sender.append(addressLink(r.info.leader));
      info.append(sender);
    }
    const links=node('div','Mint · ');
    const pair=node('a','Pool ↗');
    pair.href='https://www.geckoterminal.com/solana/pools/'+r.id;
    pair.target='_blank';
    pair.rel='noopener noreferrer';
    links.append(addressLink(r.mint),' · ',pair);
    info.append(links);
    row.append(line,info);
    return row;
  }

  function draw(data) {
    page=data.page;
    const s=data.summary;
    const choice=cause.value;
    cause.replaceChildren(new Option('All reasons',''));
    for (const c of data.causes) cause.append(new Option(c.cause+' · '+c.doubled+'/'+c.total,c.cause));
    cause.value=choice;
    cards.replaceChildren();
    for (const n of [0,2,5,10]) {
      const item=node('button');
      item.setAttribute('aria-pressed',String(threshold===n));
      item.append(node('span',n?'≥ '+n+'×':'Mints'),node('strong',n?s['x'+n]:s.total));
      item.onclick=()=>{threshold=n;reasons.open=false;page=0;load()};
      cards.append(item);
    }
    stats.textContent=s.sampled+' / '+s.total+' with later prices · '+s.active+' tracking'+
      (s.pending?' · '+s.pending+' awaiting candles':'')+' · '+stamp(data.asOf)+' UTC';
    if (data.warning) stats.append(node('div',data.warning+' · retry pending','orange'));
    const labels=node('div',null,'cause-grid col-label');
    for (const label of ['First reason','Priced / all','≥2×','≥5×','≥10×']) labels.append(node('span',label));
    table.replaceChildren(labels);
    for (const c of data.causes) {
      const filter=node('button',null,'cause-grid');
      filter.append(node('span',c.cause),node('span',c.sampled+' / '+c.total));
      for (const value of [c.doubled,c.x5,c.x10]) filter.append(node('b',value,value?'green':'col-label'));
      filter.onclick=()=>{cause.value=c.cause;page=0;reasons.open=false;load()};
      table.append(filter);
    }
    table.append(node('p','All reasons for this decision type and search. Select a row to filter the decisions.'));
    const head=node('div',null,'watch-grid col-label');
    const sortButton=(label,key)=>{
      const b=node('button',label+(sort===key?' ↓':''));
      b.title=key==='peak'?'Highest observed multiple first':'Newest decisions first';
      b.setAttribute('aria-pressed',String(sort===key));
      b.onclick=()=>{sort=key;page=0;load()};
      return b;
    };
    head.append(node('span','Token'),node('span','Type'),sortButton('Start UTC','recent'),
      sortButton('Peak','peak'),node('span','First reason'));
    list.replaceChildren(head);
    if (!data.rows.length) list.append(node('p',threshold?'No observed peaks at this threshold.':'No matching decisions yet.'));
    for (const item of data.rows) list.append(entry(item,data.asOf));
    const prev=node('button','‹ Prev'),next=node('button','Next ›');
    prev.disabled=page===0;
    next.disabled=page+1>=data.pages;
    prev.onclick=()=>{page--;load()};
    next.onclick=()=>{page++;load()};
    footer.replaceChildren(prev,node('span',data.count+(data.count===1?' decision':' decisions')+' · '+(page+1)+' / '+data.pages),next);
  }

  async function load() {
    clearTimeout(delay);
    const id=++version;
    const q=new URLSearchParams({kind:kind.value,cause:cause.value,search:search.value.trim(),threshold,page,sort});
    reload.disabled=true;
    try {
      const res=await fetch('/api/missed?'+q,{signal:AbortSignal.timeout(6000)});
      if (!res.ok) throw Error();
      const data=await res.json();
      if (id===version && box.isConnected) draw(data);
    } catch {
      if (id===version) stats.textContent='Snapshot unavailable · refresh to retry';
    } finally { if (id===version) reload.disabled=false }
  }
  kind.onchange=()=>{cause.value='';page=0;load()};
  cause.onchange=()=>{reasons.open=false;page=0;load()};
  search.oninput=()=>{clearTimeout(delay);cause.value='';page=0;delay=setTimeout(load,250)};
  reload.onclick=load;
  load();
}
