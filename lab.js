'use strict';

// All comparisons are prepared by the paper engine. This view only scrubs snapshots.
function drawPath(svg,path,index,key) {
  function shape(tag,attributes,content) {
    const item=document.createElementNS(svg.namespaceURI,tag);
    for (const [k,v] of Object.entries(attributes)) item.setAttribute(k,v);
    if (content) item.textContent=content;
    svg.append(item);
  }
  svg.replaceChildren();
  const max=Math.max(...path.map(q=>q.multiple));
  const min=Math.min(...path.map(q=>Math.min(q.multiple,q[key].stop??1)));
  const pad=Math.max(.08,(max-min)*.09);
  const height=path[0].guarded?115:162;
  svg.setAttribute('viewBox','0 0 730 '+height);
  const x=i=>path.length===1?380:47+i*672/(path.length-1);
  const y=v=>9+(height-18)*(max+pad-v)/(max-min+2*pad);
  const line=(x1,y1,x2,y2,stroke)=>shape('line',{x1,y1,x2,y2,stroke});
  const label=(x,y,text,fill)=>shape('text',{x,y,fill,'font-size':12},text);
  const rawStep=(max-min)/5;
  const scale=10**Math.floor(Math.log10(rawStep));
  const gridStep=[1,2,2.5,5,10].find(s=>s*scale>=rawStep)*scale;
  for (let n=Math.ceil((min-pad)/gridStep);n*gridStep<=max+pad;n++) {
    const v=n*gridStep;
    line(47,y(v),720,y(v),'#2d222d');
    label(3,y(v)+4,v.toFixed(2)+'×','#b7a4b0');
  }
  const route=path.map((q,i)=>x(i)+','+y(q.multiple));
  const draw=(pts,color,width)=>shape('polyline',{points:pts.join(' '),fill:'none',
    stroke:color,'stroke-width':width,'stroke-linejoin':'round'});
  draw(route,'#3b4669',2);
  draw(route.slice(0,index+1),'#87b6ff',2.6);
  let stop='';
  for (let i=0;i<path.length;i++) {
    const q=path[i];
    if (q[key].stop==null) {
      if (stop) stop+=' H'+x(i);
      break;
    }
    stop+=i?' H'+x(i)+' V'+y(q[key].stop):'M'+x(i)+' '+y(q[key].stop);
  }
  shape('path',{d:stop,fill:'none',stroke:'#ff925b','stroke-width':1.7,'stroke-dasharray':'5 4'});
  line(x(index),4,x(index),height-4,'#fdfaff75');
  for (const [i,q] of path.entries()) {
    if (q[key].sold) shape('circle',{cx:x(i),cy:y(q.multiple),r:5,
      fill:q[key].left?'#59df7d':'#ff4169',stroke:'#080609','stroke-width':1.5});
  }
  shape('circle',{cx:x(index),cy:y(path[index].multiple),r:8,fill:'none',stroke:'white','stroke-width':2});
}

const exitNames={dynamic:'Dynamic',timer15:'15 min',timer45:'45 min',runner:'Runner',legacy:'Previous',guarded:'LP exit · sim'};
const triple=['dynamic','timer15','timer45'];
const duration=ms=>ms<60000?Math.round(ms/1000)+'s':(ms/60000).toFixed(1)+'m';
const labDate=t=>new Date(t).toISOString().slice(5,16).replace('T',' ');

function flowText(flow) {
  if (!flow) return 'Price only';
  if (flow.guard?.alert) return flow.guard.alert+' · Detected '+stamp(flow.guard.detected)+' UTC';
  const label={growth:'Demand rising',support:'Large buyers',selling:'Large sellers',
    fading:'Demand fading',neutral:'No support',unknown:'Pulse unavailable'}[flow.kind];
  return label+(flow.acceleration==null?'':' · Volume '+flow.acceleration.toFixed(2)+'× · '+
    flow.fresh+' new buyers · Buys '+share(flow.buyShare)+' · Large net '+netFlow(flow.leaderNet));
}

