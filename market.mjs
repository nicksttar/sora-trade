import {setTimeout as delay} from 'node:timers/promises';
const API = 'https://api.geckoterminal.com/api/v2/networks/solana/';
const SOL = 'So11111111111111111111111111111111111111112';
const address = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const token = rel => rel?.data?.id?.replace(/^solana_/, '');
const numeric = value => value == null || value === '' ? NaN : Number(value);

let nextAt=0, retryAt=0;
async function get(path) {
  const slot = Math.max(Date.now(),nextAt);
  nextAt = slot+2500;
  await delay(Math.max(0,slot-Date.now()));
  if (Date.now()<retryAt) throw Error('API cooldown');
  const res = await fetch(API+path, {
    signal: AbortSignal.timeout(8500), redirect:'error',
    headers: {Accept:'application/json;version=20230203'}
  });
  if (!res.ok) {
    if (res.status===429) {
      const retry=res.headers.get('retry-after');
      const next = Number(retry)>0 ? Date.now()+1000*Number(retry) : Date.parse(retry);
      retryAt=Math.max(Date.now()+60000,next || 0);
    }
    throw Error('GeckoTerminal HTTP '+res.status);
  }
  const updated = Date.parse(res.headers.get('date'));
  if (!Number.isFinite(updated) || Math.abs(Date.now()-updated)>120000) throw Error('Stale HTTP date');
  const body = await res.json();
  if (!body.data) throw Error('Missing market data');
  return body.data;
}

export function poolFrom(row, now) {
  const a = row?.attributes;
  const mint = token(row?.relationships?.base_token);
  const quote = token(row?.relationships?.quote_token);
  if (!address.test(a?.address) || !address.test(mint) || quote !== SOL || mint===SOL) return null;
  const count = a.transactions?.m5;
  const metrics = {
    created:Date.parse(a.pool_created_at), price:numeric(a.base_token_price_usd),
    liquidity:numeric(a.reserve_in_usd), volume:numeric(a.volume_usd?.m5),
    change:numeric(a.price_change_percentage?.m5), buys:numeric(count?.buys),
    sells:numeric(count?.sells), buyers:numeric(count?.buyers)
  };
  if (!Object.values(metrics).every(Number.isFinite) || metrics.created>now || metrics.price<=0 ||
      Math.min(metrics.liquidity,metrics.volume,metrics.buys,metrics.sells,metrics.buyers)<0) return null;
  const name = String(a.name || '').split(' / ')[0].replace(/[^a-zA-Z0-9._-]/g,'').slice(0,12) || mint.slice(0,6);
  const dex=String(row.relationships?.dex?.data?.id || '').slice(0,60);
  return {id:a.address, mint, name, dex, ...metrics};
}

export async function discover(watched, held, round=0, request=get,inventory) {
  // Reserve one of the three calls for swaps in the exact pool we track.
  const paths = [];
  const active=inventory?.positions || (held?[held]:[]);
  const parked=inventory?.parked || [];
  const track=active.map(p=>p.id);
  const extra=parked.length?Array.from({length:Math.min(4,parked.length)},(_,i)=>
    parked[(Math.floor(round/4)*4+i)%parked.length].id):[];
  const ids = [...new Set([...track,...extra,...watched])].filter(id=>address.test(id)).slice(0,18);
  const multi=!!active.length || extra.length && round%4===3;
  if (multi) paths.push('pools/multi/'+ids.join(','));
  if (!active.length || active.length===1 && round%2===1) {
    paths.push(['trending_pools','new_pools?page=8','new_pools?page=5','new_pools?page=1'][round%4]);
  }
  const feeds = await Promise.allSettled(paths.map(request));
  const pools = new Map(), warnings = [];
  const now = Date.now();
  for (const [i, response] of feeds.entries()) {
    if (!Array.isArray(response.value)) {
      warnings.push(paths[i].split('/')[0] + ': '+(response.reason?.message || 'no data'));
      continue;
    }
    for (const row of response.value) {
      const pool = poolFrom(row,now);
      if (pool && (now-pool.created<=86400000 || track.includes(pool.id) || extra.includes(pool.id))) pools.set(pool.id,pool);
    }
  }
  const checked=multi && Array.isArray(feeds[0].value)?ids:[];
  if (!pools.size && !checked.length) throw Error('No current SOL pools · '+warnings.join(', '));
  return {pools:[...pools.values()],warnings,requestChart:paths.length===1,checked};
}

