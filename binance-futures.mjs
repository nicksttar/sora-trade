const API = 'https://fapi.binance.com';

export const futuresSymbols = Object.freeze([
  'BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','ADAUSDT','LINKUSDT',
  'ZECUSDT','HYPEUSDT','NEARUSDT','SUIUSDT','AVAXUSDT','UNIUSDT','AAVEUSDT','LTCUSDT'
]);

async function json(path, fetcher) {
  const response = await fetcher(API + path, {signal:AbortSignal.timeout(8000)});
  if (!response.ok) throw new Error('Binance '+response.status+' · '+path.split('?')[0]);
  return response.json();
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
  const [tickers,books,premiums]=await Promise.all([
    json('/fapi/v1/ticker/24hr',fetcher),
    json('/fapi/v1/ticker/bookTicker',fetcher),
    json('/fapi/v1/premiumIndex',fetcher)
  ]);
  const index=(rows)=>new Map(rows.map(row=>[row.symbol,row]));
  const tickerBy=index(tickers), bookBy=index(books), premiumBy=index(premiums);
  const markets=await mapLimit(futuresSymbols,4,async symbol=>{
    try {
      const [m5,m15,oi]=await Promise.all([
        json('/fapi/v1/klines?symbol='+symbol+'&interval=5m&limit=120',fetcher),
        json('/fapi/v1/klines?symbol='+symbol+'&interval=15m&limit=100',fetcher),
        json('/futures/data/openInterestHist?symbol='+symbol+'&period=15m&limit=4',fetcher)
      ]);
      const ticker=tickerBy.get(symbol), book=bookBy.get(symbol), premium=premiumBy.get(symbol);
      if (!ticker || !book || !premium) throw new Error('Pair snapshot missing');
      const bid=Number(book.bidPrice), ask=Number(book.askPrice), midpoint=(bid+ask)/2;
      const openInterest=Array.isArray(oi)?oi.map(row=>({
        time:Number(row.timestamp), value:Number(row.sumOpenInterestValue || row.sumOpenInterest)
      })).filter(row=>Number.isFinite(row.value) && row.value>0):[];
      return {
        symbol,
        markPrice:Number(premium.markPrice),
        fundingRate:Number(premium.lastFundingRate),
        nextFundingTime:Number(premium.nextFundingTime),
        quoteVolume24h:Number(ticker.quoteVolume),
        bid,ask,
        spreadPct:midpoint>0?(ask-bid)/midpoint*100:Infinity,
        bars5m:m5.map(candle),
        bars15m:m15.map(candle),
        openInterest,
        asOf:now
      };
    } catch (error) {
      return {symbol,error:error.message,asOf:now};
    }
  });
  return {asOf:now,source:'Binance USDⓈ-M public market data',markets,
    warnings:markets.filter(m=>m.error).map(m=>m.symbol+' · '+m.error)};
}