function labRules(k) {
  const box=node('details',null,'risk-rules');
  box.append(node('summary','Exit rules & assumptions'),
    node('p','PumpSwap LP guard applies to all three plans. A drop of ≥20% from peak pool LP supply or ≥20% unburned LP triggers an exit on a verified later swap. A depleted reserve cannot fill an order. External locks can cause false positives.'),
    node('p','Dynamic runs on the paper account. EARLY_SNIPE_LITE uses a half-size slot; MOMENTUM_CONT uses the base slot. SHADOW_ENTRY observations are recorded separately and do not change cash, executions or W/L totals.'),
    node('p','START uses a −12% stop for EARLY_SNIPE_LITE and −8% for MOMENTUM_CONT. A single weak Pulse and elapsed time do not close a Dynamic position. Before DERISK, exits come from the stop, LP guard, or confirmed large-seller BLOCK with a ≥20% reserve drop.'),
    node('p','15 min and 45 min are comparisons only. If a plan is still in START at its deadline, it closes there; after DERISK the tail has no timer. These variants never affect the balance.'),
    node('p','DERISK begins at 1.8× and sells enough to recover the initial stake plus modeled entry cost. The remaining stop moves to at least break-even. TAIL begins at 2.2× and follows the peak by 25% through 4× and 30% above 4×.'),
    node('p','Net P&L includes '+k.friction*100+'% modeled costs per side. Unclosed units are marked net of selling costs. No price impact. Worst drawdown measures the largest drop from peak trade value, including returned cash.'),
    node('p','Missed 2× / 5× / 10× counts entries that first reached the multiple of the entry price after a plan fully exited, through the last plan’s exit. Missed moves separately tracks prices for 24h from a skip or sale.'),
    node('p','Snapshots use observed swaps. Gaps can hide peaks and delay exits. The archived LP exit is a separate reconstruction. Examples and archives never enter Results.'));
  return box;
}

async function labData() {
  const res=await fetch('/api/lab',{signal:AbortSignal.timeout(6000)});
  if (!res.ok) throw Error();
  return res.json();
}

function resultsView(panel,k,replay) {
  const box=node('div',null,'lab compare');
  panel.append(box);
  const title=node('div',null,'lab-bar');
  const status=node('b','Loading matched entries…');
  const refresh=node('button','Refresh','lab-refresh');
  title.append(status,refresh);
  const grid=node('div',null,'scoreboard');
  const detail=node('div',null,'trial-list');
  const shadows=node('section',null,'shadow-entries');
  const note=node('p','Dynamic trades on paper. Totals include only entries closed by all three plans.');
  const study=node('button',null,'lab-refresh');
  study.hidden=true;
  box.append(title,grid,note,study,shadows,detail,labRules(k));
  function display({summary,recorded,shadowCases=[]}) {
    shadows.replaceChildren(node('b','Shadow entries · '+shadowCases.length),
      node('p','No paper fill or W/L count. Soft price mismatches and selected EARLY_SNIPE_LITE age / volume misses are kept here.'));
    for (const item of shadowCases.slice(0,12)) {
      const row=node('div',null,'shadow-entry');
      const when=new Date(item.time).toISOString().slice(0,19).replace('T',' ')+' UTC';
      row.append(node('b',item.name+' · '+item.contour),node('small',when),
        node('span',item.reason,'orange'));
      if (item.deviation!=null) row.append(node('small','Swap / pool price mismatch · '+share(item.deviation)));
      shadows.append(row);
    }
    const example=recorded.find(r=>r.incident);
    study.hidden=!example;
    if (example) {
      study.textContent='LP guard · '+example.name+' · '+share(example.incident.drop)+' withdrawn · Replay →';
      study.onclick=()=>replay(example.opened);
    }
    const {open,closed,scores}=summary;
    status.textContent=closed+' completed · '+open+' in progress';
    grid.replaceChildren();
    function metric(label,format,cls='') {
      const row=node('div',null,'score-line '+cls);
      row.append(node('span',label));
      for (const key of triple) {
        const s=scores[key];
        const value=closed || cls==='score-head'?format(s,key):'—';
        const color=cls==='score-net' && closed?s.net<0?'red':'green':'';
        row.append(node('b',value,color));
      }
      grid.append(row);
    }
    metric('Matched entries',(_,key)=>exitNames[key],'score-head');
    metric('Net P&L',s=>signed(s.net),'score-net');
    metric('Win rate',s=>share(s.wins/closed));
    metric('Worst drawdown',s=>share(s.drawdown));
    metric('Avg. time held',s=>duration(s.held/closed));
    metric('Missed 2× / 5× / 10×',s=>[s.x2,s.x5,s.x10].join(' / '));
    const entries=recorded.filter(r=>!r.archive);
    detail.replaceChildren();
    if (!entries.length) {
      const demo=node('button','Replay example →','lab-refresh');
      demo.onclick=()=>replay('demo');
      const current=recorded.find(r=>r.archive && r.open && !r.warning);
      detail.append(node('b','Waiting for the first Dynamic entry'),
        node('p',(current?current.name+' keeps its original exit plan. ':'')+
          'New paper buys automatically start all three plans. Earlier recordings are in Exit replay.'),demo);
      return;
    }
    const label=node('div',null,'trial-row col-label');
    for (const text of ['Recent · UTC','Dynamic','15 min','45 min','Status']) label.append(node('span',text));
    detail.append(label);
    for (const r of entries.slice(0,4)) {
      const line=node('button',null,'trial-row');
      line.title='Replay '+r.name+' · Last price '+labDate(r.last)+' UTC'+(r.warning?' · '+r.warning:'');
      const name=node('b',r.name);
      name.append(node('small',' '+labDate(r.opened)));
      line.append(name);
      const q=r.path.at(-1);
      const stale=r.open && (r.warning || Date.now()-r.last>180000);
      for (const key of triple) {
        const v=q[key],unpriced=r.unpriced && v.left;
        const cell=node('span',unpriced?'Unpriced':signed(v.pnl)+(v.left?'*':''),unpriced?'orange':v.pnl<0?'red':'green');
        cell.title=exitNames[key]+' · '+v.action+' · '+share(v.left)+' left';
        line.append(cell);
      }
      line.append(node('span',stale?'Waiting':r.open?'Open':'Closed',stale?'orange':'lab-blue'));
      line.onclick=()=>replay(r.opened);
      detail.append(line);
    }
    detail.append(node('small','* Includes open units. Select an entry to replay.','col-label'));
  }
  let timer;
  async function load() {
    clearTimeout(timer);
    refresh.disabled=true;
    try {
      const data=await labData();
      if (box.isConnected) display(data);
    } catch { status.textContent='Snapshot unavailable · retry' }
    finally { refresh.disabled=false }
    if (box.isConnected && dialog.open) timer=setTimeout(()=>{if (box.isConnected && dialog.open) load()},30000);
  }
  refresh.onclick=load;
  load();
}

