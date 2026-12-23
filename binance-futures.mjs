const API = 'https://fapi.binance.com';

export const futuresSymbols = Object.freeze([
  'BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT',
  'ZECUSDT','HYPEUSDT','NEARUSDT','SUIUSDT','AVAXUSDT','UNIUSDT','AAVEUSDT','LTCUSDT'
]);

const HOUR=3_600_000;
const limitedStatus=new Set([418,429,403]);

async function json(path, fetcher, scan) {
  if (scan.limited) throw scan.limited;
  const response = await fetcher(API + path, {signal:AbortSignal.timeout(8000)});
  if (response.ok) return response.json();
  const error=new Error('Binance '+response.status+' · '+path.split('?')[0]);
  if (limitedStatus.has(response.status)) {
    const seconds=Number(response.headers?.get?.('retry-after'));
    error.retryAt=Date.now()+(seconds>0?seconds:response.status===429?60:300)*1000;
    scan.limited=error;
  }
  throw error;
}

// Settled funding changes a few times a day, so it is cached per pair and refreshed after each settlement.
const fundingCaches=new WeakMap();
async function fundingHistory(symbol,nextTime,fetcher,scan,now) {
  if (!fundingCaches.has(fetcher)) fundingCaches.set(fetcher,new Map());
  const cache=fundingCaches.get(fetcher),saved=cache.get(symbol);
  const due=!saved || saved.next!==nextTime || (saved.rows.length && now-saved.rows.at(-1).time>saved.interval+5*60_000);
  if (saved && (!due || now-saved.tried<30_000)) return saved;
  const entry={rows:saved?.rows||[],interval:saved?.interval||8*HOUR,next:nextTime,tried:now};
  try {
    const rows=await json('/fapi/v1/fundingRate?symbol='+symbol+'&limit=20',fetcher,scan);
    entry.rows=rows.map(row=>({time:Math.round(Number(row.fundingTime)/60_000)*60_000,rate:Number(row.fundingRate)}))
      .filter(row=>row.time>0 && Number.isFinite(row.rate)).sort((a,b)=>a.time-b.time);
    const [prior,last]=entry.rows.slice(-2),gap=last?Math.round((last.time-prior.time)/HOUR)*HOUR:0;
    if (gap>=HOUR && gap<=8*HOUR) entry.interval=gap;
  } catch (error) {if (error.retryAt) throw error;}
  cache.set(symbol,entry);
  return entry;
}

function mapLimit(items, limit, task) {
  const result = Array(items.length);
  let next = 0;
  return Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
    while (true) {
      const i=next++;
      if (i>=items.length) return;
      result[i]=await task(items[i],i);
    }
  })).then(()=>result);
}

function candle(row) {
  return {
    openTime:Number(row[0]), closeTime:Number(row[6]), open:Number(row[1]),
    high:Number(row[2]), low:Number(row[3]), close:Number(row[4]),
    volume:Number(row[5]), quoteVolume:Number(row[7]),
    trades:Number(row[8]), takerBuyVolume:Number(row[9]),
    takerBuyQuoteVolume:Number(row[10])
  };
}

export async function fetchBinanceFutures(fetcher=globalThis.fetch, now=Date.now()) {
  if (typeof fetcher!=='function') throw new Error('Fetch is unavailable');
  const scan={limited:null};
  const [tickers,books,premiums]=await Promise.all([
    json('/fapi/v1/ticker/24hr',fetcher,scan),
    json('/fapi/v1/ticker/bookTicker',fetcher,scan),
    json('/fapi/v1/premiumIndex',fetcher,scan)
  ]);
  const index=(rows)=>new Map(rows.map(row=>[row.symbol,row]));
  const tickerBy=index(tickers), bookBy=index(books), premiumBy=index(premiums);
  const markets=await mapLimit(futuresSymbols,4,async symbol=>{
    try {
      const [m5,m15,m6h,m1]=await Promise.all([
        json('/fapi/v1/klines?symbol='+symbol+'&interval=5m&limit=120',fetcher,scan),
        json('/fapi/v1/klines?symbol='+symbol+'&interval=15m&limit=100',fetcher,scan),
        json('/fapi/v1/klines?symbol='+symbol+'&interval=6h&limit=499',fetcher,scan),
        // Mark-price minutes: stops trigger on mark price. A failure here must not hide the pair.
        json('/fapi/v1/markPriceKlines?symbol='+symbol+'&interval=1m&limit=99',fetcher,scan)
          .catch(error=>{if (error.retryAt) throw error;return [];})
      ]);
      const ticker=tickerBy.get(symbol), book=bookBy.get(symbol), premium=premiumBy.get(symbol);
      if (!ticker || !book || !premium) throw new Error('Pair snapshot missing');
      const bars1m=m1.map(row=>({openTime:Number(row[0]),closeTime:Number(row[6]),open:Number(row[1]),
        high:Number(row[2]),low:Number(row[3]),close:Number(row[4])}));
      const latest=bars1m.at(-1)?.close;
      const funding=await fundingHistory(symbol,Number(premium.nextFundingTime),fetcher,scan,now);
      const bid=Number(book.bidPrice), ask=Number(book.askPrice), midpoint=(bid+ask)/2;
      return {
        symbol,
        markPrice:latest>0?latest:Number(premium.markPrice),
        fundingRate:Number(premium.lastFundingRate),
        nextFundingTime:Number(premium.nextFundingTime),
        fundingIntervalMs:funding.interval,fundingHistory:funding.rows,bars1m,
        quoteVolume24h:Number(ticker.quoteVolume),
        bid,ask,
        spreadPct:midpoint>0?(ask-bid)/midpoint*100:Infinity,
        bars5m:m5.map(candle),
        bars15m:m15.map(candle),
        bars6h:m6h.map(candle),
        asOf:now
      };
    } catch (error) {
      if (error.retryAt) throw error;
      return {symbol,error:error.message,asOf:now};
    }
  });
  return {asOf:now,source:'Binance USDⓈ-M public market data',markets,
    warnings:markets.filter(m=>m.error).map(m=>m.symbol+' · '+m.error)};
}