function swapsFor(rows, pool) {
  const swaps=[];
  for (const row of rows) {
    const a=row?.attributes;
    const buy = a?.kind === 'buy';
    if (!buy && a?.kind !== 'sell') continue;
    if ((buy?a.to_token_address:a.from_token_address)!==pool.mint ||
        (buy?a.from_token_address:a.to_token_address)!==SOL) continue;
    const at = Date.parse(a.block_timestamp);
    const price = numeric(buy?a.price_to_in_usd:a.price_from_in_usd);
    const volume=numeric(a.volume_in_usd);
    if (!Number.isFinite(at) || !Number.isFinite(price) || price<=0 || !Number.isFinite(volume) || volume<=0) continue;
    swaps.push({at,price,volume,id:pool.id,mint:pool.mint,
      wallet:a.tx_from_address, hash:a.tx_hash, side:a.kind,
      quantity:numeric(buy?a.to_token_amount:a.from_token_amount)});
  }
  return swaps.sort((a,b)=>b.at-a.at);
}

export function latestSwap(rows,pool) {
  return swapsFor(rows,pool).find(s=>s.volume>=1) || null;
}

export function sampleBars(rows,pool) {
  const minutes=new Map();
  for (const {at,price,volume} of swapsFor(rows,pool).reverse()) {
    const minute=Math.floor(at/60000);
    const bar=minutes.get(minute) || {minute,open:price,high:price,low:price,volume:0};
    bar.high=Math.max(bar.high,price);
    bar.low=Math.min(bar.low,price);
    bar.price=price;
    bar.volume+=volume;
    minutes.set(minute,bar);
  }
  return [...minutes.values()].slice(-47);
}

export function candles(data) {
  const rows = data.attributes.ohlcv_list;
  if (!Array.isArray(rows)) throw Error('Missing OHLCV');
  const unique = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length<6 || !row.every(Number.isFinite)) continue;
    const [ts,open,high,low,price,volume] = row;
    if (ts<=0 || low<=0 || high<Math.max(open,price) || low>Math.min(open,price) || volume<0) continue;
    unique.set(ts,{minute:Math.floor(ts/60), open,high,low,price,volume});
  }
  return [...unique.values()].sort((a,b)=>a.minute-b.minute).slice(-47);
}

// Backfill prices only, never order decisions. One day fits in 288 five-minute bars.
export async function historyBars(id,until,request=get) {
  if (!address.test(id)) throw Error('Invalid pool');
  const data=await request('pools/'+id+'/ohlcv/minute?aggregate=5&limit=300&currency=usd&token=base&before_timestamp='+Math.floor(until/1000));
  const bars=data?.attributes?.ohlcv_list;
  if (!Array.isArray(bars)) throw Error('Missing historical candles');
  const times=new Map();
  for (const row of bars) {
    if (!Array.isArray(row) || row.length<6 || !row.slice(0,6).every(Number.isFinite)) continue;
    const [ts,open,high,low,close,volume]=row;
    if (ts<=0 || ts%300!==0 || low<=0 || high<Math.max(open,close) || low>Math.min(open,close) || volume<=0) continue;
    times.set(ts,{at:ts*1000,high,volume});
  }
  return [...times.values()].sort((a,b)=>a.at-b.at);
}

export async function detail(pool, requestChart=true, request=get) {
  const prefix = 'pools/'+pool.id+'/';
  const [trades,bars] = await Promise.allSettled([
    request(prefix+'trades'),
    requestChart ? request(prefix+'ohlcv/minute?aggregate=1&limit=48&currency=usd').then(candles) : []
  ]);
  const warnings=[trades,bars].flatMap(result=>result.status==='rejected'?[result.reason.message]:[]);
  const rows=Array.isArray(trades.value)?trades.value:[];
  const sampled=!bars.value?.length;
  const swaps=swapsFor(rows,pool);
  return {swaps,swap:swaps.find(s=>s.volume>=1)||null,
    bars:sampled?sampleBars(rows,pool):bars.value,sampled,warnings};
}