async function replayView(panel,k,opened) {
  const box=node('div','Loading comparison…','lab');
  panel.append(box);
  let data;
  try {
    data=await labData();
  } catch {
    box.textContent='Comparison unavailable · reopen Lab to retry';
    return;
  }
  if (!box.isConnected) return;
  box.replaceChildren();
  const choices=[...data.recorded.filter(r=>!r.archive),...data.examples,...data.recorded.filter(r=>r.archive)];
  const toolbar=node('div',null,'lab-bar');
  const select=node('select');
  select.setAttribute('aria-label','Price path');
  for (const [i,s] of choices.entries()) {
    const title=s.opened?s.name+' · '+new Date(s.opened).toISOString().slice(5,16).replace('T',' ')+' UTC'+(s.unpriced?' · Unpriced':s.open?' · Open':''):s.name;
    select.append(new Option((s.archive?'Archive · ':s.opened?'Paper · ':'Example · ')+title,i));
  }
  if (opened) select.selectedIndex=Math.max(0,choices.findIndex(s=>opened==='demo'?s.name==='Slow start' && !s.opened:s.opened===opened));
  const stake=node('b');
  toolbar.append(select,stake);
  const summary=node('div',null,'lab-bar');
  const current=node('b'), legend=node('span');
  legend.append(node('span','● Price','lab-blue'),node('span',' ┄ Stop','orange'),
    node('span',' ● Trim','green'),node('span',' ● Exit','red'));
  summary.append(current,legend);
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 730 162');
  svg.setAttribute('aria-label','Price, stop and sales for the selected plan');
  svg.setAttribute('role','img');
  const controls=node('div',null,'lab-controls');
  const prev=node('button','‹'),next=node('button','›'),slider=node('input');
  slider.type='range';
  slider.min='0';
  slider.step='1';
  slider.setAttribute('aria-label','Quote');
  prev.setAttribute('aria-label','Previous quote');
  next.setAttribute('aria-label','Next quote');
  controls.append(prev,slider,next);
  const results=node('div',null,'lab-results');
  const note=node('p');
  const source=node('span',null,'lab-blue');
  const help=node('div',null,'lab-bar lab-help');
  help.append(source,labRules(k));
  const study=node('section',null,'lp-study');
  box.append(toolbar,study,summary,svg,controls,results,note,help);
  let key='dynamic';
  const selected=()=>choices[select.selectedIndex];
  function comparison(id,v) {
    const cell=node('button');
    cell.setAttribute('aria-pressed',String(key===id));
    cell.title='Show '+exitNames[id]+' stops and sales';
    cell.onclick=()=>{key=id;renderPoint(+slider.value);results.querySelector('[aria-pressed=true]').focus({preventScroll:true})};
    const heading=node('span',null,'lab-bar');
    const unpriced=selected().unpriced && v.left && +slider.value===selected().path.length-1;
    heading.append(node('b',exitNames[id]),unpriced?node('strong','Unpriced','orange'):
      node('strong',signed(v.pnl),v.pnl>=0?'green':'red'));
    cell.append(heading);
    const row=(name,value)=>{
      const line=node('span',null,'lab-bar');
      line.append(node('span',name),node('b',value));
      cell.append(line);
    };
    row('Units left',share(v.left));
    row('Returned',dollars(v.returned));
    row('Realized',signed(v.realized));
    row('Stop',v.stop==null?'—':v.stop.toFixed(2)+'×');
    row('Max DD',share(v.drawdown));
    row('Held',duration(v.elapsed));
    cell.append(node('span',v.action+(v.sold?' · '+share(v.sold)+' sold':''),'lab-action'));
    return cell;
  }
  function renderPoint(i) {
    const {path}=selected();
    slider.value=String(i);
    const q=path[i];
    const elapsed=Math.round(q.ms/1000);
    const moment='+'+Math.floor(elapsed/60)+'m '+two(elapsed%60)+'s';
    current.textContent=moment+' · '+q.multiple.toFixed(2)+'×';
    slider.setAttribute('aria-valuetext',current.textContent);
    prev.disabled=i===0;
    next.disabled=i===path.length-1;
    drawPath(svg,path,i,key);
    const s=selected();
    const keys=s.incident?['runner','guarded','legacy']:s.archive?['runner','legacy']:triple;
    results.classList.toggle('archive',keys.length===2);
    results.replaceChildren(...keys.map(k=>comparison(k,q[k])));
    source.textContent='Chart · '+exitNames[key];
    note.textContent=s.incident?'Archive · LP exit assumes the original purchase.':s.archive?'Archive · Original Runner vs Previous · Recorded until last quote.':
      (s.opened?'Paper · ':'Example · ')+flowText(q.flow);
    if (s.opened) {
      note.title=(s.pulse?entrySignal(s.pulse)+' · ':'')+'Peak '+s.peak.toFixed(2)+'× · '+s.count+' quotes';
      note.append(node('span',' · '+stamp(s.opened+q.ms)+' UTC'));
      if (s.open && i===path.length-1 && s.warning) note.append(node('span',' · '+s.warning,'orange'));
    }
  }
  function loadPath() {
    const s=selected();
    key=s.incident?'guarded':s.archive?'runner':'dynamic';
    study.hidden=!s.incident;
    study.replaceChildren();
    if (s.incident) {
      const c=s.incident;
      const heading=node('div',null,'lab-bar');
      const show=node('button','Show exit quote','lab-refresh');
      show.onclick=()=>{key='guarded';renderPoint(s.path.findIndex(q=>s.opened+q.ms===c.exit))};
      heading.append(node('b','LP guard · Withdrawal replay','lab-blue'),show);
      const links=node('div',null,'lab-bar');
      const labels=['LP issued','−'+share(c.drop)+' LP','Reserve drained'];
      c.events.forEach((e,i)=>{
        const a=addressLink(e.tx,stamp(e.time)+' '+labels[i]);
        a.title=(e.before?Number(e.before)/1e9+' → ':'')+Number(e.after)/1e9+' SOL · Solscan';
        links.append(a);
      });
      study.append(heading,links,
        node('p','Paper · '+dollars(c.before)+' returned on '+dollars(s.cost)+' staked. New entry filter · '+c.entryStatus+' ('+share(c.entryShare)+' unburned LP).'),
        node('p','Exit only · Alert '+stamp(c.detected)+' → '+stamp(c.exit)+' UTC at '+c.multiple.toFixed(2)+'×. Extra '+dollars(c.extra)+' · Simulated net '+signed(c.net)+'.'),
        node('small','Solana + archived quotes · Waited >'+c.maxLag/1000+'s for uncertain swap times. Balance unchanged.'));
    }
    stake.textContent=dollars(s.cost)+' · Net P&L';
    const end=s.path.length-1;
    slider.max=String(Math.max(1,end));
    slider.disabled=end===0;
    const review=s.path.findIndex(q=>q.dynamic?.action==='Demand rising +5m');
    const recovery=s.path.findIndex(q=>q.dynamic?.stage==='DERISK');
    renderPoint(s.opened?end:review>=0?review:recovery>=0?recovery:end);
  }
  prev.onclick=()=>renderPoint(+slider.value-1);
  next.onclick=()=>renderPoint(+slider.value+1);
  slider.oninput=()=>renderPoint(+slider.value);
  select.onchange=loadPath;
  svg.onclick=e=>{
    const rect=svg.getBoundingClientRect();
    const relative=clamp(((e.clientX-rect.left)/rect.width*730-47)/672);
    renderPoint(Math.round(relative*(selected().path.length-1)));
  };
  loadPath();
}
