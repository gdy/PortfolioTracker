// Tests for index.html's logic. Runs inside the app's own context (see run.mjs):
// every app function and top-level variable is in scope. test(name, fn) with
// eq / near / ok. Async tests may replace `fetch` (restored afterwards).

const res = (obj, status = 200) => ({
  ok: status >= 200 && status < 300, status,
  json: async () => obj, text: async () => (typeof obj === 'string' ? obj : JSON.stringify(obj)),
});

// ---------- Symbols ----------
test('normalizeSymbolInput maps share-class slashes and strips junk', () => {
  eq(normalizeSymbolInput(' brk/b '), 'BRK.B');
  eq(normalizeSymbolInput('aapl$'), 'AAPL');
  eq(normalizeSymbolInput('gc=f'), 'GC=F');
});
test('shorthand maps to the asset and says so', () => {
  eq(resolveSymbolInput('btc'), { symbol: 'BTC-USD', mappedFrom: 'BTC' });
  eq(resolveSymbolInput('GOLD'), { symbol: 'GC=F', mappedFrom: 'GOLD' });
  eq(resolveSymbolInput('AAPL'), { symbol: 'AAPL', mappedFrom: null });
});
test('.US always means the listed security', () => {
  eq(resolveSymbolInput('BTC.US'), { symbol: 'BTC', mappedFrom: null });
  eq(resolveSymbolInput('BTC', true), { symbol: 'BTC', mappedFrom: null });
});
test('currencies: bare code, pair form, and NOK stays Nokia', () => {
  eq(resolveSymbolInput('jpy'), { symbol: 'JPYUSD=X', mappedFrom: 'JPY' });
  eq(resolveSymbolInput('EURUSD'), { symbol: 'EURUSD=X', mappedFrom: null });
  eq(resolveSymbolInput('gbpusd=x'), { symbol: 'GBPUSD=X', mappedFrom: null });
  eq(resolveSymbolInput('NOK'), { symbol: 'NOK', mappedFrom: null });
  eq(resolveSymbolInput('NOKUSD').symbol, 'NOKUSD=X');
  eq(resolveSymbolInput('XYZUSD').symbol, 'XYZUSD', 'an unknown code is not a currency');
});
test('asset classes', () => {
  eq(['AAPL', 'BTC-USD', 'GC=F', 'JPYUSD=X', 'SHOP.TO'].map(assetClassOf), ['stock', 'crypto', 'commodity', 'currency', 'stock']);
  ok(isNonStock('EURUSD=X') && !isNonStock('MSFT'));
});
test('names: built-in table fills a ticker-only quote, a real name wins', () => {
  eq(quoteName('AAPL', { name: 'AAPL' }), 'Apple Inc.');
  eq(quoteName('AAPL', { name: 'Apple Something' }), 'Apple Something');
  eq(quoteName('JPYUSD=X', null), 'Japanese Yen');
  eq(quoteName('ZZZZ', { name: 'ZZZZ' }), 'ZZZZ');
});

// ---------- Import ----------
test('parseDate: ISO, US, day-first and 1-digit forms', () => {
  eq(parseDate('2024-01-15'), '2024-01-15');
  eq(parseDate('12/25/2024'), '2024-12-25');
  eq(parseDate('25/12/2024'), '2024-12-25');
  eq(parseDate('1-2-2024'), '2024-01-02');
  eq(parseDate(''), '');
});
test('mergedCostBasis: average, partial close, flip', () => {
  eq(mergedCostBasis(10, 100, 10, 120), 110);
  eq(mergedCostBasis(10, 100, -5, 120), 100, 'a partial close keeps the basis');
  eq(mergedCostBasis(10, 100, -15, 120), 120, 'a flip takes the new lot');
  eq(mergedCostBasis(10, 100, -10, 120), 0);
});
test('import: broker headers, sold rows, total cost', () => {
  const p = parseImportData('Account summary\nSymbol,Quantity,Total Cost Basis,Action\nAAPL,10,"1,500.00",Buy\nMSFT,4,1600,Sold');
  eq(p.map(x => [x.symbol, x.shares, x.costBasis]), [['AAPL', 10, 150], ['MSFT', -4, 400]]);
});
test('import: semicolon file with decimal commas', () => {
  const p = parseImportData('Symbol;Shares;Cost\nAAPL;10;150,25\nSAP.DE;2;1.234,5');
  eq(p.map(x => [x.symbol, x.shares, x.costBasis]), [['AAPL', 10, 150.25], ['SAP.DE', 2, 1234.5]]);
});
test('import: shorthand is reported, and the checkbox keeps tickers', () => {
  _importKeepTickers = false;
  const a = parseImportData('Symbol,Shares,Cost\nBTC,100,30\nSUI,5,1\nAAPL,1,1');
  eq(a.map(x => x.symbol + '<' + (x.mappedFrom || '')), ['BTC-USD<BTC', 'SUI-USD<SUI', 'AAPL<']);
  _importKeepTickers = true;
  const b = parseImportData('Symbol,Shares,Cost\nBTC,100,30');
  _importKeepTickers = false;
  eq(b.map(x => x.symbol), ['BTC']);
});
test('csvField quotes and defuses formulas', () => {
  eq(csvField('a,b'), '"a,b"');
  eq(csvField('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  eq(csvField('-5'), '-5');
  eq(csvField(-5), '-5');
});
test('sanitizeAlerts keeps only finite thresholds on valid symbols', () => {
  eq(sanitizeAlerts({ AAPL: { above: '200', below: null }, 'X"><img': { above: 1 }, MSFT: { above: '"><b>' } }),
     { AAPL: { above: 200, below: null } });
});

// ---------- Export -> import round trips ----------
const wait = ms => new Promise(r => setTimeout(r, ms));
function withPortfolio(rows, quotes, noteMap, fn) {
  const saved = { portfolio, notes, quoteData };
  portfolio = rows; notes = noteMap || {}; quoteData = quotes || {};
  try { return fn(); } finally { portfolio = saved.portfolio; notes = saved.notes; quoteData = saved.quoteData; }
}
test('CSV export -> import round-trips every kind of row', () => {
  _fxRates.GBP = { usd: 1.30, prev: 1.31, src: 'test', live: true, at: Date.now() };
  _fxRates.JPY = { usd: 0.0064, prev: 0.0063, src: 'test', live: true, at: Date.now() };
  const rows = [
    { symbol: 'AAPL', shares: 10, costBasis: 150.123456, purchaseDate: '2024-01-15' },
    { symbol: 'TSLA', shares: -25, costBasis: 240, purchaseDate: '' },
    { symbol: 'BRK.B', shares: 3, costBasis: 410.5, purchaseDate: '2023-06-30' },
    { symbol: 'VOD.L', shares: 1000, costBasis: 95, purchaseDate: '' },
    { symbol: 'JPYUSD=X', shares: 1000000, costBasis: 0.0065, purchaseDate: '' },
    { symbol: 'BTC-USD', shares: 0.25, costBasis: 45000, purchaseDate: '2025-02-01' },
    { symbol: 'GC=F', shares: 2, costBasis: 2000, purchaseDate: '' },
    { symbol: 'SHIB-USD', shares: 50000000, costBasis: 0.00002341, purchaseDate: '' },
  ];
  const quotes = {
    AAPL: { ...makeEmptyQuote('AAPL'), name: 'Apple Inc.', price: 260, change: 1 },
    'VOD.L': { ...makeEmptyQuote('VOD.L'), name: 'Vodafone', price: 102.9, change: 1.4, currency: 'GBp' },
    'JPYUSD=X': { ...makeEmptyQuote('JPYUSD=X'), price: 0.0064, change: 0.0001 },
  };
  const noteMap = { AAPL: 'core, long-term\nadd on dips', TSLA: '=HYPERLINK("x")', 'VOD.L': 'pence!' };
  const csv = withPortfolio(rows, quotes, noteMap, () => { exportCSV(); return __lastDownload; });
  ok(/Currency/.test(csv.split('\n')[0]), 'header has Currency');
  ok(csv.includes('"\'=HYPERLINK(""x"")"'), 'formula note defused in the file');
  const back = parseImportData(csv);
  eq(back.map(p => p.symbol), rows.map(r => r.symbol), 'symbols, including JPYUSD=X, BRK.B, GC=F');
  eq(back.map(p => p.shares), rows.map(r => r.shares), 'quantities, including the short and fractions');
  eq(back.map(p => p.costBasis), rows.map(r => r.costBasis), 'cost to full precision');
  eq(back.map(p => p.purchaseDate), rows.map(r => r.purchaseDate), 'dates');
  eq(back.map(p => p.note), ['core, long-term\nadd on dips', '=HYPERLINK("x")', '', 'pence!', '', '', '', ''], 'notes, defusing undone');
  eq(back.find(p => p.symbol === 'VOD.L').currency, 'GBp', 'listing currency');
  eq(back.filter(p => p.mappedFrom).length, 0, 'nothing re-read as shorthand');
});
test('import seeds a file price only when its currency is known, marked as from the file', () => {
  withPortfolio([], {}, {}, () => {
    pendingImport = parseImportData('Symbol,Quantity,Average Cost,Last Price\nVOD.L,1000,95,102.9\nAAPL,1,100,260');
    executeImport();
    ok(!quoteData['VOD.L'], 'a pence price without a currency is not seeded');
    eq([quoteData.AAPL.price, quoteData.AAPL.delayedBy], [260, 1440], 'a US ticker is, marked D');
    ok(/imported file/.test(quoteData.AAPL.delayedNote));
    pendingImport = parseImportData('Symbol,Quantity,Average Cost,Last Price,Currency\nSHOP.TO,5,150,188.85,CAD');
    executeImport();
    eq([quoteData['SHOP.TO'].price, quoteData['SHOP.TO'].currency], [188.85, 'CAD']);
  });
});
test('imported notes fill empty notes and never overwrite', () => {
  withPortfolio([], {}, { MSFT: 'keep me' }, () => {
    pendingImport = parseImportData('Symbol,Shares,Cost,Notes\nAAPL,1,100,from file\nMSFT,1,100,would overwrite');
    executeImport();
    eq([notes.AAPL, notes.MSFT], ['from file', 'keep me']);
  });
});
test('import merges into existing positions: average, partial close', () => {
  withPortfolio([{ symbol: 'AAPL', shares: 10, costBasis: 100, purchaseDate: '' }], {}, {}, () => {
    pendingImport = parseImportData('Symbol,Shares,Cost\nAAPL,10,120\nAAPL,-5,200');
    executeImport();
    eq([portfolio[0].shares, portfolio[0].costBasis], [15, 110]);
  });
});
test('broker formats: Fidelity, Schwab, Robinhood, Webull, Vanguard, E*Trade', () => {
  const cases = {
    fidelity: ['Account Number,Account Name,Symbol,Description,Quantity,Last Price,Current Value,Cost Basis Total,Average Cost Basis\nX123,Brokerage,AAPL,APPLE INC,10,$260.00,"$2,600.00","$1,500.00",$150.00\nX123,Brokerage,SPAXX**,MONEY MARKET,500,,,,\n"The data and information in this spreadsheet is provided to you solely for your use"',
      [['AAPL', 10, 150], ['USDUSD=X', 500, 0]]],
    schwab: ['"Positions for account Individual ...123 as of 11:00 AM ET, 11/24/2026"\n\n"Symbol","Description","Qty (Quantity)","Price","Cost Basis","Gain $"\n"BRK/B","BERKSHIRE HATHAWAY","4","$410.00","$1,600.00","$40.00"\n"Account Total","","","","$1,600.00",""',
      [['BRK.B', 4, 400]]],
    robinhood: ['Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\n11/20/2026,11/20/2026,11/21/2026,NVDA,NVIDIA,Buy,10,$150.00,($1500.00)\n11/21/2026,11/21/2026,11/22/2026,NVDA,NVIDIA,Sell,4,$160.00,$640.00',
      [['NVDA', 10, 150], ['NVDA', -4, 160]]],
    webull: ['Symbol,Name,Quantity,Cost Price,Market Price\nMSFT,Microsoft,5,400.5,510',
      [['MSFT', 5, 400.5]]],
    vanguard: ['Account Number,Investment Name,Symbol,Shares,Share Price,Total Value\n123,VANGUARD S&P 500,VOO,12.345,500,6172.5',
      [['VOO', 12.345, 0]]],
    etrade: ['Symbol,Last Price $,Change $,Change %,Quantity,Price Paid $,Day\'s Gain $,Total Gain $\nAMZN,250,1,0.4,8,180,8,560',
      [['AMZN', 8, 180]]],
  };
  for (const [name, [csv, want]] of Object.entries(cases)) {
    eq(parseImportData(csv).map(p => [p.symbol, p.shares, p.costBasis]), want, name);
  }
});
test('settings export -> import restores keys, columns, alerts and refresh', async () => {
  localStorage.setItem('stonks_finnhub_key', 'fh_test'); localStorage.setItem('stonks_refresh_interval', '10');
  hiddenColumns = ['beta', 'eps']; alerts = { AAPL: { above: 300, below: null } };
  exportSettings();
  const file = __lastDownload;
  const parsed = JSON.parse(file);
  eq([parsed._format, parsed.finnhubKey, parsed.hiddenColumns, parsed.alerts.AAPL.above], ['stonks_settings_v1', 'fh_test', ['beta', 'eps'], 300]);
  localStorage.removeItem('stonks_finnhub_key'); hiddenColumns = []; alerts = {};
  importSettings({ text: file });
  await wait(20);
  eq([localStorage.getItem('stonks_finnhub_key'), hiddenColumns, alerts.AAPL && alerts.AAPL.above, localStorage.getItem('stonks_refresh_interval')], ['fh_test', ['beta', 'eps'], 300, '10']);
  importSettings({ text: '{"_format":"something else"}' });   // refused, nothing changes
  await wait(20);
  eq(localStorage.getItem('stonks_finnhub_key'), 'fh_test');
  importSettings({ text: '{"_format":"stonks_settings_v1","alerts":{"X\\"><img":{"above":"<b>"}},"columnOrder":["__proto__","symbol"],"refreshInterval":"9999"}' });
  await wait(20);
  eq([Object.keys(alerts).length, localStorage.getItem('stonks_refresh_interval')], [0, '10'], 'hostile file: bad alerts and interval dropped');
  ok(getOrderedColumns().every(c => c && c.key), 'a __proto__ column key cannot break the columns');
  localStorage.removeItem('stonks_finnhub_key'); localStorage.removeItem('stonks_refresh_interval'); hiddenColumns = []; alerts = {}; columnOrder = [];
});
test('share link -> load round-trips, and a hostile link is cleaned', () => {
  withPortfolio([{ symbol: 'AAPL', shares: 10, costBasis: 150.5, purchaseDate: '2024-01-15' }, { symbol: 'JPYUSD=X', shares: -1000, costBasis: 0.0065, purchaseDate: '' }], {}, {}, () => {
    location.protocol = 'https:';
    sharePortfolio();
    const url = document.getElementById('share-url').value;
    location.hash = url.slice(url.indexOf('#'));
    portfolio = [];
    loadFromURL();
    eq(portfolio, [{ symbol: 'AAPL', shares: 10, costBasis: 150.5, purchaseDate: '2024-01-15' }, { symbol: 'JPYUSD=X', shares: -1000, costBasis: 0.0065, purchaseDate: '' }]);
    location.hash = '#p=' + encodeURIComponent('AAPL:10:1:2024-01-01" onfocus="x;<b>:5;BAD$SYM:zz;:3');
    portfolio = [];
    loadFromURL();
    // The date can't break out of its attribute; markup is stripped to the symbol
    // whitelist ("<b>" becomes the harmless ticker B); junk shares and an empty
    // symbol are dropped.
    eq(portfolio.map(p => [p.symbol, p.shares, p.purchaseDate]), [['AAPL', 10, '2024-01-01'], ['B', 5, '']]);
    ok(portfolio.every(p => /^[A-Z0-9.-=]+$/.test(p.symbol)));
    location.protocol = 'http:'; location.hash = '';
  });
});

// ---------- Formatting ----------
test('fmtPrice scales decimals to magnitude; fmtChange follows the price', () => {
  eq(fmtPrice(260.5), '260.50');
  eq(fmtPrice(0.0123), '0.0123');
  eq(fmtPrice(0.00002341), '0.00002341');
  eq(fmtChange(0.5423, 260), '0.54');
  eq(fmtChange(0.00001235, 0.0002), '0.00001235');
});
test('exchange rates read to four decimals', () => {
  eq(fmtPx('EURUSD=X', 1.094365), '1.0944');
  eq(fmtChg('EURUSD=X', -0.00142, 1.094), '-0.0014');
  eq(fmtPx('JPYUSD=X', 0.0062865), '0.006287');
  eq(fmtPx('AAPL', 1.094365), '1.09');
  eq(displaySymbol('JPYUSD=X'), 'JPY');
});
test('a once-a-day rate is not described in minutes', () => {
  const q = { ...makeEmptyQuote('EURUSD=X'), price: 1.09, delayedBy: 1440, delayedNote: 'ECB reference rate' };
  ok(/ECB reference rate"/.test(delayMarkHtml(q, 'EURUSD=X')), delayMarkHtml(q, 'EURUSD=X'));
  const d = { ...makeEmptyQuote('CL=F'), price: 80, delayedBy: 15, delayedNote: 'Futures' };
  ok(/about 15 min behind/.test(delayMarkHtml(d, 'CL=F')));
});

// ---------- Sources ----------
test('Alpaca: before the open, the daily bar IS the previous close', () => {
  const snap = (tradeT, barT) => ({ latestTrade: { p: 110, t: tradeT }, dailyBar: { c: 100, o: 98, h: 101, l: 97, v: 5, t: barT }, prevDailyBar: { c: 90 } });
  const pre = _alpacaSnapToQuote('X', snap('2026-11-11T13:05:00.123456789Z', '2026-11-10T05:00:00Z'), 0, true);
  eq([pre.prevClose, pre.change, pre.open, pre.volume], [100, 10, null, null]);
  const day = _alpacaSnapToQuote('X', snap('2026-11-11T15:05:00Z', '2026-11-11T05:00:00Z'), 0, true);
  eq([day.prevClose, day.change, day.open], [90, 20, 98]);
  const crypto = _alpacaSnapToQuote('X', snap('2026-11-11T13:05:00Z', '2026-11-11T00:00:00Z'), 0);
  eq(crypto.prevClose, 90, 'the rule is for stocks only');
});
test('Yahoo chart: previous close, listing currency, empty envelope', () => {
  const chart = {
    meta: { regularMarketPrice: 102.9, previousClose: 100, chartPreviousClose: 90, currency: 'GBp', shortName: 'Vodafone' },
    timestamp: [1, 2], indicators: { quote: [{ close: [101, 102.9] }] },
  };
  const q = normalizeYahooChart('VOD.L', chart);
  eq([q.prevClose, q.currency, q.name], [100, 'GBp', 'Vodafone']);
  near(q.change, 2.9, 1e-9);
  eq(normalizeYahooChart('GHH', { meta: {}, timestamp: [] }), null);
});
test('Yahoo: "not found" is an answer, a failed proxy is not', async () => {
  const saved = fetchWithProxyRace;
  try {
    fetchWithProxyRace = async url => {
      if (url.includes('/NOPE')) return JSON.stringify({ chart: { result: null, error: { code: 'Not Found', description: 'No data found' } } });
      throw new Error('All proxies failed');
    };
    const r = await fetchYahooQuotes(['NOPE', 'GOOG']);
    ok(r && r.notFound.has('NOPE'), 'NOPE is not found');
    ok(!r.notFound.has('GOOG'), 'GOOG was never answered, so it is not condemned');
  } finally { fetchWithProxyRace = saved; }
});
test('a dead proxy stops a long pass after the first failure, not one timeout per symbol', async () => {
  const saved = fetchWithProxyRace;
  let calls = 0;
  try {
    fetchWithProxyRace = async () => { calls++; _noteProxyFail(); throw new Error('All proxies failed'); };
    _proxyOkAt = 0;
    const syms = Array.from({ length: 20 }, (_, i) => 'S' + i);
    await fetchYahooQuotes(syms);
    eq(calls, 4, 'one batch of four, then stop');
    ok(!_yahooTriedAt.has('S10'), 'skipped symbols are free to be asked again soon');
    calls = 0; _proxyFailAt = 0;
    for (const s of syms) quoteData[s] = makeEmptyQuote(s);
    const tried = await fetchPerformanceData(syms);
    eq(calls, 1, 'one failed history request, then the rest are skipped');
    eq([...tried], ['S0'], 'only what was actually asked is marked done');
    for (const s of syms) delete quoteData[s];
  } finally { fetchWithProxyRace = saved; _proxyFailAt = 0; }
});
test('Kraken tokens: tight = price, 1-5% = estimate, wider = skipped, GOOG via GOOGLx', async () => {
  _xstockPairs = null; _xstockPairsFailedAt = 0; _krakenDisabled = false;
  const pair = (b, wsname) => ({ altname: b, wsname, status: 'online' });
  fetch = async url => {
    if (url.includes('AssetPairs')) return res({ result: {
      AAPLxUSD: pair('AAPLxUSD', 'AAPLx/USD'), JPMxUSD: pair('JPMxUSD', 'JPMx/USD'),
      UNHxUSD: pair('UNHxUSD', 'UNHx/USD'), GOOGLxUSD: pair('GOOGLxUSD', 'GOOGLx/USD') } });
    if (url.includes('Ticker')) return res({ result: {
      AAPLxUSD: { b: ['100.00'], a: ['100.02'] }, JPMxUSD: { b: ['97'], a: ['100'] },
      UNHxUSD: { b: ['90'], a: ['100'] }, GOOGLxUSD: { b: ['279.00'], a: ['279.10'] } } });
    throw new Error('unexpected ' + url);
  };
  for (const s of ['AAPL', 'JPM', 'UNH', 'GOOG']) delete quoteData[s];
  portfolio = [];   // nothing queued for a close lookup
  _intlSkipUntil = 0; eq((await fetchKrakenStockQuotes(['AAPL', 'GOOG'])).data.GOOG, undefined, 'left to Tencent, which has the real one');
  delete quoteData.AAPL; _intlSkipUntil = Date.now() + 60000;
  const r = await fetchKrakenStockQuotes(['AAPL', 'JPM', 'UNH', 'GOOG']);
  near(r.data.AAPL.price, 100.01, 1e-9);
  eq(r.data.AAPL.priceEstimated, false);
  eq(r.data.AAPL.name, 'Apple Inc.', 'built-in name');
  eq(r.data.JPM.priceEstimated, true);
  ok(/bid 97\.00, ask 100\.00/.test(r.data.JPM.tokenNote), r.data.JPM.tokenNote);
  ok(!r.data.UNH, 'a 10% book is not priced at all');
  eq(r.data.GOOG.priceEstimated, true);
  ok(/GOOGLx/.test(r.data.GOOG.tokenNote));
  _xstockPairs = null;
});

// ---------- Money ----------
test('positionFigures converts pence and yen; P&L % needs no rate', () => {
  _fxRates.GBP = { usd: 1.30, prev: 1.31, src: 'test', live: true, at: Date.now() };
  _fxRates.JPY = { usd: 0.0064, prev: 0.0063, src: 'test', live: false, at: Date.now() };
  const vod = positionFigures({ symbol: 'VOD.L', shares: 100, costBasis: 90 }, { price: 102.9, change: 1, currency: 'GBp' });
  near(vod.mktValue, 133.77, 1e-9, '100 x 102.9p = GBP 102.90 = $133.77');
  near(vod.totalPL, 16.77, 1e-9);
  near(vod.totalPLPct, 14.333, 0.001);
  const toy = positionFigures({ symbol: '7203.T', shares: 10, costBasis: 0 }, { price: 3410, change: -10, currency: 'JPY' });
  near(toy.mktValue, 218.24, 1e-9);
  eq(toy.totalPL, null, 'no cost basis, no P&L');
  const usd = positionFigures({ symbol: 'AAPL', shares: 2, costBasis: 100 }, { price: 150, change: 1 });
  eq([usd.mktValue, usd.dayPL, usd.totalPL, usd.totalPLPct], [300, 2, 100, 50]);
});
test('positionFigures leaves a row out of the totals when its rate is unknown', () => {
  delete _fxRates.SEK;
  const f = positionFigures({ symbol: 'VOLV-B.ST', shares: 10, costBasis: 200 }, { price: 250, change: 1, currency: 'SEK' });
  eq([f.mktValue, f.dayPL, f.totalPL], [null, null, null]);
  near(f.totalPLPct, 25, 1e-9);
});
test('ECB rates: dollars per unit, change from the previous distinct fixing', async () => {
  _fxEcbAt = 0; _fxEcbFailAt = 0;
  delete _fxRates.INR;
  fetch = async url => {
    ok(url.includes('frankfurter'), url);
    return res({ base: 'USD', rates: { '2026-11-20': { INR: 92.68 }, '2026-11-23': { INR: 92.92 }, '2026-11-24': { INR: 92.92 } } });
  };
  await _fxFromEcb();
  near(_fxRates.INR.usd, 1 / 92.92, 1e-12);
  near(_fxRates.INR.prev, 1 / 92.68, 1e-12, 'the repeated latest day is skipped');
  eq(_fxRates.INR.live, false);
});
test('currency positions are priced from the rates', async () => {
  _fxRates.JPY = { usd: 0.0064, prev: 0.0062, src: 'test', live: false, at: Date.now() };
  _fxEcbAt = Date.now(); _fxKrakenAt = Date.now();   // no network: use what is cached
  const r = await fetchFxQuotes(['JPYUSD=X']);
  const q = r.data['JPYUSD=X'];
  eq([q.price, q.name, q.delayedBy], [0.0064, 'Japanese Yen', 1440]);
  near(q.changePct, (0.0064 - 0.0062) / 0.0062 * 100, 1e-9);
});

// ---------- Cash ----------
test('cash: CASH and USD mean dollars, .US means the stock, and it shows as CASH', () => {
  eq(resolveSymbolInput('cash'), { symbol: 'USDUSD=X', mappedFrom: 'CASH' });
  eq(resolveSymbolInput('USD'), { symbol: 'USDUSD=X', mappedFrom: 'USD' });
  eq(resolveSymbolInput('USDUSD=X'), { symbol: 'USDUSD=X', mappedFrom: null });
  eq(resolveSymbolInput('CASH.US').symbol, 'CASH');
  eq(resolveSymbolInput('CASH', true).symbol, 'CASH');
  eq([displaySymbol(CASH_SYMBOL), assetClassOf(CASH_SYMBOL), isNonStock(CASH_SYMBOL)], ['CASH', 'cash', true]);
  eq(_listedTwin(CASH_SYMBOL) === 'CASH' || _listedTwin(CASH_SYMBOL) === 'USD', true, 'one-click way back to the security');
});
test('cash is priced at $1 with no source and no day change', async () => {
  const realFetch = fetch; let calls = 0;
  fetch = async () => { calls++; throw new Error('no network'); };
  try {
    const r = await fetchFxQuotes([CASH_SYMBOL]);
    const q = r.data[CASH_SYMBOL];
    eq([q.price, q.prevClose, q.change, q.changePct, q.delayedBy], [1, 1, 0, 0, 0]);
    eq(calls, 0, 'no request for a dollar');
    const f = positionFigures({ symbol: CASH_SYMBOL, shares: 2500, costBasis: 0 }, q);
    eq([f.mktValue, f.dayPL], [2500, 0]);
    eq([fmtPx(CASH_SYMBOL, 1), fmtChg(CASH_SYMBOL, 0, 1)], [fmtPrice(1), fmtChange(0, 1)]);
  } finally { fetch = realFetch; }
});
test('import: brokerage cash rows become one CASH line', () => {
  const schwab = parseImportData('"Positions for account ...123"\n\n"Symbol","Description","Qty (Quantity)","Price","Mkt Val (Market Value)","Cost Basis"\n"AAPL","APPLE","10","$260","$2,600","$1,500"\n"Cash & Cash Investments","--","--","--","$4,321.09","--"\n"Account Total","","","","$6,921.09",""');
  eq(schwab.map(p => [p.symbol, p.shares]), [['AAPL', 10], ['USDUSD=X', 4321.09]]);
  eq(schwab[1].cashFrom, 'Cash & Cash Investments');
  const etrade = parseImportData('Symbol,Last Price $,Quantity,Price Paid $,Value $\nAMZN,250,8,180,2000\nCASH,,,,"1,250.50"');
  eq(etrade.map(p => [p.symbol, p.shares]), [['AMZN', 8], ['USDUSD=X', 1250.5]]);
  // A ticker that merely starts with a cash word stays a stock.
  eq(parseImportData('Symbol,Shares\nCORE,5\nCASHX,3').map(p => p.symbol), ['CORE', 'CASHX']);
  _importKeepTickers = true;
  try { eq(parseImportData('Symbol,Quantity\nSPAXX**,500').map(p => p.symbol), ['SPAXX']); }
  finally { _importKeepTickers = false; }
});
test('import: Wells Fargo bank export asks for the balance', () => {
  const p = parseImportData('"12/22/2026","-45.67","*","","PURCHASE AUTHORIZED ON 12/21 GROCERY"\n"12/20/2026","2500.00","*","","PAYROLL, INC DIR DEP"\n"12/18/2026","-120.00","*","1042","CHECK # 1042"');
  eq(p.length, 1);
  eq([p[0].symbol, p[0].shares], ['USDUSD=X', null]);
  eq([p.bank.bank, p.bank.count, p.bank.from, p.bank.to, p.bank.balance], ['Wells Fargo', 3, '2026-12-18', '2026-12-22', null]);
  near(p.bank.net, 2334.33, 1e-9);
});
test('import: bank exports with a balance (Chase, Bank of America, debit/credit columns)', () => {
  const chase = parseImportData('Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #,\nDEBIT,12/22/2026,"COFFEE SHOP",-4.50,DEBIT_CARD,"8,995.50",,\nDEBIT,12/22/2026,"GAS",-40.00,DEBIT_CARD,"9,000.00",,\nCREDIT,12/19/2026,"PAYROLL",2500.00,ACH_CREDIT,"9,040.00",,');
  eq([chase.bank.bank, chase[0].shares, chase.bank.balanceDate, chase.bank.count], ['Chase', 8995.5, '2026-12-22', 3], 'newest first: first row of the newest day');
  const bofa = parseImportData('Description,,Summary Amt.\nBeginning balance as of 12/01/2026,,"1,000.00"\nTotal credits,,"500.00"\nTotal debits,,"-200.00"\nEnding balance as of 12/22/2026,,"1,300.00"\n\nDate,Description,Amount,Running Bal.\n12/01/2026,Beginning balance as of 12/01/2026,,"1,000.00"\n12/05/2026,"DEPOSIT","500.00","1,500.00"\n12/20/2026,"BILL PAY","-200.00","1,300.00"');
  eq([bofa.bank.bank, bofa[0].shares, bofa.bank.balanceDate, bofa.bank.count], ['Bank of America', 1300, '2026-12-22', 2]);
  const dc = parseImportData('Date,Description,Debit,Credit,Balance\n2026-12-01,Rent,1500,,3500\n2026-12-15,Salary,,4000,7500');
  eq([dc[0].shares, dc.bank.balanceDate], [7500, '2026-12-15'], 'oldest first: last row');
  near(dc.bank.net, 2500, 1e-9);
  // A positions file is never mistaken for a bank export.
  eq(parseImportData('Symbol,Shares,Date\nAAPL,1,2026-01-02').bank, undefined);
});
test('import: cash merges into the CASH line, or replaces it when asked', () => {
  withPortfolio([{ symbol: CASH_SYMBOL, shares: 1000, costBasis: 0, purchaseDate: "" }], {}, {}, () => {
    pendingImport = parseImportData('Date,Description,Amount,Balance\n12/22/2026,X,-5,2000');
    executeImport();
    eq(portfolio.find(p => p.symbol === CASH_SYMBOL).shares, 3000, 'adds by default');
    pendingImport = parseImportData('Date,Description,Amount,Balance\n12/22/2026,X,-5,2000');
    pendingImport.cashReplace = true;
    executeImport();
    eq(portfolio.find(p => p.symbol === CASH_SYMBOL).shares, 2000, 'replaced');
    // A file with no balance and none typed imports nothing.
    pendingImport = parseImportData('"12/22/2026","-45.67","*","","X"');
    executeImport();
    eq(portfolio.find(p => p.symbol === CASH_SYMBOL).shares, 2000);
  });
  withPortfolio([], {}, {}, () => {
    pendingImport = parseImportData('"12/22/2026","-45.67","*","","X"');
    executeImport();
    eq(portfolio.length, 0, 'no balance typed: no row at all');
    pendingImport[0].shares = 812.5;
    executeImport();
    eq(portfolio.map(p => [p.symbol, p.shares]), [[CASH_SYMBOL, 812.5]], 'typed balance');
  });
});

// ---------- Bank layouts (checked 2026-12-23 against real files and other importers) ----------
test('bank layouts: each bank is named, signed right, and its balance found', () => {
  const read = csv => { const p = parseImportData(csv); return p.bank ? [p.bank.bank, p.bank.card, p[0].shares, +p.bank.net.toFixed(2), p.bank.count] : 'not a bank export'; };
  eq(read('"DATE","DESCRIPTION","AMOUNT","CHECK #","STATUS"\n"12/22/2026","PURCHASE AUTHORIZED ON 12/21 STORE","-45.67",,"Posted"\n"12/20/2026","PAYROLL","2500.00","","Posted"\n"12/23/2026","PENDING THING","-9.99","","Pending"'),
    ['Wells Fargo', false, null, 2454.33, 2], 'Wells Fargo with a header: no balance; pending left out');
  eq(read('Account Number,Transaction Description,Transaction Date,Transaction Type,Transaction Amount,Balance\n360123,Grocery,12/20/26,Debit,54.10,945.90\n360123,Deposit,12/18/26,Credit,1000.00,1000.00'),
    ['Capital One', false, 945.9, 945.9, 2], 'Capital One 360: unsigned amounts, Debit/Credit type, MM/DD/YY');
  eq(read('Date,Status,Type,CheckNumber,Description,Withdrawal,Deposit,RunningBalance\n12/20/2026 as of 12/18/2026,Posted,ACH,,Rent,"$1,500.00",,"$3,500.00"\n12/19/2026,Posted,Deposit,,Pay,,"$5,000.00","$5,000.00"'),
    ['Schwab Bank', false, 3500, 3500, 2], 'Schwab Bank: "as of" dates, Withdrawal/Deposit, RunningBalance');
  eq(read('Posting Date,Transaction Date,Amount,Credit Debit Indicator,type,Type Group,Reference,Description,Category\n12/20/2026,12/19/2026,25.00,Debit,POS,Card,1,COFFEE,Dining\n12/18/2026,12/18/2026,100.00,Credit,ACH,Deposit,2,PAY,Income'),
    ['Navy Federal', false, null, 75, 2], 'Navy Federal: unsigned with an indicator');
  eq(read('Date, Time, Amount, Type, Description\n2026-12-20, 10:01:02, -20.00, Withdrawal, ATM\n2026-12-01, 09:00:00, 0.42, Deposit, Interest Paid'),
    ['Ally', false, null, -19.58, 2], 'Ally: spaces after commas, ISO dates');
  eq(read('Date,Transaction,Name,Memo,Amount\n2026-12-20,DEBIT,STORE,Download from usbank.com.,-12.3400\n2026-12-19,CREDIT,PAY,Download from usbank.com.,100.0000'),
    ['US Bank', false, null, 87.66, 2], 'US Bank: four-decimal amounts');
  eq(read('Date,Description,Original Description,Category,Amount,Status\n2026-12-20,Lockheed Martin,LOCKHEED PAYROLL,Paycheck,3000.00,Posted\n2026-12-21,Shell,SHELL OIL 123,Gas,-40.00,Pending'),
    ['USAA', false, null, 3000, 1], 'USAA: pending left out');
  eq(read('Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n12/20/2026,12/21/2026,AMAZON,Shopping,Sale,-25.00,\n12/15/2026,12/15/2026,PAYMENT,,Payment,500.00,'),
    ['Chase', true, null, 475, 2], 'Chase card: a card, nothing filled in');
  eq(read('Status,Date,Description,Debit,Credit\nCleared,12/20/2026,STORE,25.00,\nCleared,12/18/2026,PAYMENT,,-500.00'),
    ['Citi', true, null, 475, 2], 'Citi card: debit/credit, a signed credit');
  eq(read('Transaction Date,Clearing Date,Description,Merchant,Category,Type,Amount (USD)\n12/20/2026,12/21/2026,COFFEE,Cafe,Restaurants,Purchase,5.00'),
    ['Apple Card', true, null, 5, 1], 'Apple Card');
});

// ---------- Pasting from websites (text as Chrome copies it, captured 2026-12-23) ----------
const PASTE = {
  schwabPlain: 'AAPL\nAPPLE INC\nAPPLE INC\t10\t$260.00\t+1.87\t$2,600.00\t+$18.70\t$1,500.00\t+$1,100.00\t+73.33%\nBRK/B\nBERKSHIRE HATHAWAY INC CL B\nBERKSHIRE\t4\t$410.00\t\u22122.10\t$1,640.00\t\u2212$8.40\t$1,600.00\t+$40.00\t+2.50%\nCash & Cash Investments\t--\t--\t--\t--\t$4,321.09\t--\t--\t--\t--\nAccount Total\t\t\t\t\t$8,561.09\t\t$3,100.00\t\t',
  schwabTsv: 'Symbol Sort ascending\tDescription\tQty (Quantity)\tPrice\tPrice Chng $\tMkt Val (Market Value)\tDay Chng $\tCost Basis\tGain $\tGain %\nAAPL APPLE INC\tAPPLE INC\t10\t$260.00\t+1.87\t$2,600.00\t+$18.70\t$1,500.00\t+$1,100.00\t+73.33%\nBRK/B BERKSHIRE HATHAWAY INC CL B\tBERKSHIRE\t4\t$410.00\t\u22122.10\t$1,640.00\t\u2212$8.40\t$1,600.00\t+$40.00\t+2.50%\nCash & Cash Investments\t--\t--\t--\t--\t$4,321.09\t--\t--\t--\t--\nAccount Total\t\t\t\t\t$8,561.09\t\t$3,100.00\t\t',
  fidelityPlain: 'Symbol\nAAPL\nAPPLE INC\nSPAXX**\nHELD IN MONEY MARKET\nLast price\nToday\'s gain/loss $\nTotal gain/loss $\nCurrent value\n% of account\nQuantity\nAverage cost basis\nCost basis total\n52-week range\n$260.00\n+$18.70\n+$1,100.00\n$2,600.00\n83.87%\n10\n$150.00\n$1,500.00\n$164.08 - $260.10\n--\n--\n--\n$500.00\n16.13%\n--\n--\n--\n--',
  fidelityTsv: 'Symbol\tLast price\tToday\'s gain/loss $\tTotal gain/loss $\tCurrent value\t% of account\tQuantity\tAverage cost basis\tCost basis total\t52-week range\nAAPL APPLE INC\t$260.00\t+$18.70\t+$1,100.00\t$2,600.00\t83.87%\t10\t$150.00\t$1,500.00\t$164.08 - $260.10\nSPAXX** HELD IN MONEY MARKET\t--\t--\t--\t$500.00\t16.13%\t--\t--\t--\t--',
  robinhoodPlain: 'Name\nSymbol\nShares\nPrice\nAverage cost\nTotal return\nEquity\nNVIDIA\nNVDA\n12.5\n$150.00\n$100.00\n+$625.00\n$1,875.00\nTesla\nTSLA\n3\n$400.00\n$450.00\n\u2212$150.00\n$1,200.00\nApple\nAAPL\n1\n$260.00\n$260.00\n$0.00\n$260.00',
  wellsAccountsPlain: 'Cash accounts\nEVERYDAY CHECKING ...1234\n$1,234.56\nAvailable balance\nWAY2SAVE\u00ae SAVINGS ...5678\n$5,000.00\nAvailable balance\nCredit cards\nActive Cash\u00ae Visa\u00ae Card ...9012\n$432.10\nOutstanding balance',
};
const rowsOf = p => p.map(x => [displaySymbol(x.symbol), x.shares, +(+x.costBasis).toFixed(4)]);
test('web paste: a table copied as text, its rows broken by two-line cells', () => {
  const p = parseImportData(PASTE.schwabPlain);
  eq(p._loose, true);
  eq(rowsOf(p), [['AAPL', 10, 150], ['BRK.B', 4, 400], ['CASH', 4321.09, 0]], 'cost from value - gain, as a total');
});
test('web paste: the HTML route rebuilds clean columns (Schwab table, Fidelity grid)', () => {
  eq(rowsOf(parseImportData(PASTE.schwabTsv)), [['AAPL', 10, 150], ['BRK.B', 4, 400], ['CASH', 4321.09, 0]]);
  eq(rowsOf(parseImportData(PASTE.fidelityTsv)), [['AAPL', 10, 150], ['CASH', 500, 0]]);
});
test('web paste: one cell per line (Robinhood), name before symbol', () => {
  eq(rowsOf(parseImportData(PASTE.robinhoodPlain)), [['NVDA', 12.5, 100], ['TSLA', 3, 450], ['AAPL', 1, 260]],
    'a loss times the shares is not a cost basis');
});
test('web paste: a grid copied column by column gives nothing rather than wrong rows', () => {
  eq(parseImportData(PASTE.fidelityPlain).length, 0);
});
test('web paste: a bank accounts page totals checking and savings, cards apart', () => {
  const p = parseImportData(PASTE.wellsAccountsPlain);
  eq(p.bank.accounts.map(a => [a.amount, a.card]), [[1234.56, false], [5000, false], [432.1, true]]);
  near(p[0].shares, 6234.56, 1e-9);
});
test('web paste: numbers as pages write them', () => {
  eq(_looseNumbers('\u2212$8.40').map(n => n.v), [-8.4]);
  eq(_looseNumbers('+$1.87 (+0.41%)').map(n => [n.v, n.pct]), [[1.87, false], [0.41, true]]);
  eq(_looseNumbers('($12.00)').map(n => n.v), [-12]);
  eq(_looseNumbers('$164.08 - $260.10'), [], 'a range');
  eq(_looseNumbers('\u2022\u2022\u2022\u20221234'), [], 'a masked account number');
  eq(_looseNumbers('APPLE INC'), null);
  eq(parseNumber('\u22122.10'), -2.1);
});

// ---------- Performance ----------
test('YTD is measured from the last close of the previous year', async () => {
  const y = new Date().getFullYear();
  const ts = d => Date.UTC(...d) / 1000 + 21 * 3600;   // 4 pm ET-ish closes
  const stamps = [ts([y - 1, 0, 5]), ts([y - 1, 11, 30]), ts([y - 1, 11, 31]), ts([y, 0, 2]), ts([y, 0, 5])];
  const closes = [80, 100, 110, 120, 132];
  const saved = fetchWithProxyRace;
  try {
    fetchWithProxyRace = async () => JSON.stringify({ chart: { result: [{ timestamp: stamps, indicators: { quote: [{ close: closes }] } }] } });
    quoteData.TST = makeEmptyQuote('TST');
    await fetchPerformanceData(['TST']);
    near(quoteData.TST.perfYTD, 20, 1e-9, '(132 - 110) / 110');
    near(quoteData.TST.perf1Y, 65, 1e-9, '(132 - 80) / 80');
  } finally { fetchWithProxyRace = saved; delete quoteData.TST; }
});

// ---------- Market calendar ----------
test('the close a session is measured from skips weekends and holidays', () => {
  const et = t => new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', hour12: false });
  ok(/11\/20\/2026, 16:00/.test(et(_closeBefore('2026-11-23'))), 'Monday -> Friday 4 pm');
  ok(/11\/25\/2026, 16:00/.test(et(_closeBefore('2026-11-27'))), 'after Thanksgiving -> Wednesday');
  ok(/11\/27\/2026, 13:00/.test(et(_closeBefore('2026-11-30'))), 'the early close is at 1 pm');
});
test('daylight saving: closes stay at 4 pm Eastern across both switches', () => {
  eq(new Date(_closeBefore('2026-03-09')).toISOString(), '2026-03-06T21:00:00.000Z', 'Friday before DST starts: 4 pm EST');
  eq(new Date(_closeBefore('2026-03-10')).toISOString(), '2026-03-09T20:00:00.000Z', 'first Monday of EDT: 4 pm EDT');
  eq(new Date(_closeBefore('2026-11-02')).toISOString(), '2026-10-30T20:00:00.000Z', 'Friday before DST ends: 4 pm EDT');
  eq(new Date(_closeBefore('2026-11-03')).toISOString(), '2026-11-02T21:00:00.000Z', 'first Monday of EST: 4 pm EST');
  eq(isRegularMarketHours(Date.parse('2026-03-09T13:45:00Z')), true, '9:45 EDT on the first EDT Monday');
  eq(isRegularMarketHours(Date.parse('2026-03-06T14:15:00Z')), false, '9:15 EST is before the open');
});
test('import: Excel BOM, CRLF, blank lines, footers and odd quantities', () => {
  const p = parseImportData('﻿Symbol,Quantity,Average Cost\r\n\r\nAAPL,0.0005,150\r\nMSFT,"1,000",300\r\nTSLA,(25),200\r\nTotal,,\r\n"Disclaimer: blah"');
  eq(p.map(x => [x.symbol, x.shares, x.costBasis]), [['AAPL', 0.0005, 150], ['MSFT', 1000, 300], ['TSLA', -25, 200]]);
});
test('import: junk never becomes a position', () => {
  eq(parseImportData(''), []);
  eq(parseImportData('just some text\nwith no numbers').length, 0);
  // Markup is stripped to the symbol whitelist (it then shows as an unknown
  // ticker); a non-numeric or missing quantity and an empty symbol are dropped.
  const p = parseImportData('Symbol,Shares\n<img src=x>,10\nAAPL,abc\n,5');
  eq(p.map(x => x.symbol), ['IMGSRC=X']);
  ok(p.every(x => /^[A-Z0-9.\-=]+$/.test(x.symbol)));
});
test('positionFigures: shorts, zero cost, zero shares', () => {
  const short = positionFigures({ shares: -10, costBasis: 100 }, { price: 90, change: -1 });
  eq([short.mktValue, short.dayPL, short.totalPL, short.totalPLPct], [-900, 10, 100, 10], 'a short gains as the price falls');
  const free = positionFigures({ shares: 5, costBasis: 0 }, { price: 10, change: 1 });
  eq([free.mktValue, free.totalPL, free.totalPLPct, free.costTotal], [50, null, null, null]);
  const none = positionFigures({ shares: 0, costBasis: 10 }, { price: 10, change: 1 });
  eq([none.mktValue, none.dayPL], [0, 0]);
});
test('currency positions can be short (owing yen)', () => {
  _fxRates.JPY = { usd: 0.0064, prev: 0.0062, src: 'test', live: false, at: Date.now() };
  const f = positionFigures({ symbol: 'JPYUSD=X', shares: -1000000, costBasis: 0.0065 }, { price: 0.0064, change: 0.0002 });
  near(f.mktValue, -6400, 1e-6);
  near(f.totalPL, 100, 1e-6, 'yen fell from 0.0065 to 0.0064: a short gains $100');
});
// Run fn as if the clock read `iso` (UTC). The app reads the time through Date.
function at(iso, fn) {
  const Real = Date, fixed = Real.parse(iso);
  globalThis.Date = class extends Real {
    constructor(...a) { if (a.length) super(...a); else super(fixed); }
    static now() { return fixed; }
  };
  try { return fn(); } finally { globalThis.Date = Real; }
}
test('23/5: the trade date rolls at 8 pm ET, not at the 9:30 open', () => {
  eq(_xstockSessionOf(Date.parse('2026-12-08T00:59:00Z')), '2026-12-07', 'Mon 7:59 pm ET is still Monday');
  eq(_xstockSessionOf(Date.parse('2026-12-08T01:00:00Z')), '2026-12-08', 'Mon 8:00 pm ET is Tuesday\'s trade date');
  eq(_xstockSessionOf(Date.parse('2026-12-08T13:00:00Z')), '2026-12-08', 'Tue 8 am pre-market is Tuesday');
  eq(_xstockSessionOf(Date.parse('2026-12-12T02:00:00Z')), '2026-12-12', 'Fri 9 pm ET belongs to Saturday (no session)');
});
test('23/5: market phase opens Sunday 9 pm, holiday evenings trade, Friday ends 8 pm', () => {
  const ph = iso => at(iso, () => getMarketPhase());
  eq(ph('2026-12-07T01:30:00Z'), 'closed', 'Sun 8:30 pm ET: not yet');
  eq(ph('2026-12-07T02:30:00Z'), 'after', 'Sun 9:30 pm ET: overnight session');
  eq(ph('2026-12-07T15:00:00Z'), 'active', 'Mon 10 am');
  eq(ph('2026-12-08T07:00:00Z'), 'after', 'Tue 2 am overnight');
  eq(ph('2026-12-12T01:30:00Z'), 'closed', 'Fri 8:30 pm ET: the week is over');
  eq(ph('2026-11-26T20:00:00Z'), 'closed', 'Thanksgiving afternoon');
  eq(ph('2026-11-27T02:30:00Z'), 'after', 'Thanksgiving 9:30 pm ET: Friday\'s overnight session');
  eq(ph('2026-12-12T17:00:00Z'), 'closed', 'Saturday');
});
test('23/5: a token row is measured from the close just made, overnight and pre-market', () => {
  // Yahoo outside the session: regularMarketPrice = Monday's close, previousClose = Friday's.
  const afterMon = { _officialClose: 351.91, _officialCloseDay: '2026-12-07', prevClose: 348.5 };
  eq(at('2026-12-07T23:00:00Z', () => _tokenAnchorClose(afterMon)), 348.5, 'Mon 6 pm (post-market): still Friday\'s close');
  eq(at('2026-12-08T03:00:00Z', () => _tokenAnchorClose(afterMon)), 351.91, 'Mon 10 pm (overnight): Monday\'s close');
  eq(at('2026-12-08T13:00:00Z', () => _tokenAnchorClose(afterMon)), 351.91, 'Tue 8 am (pre-market): Monday\'s close');
  const duringTue = { _officialClose: 355, _officialCloseDay: '2026-12-08', prevClose: 351.91 };
  eq(at('2026-12-08T16:00:00Z', () => _tokenAnchorClose(duringTue)), 351.91, 'Tue 11 am: Monday\'s close');
  const fri = { _officialClose: 360, _officialCloseDay: '2026-12-11', prevClose: 357 };
  eq(at('2026-12-12T17:00:00Z', () => _tokenAnchorClose(fri)), 360, 'Saturday: Friday\'s close, not Thursday\'s');
  eq(at('2026-12-08T13:00:00Z', () => _tokenAnchorClose({ _officialClose: 340, _officialCloseDay: '2026-12-04', prevClose: 338 })), null, 'stale Yahoo data: no anchor');
});
test('a tab left open re-fetches performance and fundamentals at each new trade date', () => {
  const savedQuotes = quoteData; quoteData = {};
  try {
  quoteData.OLD = { ...makeEmptyQuote('OLD'), price: 10, prevClose: 9, name: 'Old Co', perfYTD: 12, earningsDate: '2026-11-01', pe: 20 };
  fetchedPerformance.add('OLD'); fetchedFundamentals.add('OLD'); fundamentalsCache.OLD = { pe: 20 };
  at('2026-12-31T20:00:00Z', () => { _enrichDay = null; eq(_expireDailyEnrichment(), false, 'first call only records the day'); eq(_expireDailyEnrichment(), false, 'same day: nothing'); });
  eq(at('2027-01-04T15:00:00Z', () => _expireDailyEnrichment()), true, 'new trade date (and a new year)');
  eq([quoteData.OLD.perfYTD, quoteData.OLD.earningsDate, quoteData.OLD.pe], [null, null, null], 'stale enrichment cleared');
  eq([quoteData.OLD.price, quoteData.OLD.prevClose, quoteData.OLD.name], [10, 9, 'Old Co'], 'prices and names kept');
  ok(!fetchedPerformance.has('OLD') && !fetchedFundamentals.has('OLD') && !fundamentalsCache.OLD, 'will be fetched again');
  // The re-fetch failed (flaky proxy): two minutes on, yesterday's values come
  // back - but not last year's YTD, and not an earnings date that has passed.
  quoteData.OLD.perf1Y = 30; // this one did arrive
  eq(_restoreDailyEnrichment(_enrichPrev.at + 1000), 0, 'too soon');
  eq(_restoreDailyEnrichment(_enrichPrev.at + ENRICH_RESTORE_MS), 1, 'one field restored');
  eq([quoteData.OLD.pe, quoteData.OLD.perfYTD, quoteData.OLD.earningsDate, quoteData.OLD.perf1Y], [20, null, null, 30]);
  } finally { quoteData = savedQuotes; _enrichDay = null; _enrichPrev = null; }
});
test('regular hours: holidays and the 1 pm early close', () => {
  eq(isRegularMarketHours(Date.parse('2026-11-26T16:00:00Z')), false, 'Thanksgiving');
  eq(isRegularMarketHours(Date.parse('2026-11-27T17:30:00Z')), true, '12:30 on the early-close day');
  eq(isRegularMarketHours(Date.parse('2026-11-27T18:30:00Z')), false, '13:30 on the early-close day');
  eq(isRegularMarketHours(Date.parse('2026-11-24T15:00:00Z')), true, '10:00 on a normal day');
});

// ---------- Chart panels ----------
test('chart panels: saved order and hidden set survive junk, and moves land right', () => {
  localStorage.setItem('stonks_chart_panels', JSON.stringify({ order: ['history', 'bogus', 'donut', 'history'], hidden: ['movers', 'nope'] }));
  eq(_chartPanelState(), { order: ['history', 'donut', 'movers', 'classes'], hidden: ['movers'] });
  moveChartPanel('classes', 'history');
  eq(_chartPanelState().order, ['classes', 'history', 'donut', 'movers']);
  moveChartPanel('classes', null);
  eq(_chartPanelState().order, ['history', 'donut', 'movers', 'classes']);
  setChartPanelHidden('movers', false);
  setChartPanelHidden('history', true);
  eq(_chartPanelState().hidden, ['history']);
  localStorage.removeItem('stonks_chart_panels');
});

// ---------- Explanations ----------
test('every empty state explains itself', () => {
  attemptedSymbols.add('SOFI'); attemptedSymbols.add('ZZZ');
  _proxyOkAt = 0; _proxyFailAt = Date.now();
  const un = rowStatusHtml('SOFI', {}, false);
  ok(/unavailable/.test(un) && /data-why="[^"]*proxy[^"]*not answering/.test(un), un);
  const unk = rowStatusHtml('ZZZ', {}, true);
  ok(/Unknown ticker/.test(unk) && /exchange suffix/.test(unk), unk);
  const ld = rowStatusHtml('NEWX', {}, false);
  ok(/loading\.\.\./.test(ld) && /data-why=/.test(ld));
  ok(/data-why="No previous close/.test(changeMissingHtml('AAPL', { price: 1, tokenNote: 'x' })));
  ok(/No exchange rate for Swedish Krona/.test(valueMissingHtml({ currency: 'SEK' })));
  _proxyFailAt = 0;
});

// ---------- Value history ----------
test('value history: one point per day, kept per portfolio, renamed and deleted with it', () => {
  _valueHistory = {};
  portfolio = [{ symbol: 'AAPL', shares: 1, costBasis: 100 }];
  portfolioName = 'Test';
  recordValueHistory(150.004, 100);
  recordValueHistory(151, 100);
  const today = _etNow().toISOString().slice(0, 10);
  eq(_valueHistory.Test[today], [151, 100], 'the day settles at its last value');
  ok(JSON.parse(localStorage.getItem(VALUE_HISTORY_KEY)).Test, 'written to storage');
  _renameValueHistory('Test', 'Renamed');
  ok(!_valueHistory.Test && _valueHistory.Renamed);
  _deleteValueHistory('Renamed');
  eq(_valueHistory, {});
  portfolio = [];
});

// ---- Import cases that once gave believable wrong answers (review, 2026-12-23) ----
const importRows = s => parseImportData(s).map(p => [displaySymbol(p.symbol), p.shares, p.costBasis]);

test('an option row is not read as shares of its underlying', () => {
  eq(importRows('"Symbol","Description","Quantity","Price","Cost Basis"\n"AAPL","APPLE","10","260","1500"\n'
    + '"AAPL 01/15/2027 200.00 C","CALL APPLE INC $200","2","65.00","9000"'), [['AAPL', 10, 150]]);
  eq(importRows('Symbol\tQuantity\tPrice\nAAPL Jan 15 2027 $200 Call\t2\t65.00\nAAPL\t10\t260.00'), [['AAPL', 10, 0]]);
});
test('a symbol cell that also holds a short company name gives the ticker', () => {
  eq(importRows('Symbol\tQuantity\tPrice\nV Visa Inc\t5\t300\nF Ford\t7\t12\nBRK B\t1\t480\nBRK B Berkshire Hathaway\t2\t480').map(r => r.slice(0, 2)),
    [['V', 5], ['F', 7], ['BRK.B', 1], ['BRK.B', 2]]);
});
test('a blank first column does not shift a pasted row', () => {
  eq(importRows('\tSymbol\tQuantity\tPrice\tValue\n\tAAPL\t10\t$260.00\t$2,600.00\n\tMSFT\t2\t$460.00\t$920.00'), [['AAPL', 10, 0], ['MSFT', 2, 0]]);
});
test('a second table with its columns in another order is read by its own header', () => {
  eq(importRows('Symbol\tQuantity\tPrice\nAAPL\t10\t$260.00\nSymbol\tPrice\tQuantity\nVTI\t$330.00\t3'), [['AAPL', 10, 0], ['VTI', 3, 0]]);
});
test('a watchlist imports nothing: its prices are not share counts', () => {
  eq(importRows('AAPL\nApple Inc\n$260.00\n+0.41%\nMSFT\nMicrosoft\n$460.00\n+0.20%'), []);
  eq(importRows('AAPL\n260.00\n+0.41%\nMSFT\n460.00\n+0.20%'), []);
});
test('with no dollar signs, the number written to the cent is the price', () => {
  eq(importRows('AAPL\n260.00\n10\n2,600.00\nMSFT\n460.50\n2\n921.00'), [['AAPL', 10, 0], ['MSFT', 2, 0]]);
});
test('a pasted cash row skips its $1.00 price and zero change', () => {
  eq(importRows('AAPL\n10\n$260.00\n$2,600.00\nSPAXX**\n$1.00\n$0.00\n500\n$500.00'), [['AAPL', 10, 0], ['CASH', 500, 0]]);
});
test('a one-day bank file gives the closing balance, whichever way it runs', () => {
  const H = 'Details,Posting Date,Description,Amount,Type,Balance,Check or Slip #\n';
  const a = 'DEBIT,12/22/2026,A,-50.00,X,950.00,', b = 'DEBIT,12/22/2026,B,-50.00,X,900.00,';
  eq(parseImportData(H + b + '\n' + a)[0].shares, 900);
  eq(parseImportData(H + a + '\n' + b)[0].shares, 900);
});
test('totals on a bank page are not counted as accounts, but Chase Total Checking is one', () => {
  const page = 'EVERYDAY CHECKING ...1234\n$1,234.56\nWAY2SAVE SAVINGS ...5678\n$5,000.00\n';
  eq(parseImportData(page + 'Total savings\n$5,000.00\nTotal checking and savings\n$6,234.56')[0].shares, 6234.56);
  eq(parseImportData('Checking and savings\n$6,234.56\n' + page)[0].shares, 6234.56);
  eq(parseImportData('CHASE SAVINGS (...5678)\n$800.00\nTOTAL CHECKING (...1234)\n$800.00')[0].shares, 1600);
  eq(parseImportData('Account\tBalance\n' + page.replace(/\n\$/g, '\t$'))[0].shares, 6234.56, 'as a table');
});
test('a long column of numbers is given up on quickly', () => {
  const t0 = Date.now();
  parseImportData('AAPL\n' + Array.from({ length: 1000 }, (_, i) => String(1000 + i * 7.13)).join('\n'));
  ok(Date.now() - t0 < 1000, 'took ' + (Date.now() - t0) + ' ms');
});
test('our own export brings back a stock whose ticker is shorthand, and cash as cash', () => {
  const saved = portfolio;
  try {
    portfolio = [{ symbol: 'CASH', shares: 100, costBasis: 70, purchaseDate: '' }, { symbol: 'BTC', shares: 5, costBasis: 40, purchaseDate: '' },
      { symbol: 'BTC-USD', shares: 1, costBasis: 60000, purchaseDate: '' }, { symbol: CASH_SYMBOL, shares: 500, costBasis: 0, purchaseDate: '' }];
    exportCSV();
    eq(parseImportData(__lastDownload).map(p => [p.symbol, p.shares]).sort(), [['BTC', 5], ['BTC-USD', 1], ['CASH', 100], [CASH_SYMBOL, 500]].sort());
  } finally { portfolio = saved; }
  // A broker's bare CASH row is cash, but the preview has to offer the stock.
  eq(parseImportData('Symbol,Quantity\nCASH,100')[0].mappedFrom, 'CASH');
});

test('options and other rows that cannot come in are listed as left out', () => {
  const left = s => parseImportData(s).leftOut.map(x => [x.why, x.label]);
  const schwab = '"Symbol","Description","Quantity","Price","Cost Basis"\n"AAPL","APPLE","10","260","1500"\n"AAPL 01/15/2027 200.00 C","CALL APPLE INC $200","2","65.00","9000"\n';
  eq(left(schwab), [['option', 'AAPL 01/15/2027 200.00 C']]);
  eq(left('Symbol,Quantity\n-AAPL270115C200,2\nMSFT,1'), [['option', '-AAPL270115C200']]);
  eq(left('Symbol,Description,Quantity\nMSFT,Microsoft,1\n,Some private note 2030,5\nVTI,Vanguard,--\n,Account Total,6'),
    [['ticker', 'Some private note 2030'], ['quantity', 'VTI']]);
  eq(left('Symbol,Quantity\nAAPL,10\nMSFT,2'), []);
  // A fund named for its options strategy is still a fund.
  eq(importRows('Symbol,Description,Quantity\nQYLD,Global X NASDAQ 100 Covered Call ETF,20'), [['QYLD', 20, 0]]);
  // Pasted as plain text, and a file with nothing but options.
  eq(left('MSFT\n2\n$460.00\n$920.00\nAAPL 01/15/2027 200.00 C\n2\n$65.00\n$13,000.00'), [['option', 'AAPL 01/15/2027 200.00 C']]);
  const only = parseImportData('Symbol,Quantity,Price\nAAPL 01/15/2027 200.00 C,2,65');
  eq([only.length, only.leftOut.length], [0, 1]);
  ok(/Left out/.test(_leftOutHtml(only.leftOut)) && _leftOutHtml([]) === '');
  const hostile = _leftOutHtml([{ why: 'option', label: '<img src=x onerror=alert(1)>' }]);
  ok(hostile.includes('&lt;img src=x') && !/<img/.test(hostile), 'names are escaped');
});
test('Robinhood option trades are not read as shares', () => {
  const p = parseImportData('"Activity Date","Process Date","Settle Date","Instrument","Description","Trans Code","Quantity","Price","Amount"\n'
    + '"12/1/2026","12/1/2026","12/2/2026","AAPL","Apple","Buy","10","$250.00","($2,500.00)"\n'
    + '"12/2/2026","12/2/2026","12/3/2026","AAPL","Cash Div","CDIV","","","$2.50"\n'
    + '"12/3/2026","12/3/2026","12/4/2026","AAPL","AAPL 1/15/2027 Call $200.00","BTO","2","$65.00","($13,000.00)"');
  eq(p.map(x => [x.symbol, x.shares, x.costBasis]), [['AAPL', 10, 250]]);
  eq(p.leftOut.map(x => x.why), ['option'], 'and the dividend is not worth a mention');
});
test('the trade history under Vanguard positions is not counted on top of them', () => {
  eq(importRows('Account Number,Investment Name,Symbol,Shares,Share Price,Total Value,\n123,VANGUARD TOTAL STOCK,VTI,10,300,3000,\n\n'
    + 'Account Number,Trade Date,Settlement Date,Transaction Type,Transaction Description,Investment Name,Symbol,Shares,Share Price,Principal Amount\n'
    + '123,2026-12-01,2026-12-02,Buy,Buy,VANGUARD TOTAL STOCK,VTI,4,290,-1160'), [['VTI', 10, 0]]);
});

// ---- Buying and selling with cash ----
function tradeWithCash({ start, ticker, shares, cost = '', use = true, quotes = {}, answer = true }) {
  const saved = [portfolio, { ...quoteData }, confirm, refreshAll, fetchOneSymbolNow];
  const $ = id => document.getElementById(id);
  let asked = 0;
  try {
    portfolio = structuredClone(start);
    Object.assign(quoteData, quotes);
    confirm = () => { asked++; return answer; };
    refreshAll = async () => {}; fetchOneSymbolNow = async () => {};
    $('ticker-input').value = ticker; $('shares-input').value = String(shares); $('cost-input').value = String(cost); $('use-cash').checked = use;
    updateUseCash();
    const hint = $('use-cash-hint').textContent;
    addPosition();
    const rows = portfolio.map(p => [displaySymbol(p.symbol), p.shares, p.costBasis]);
    if (JSON.stringify(portfolio) !== JSON.stringify(start)) undo();
    return { rows, asked, hint, undone: JSON.stringify(portfolio) === JSON.stringify(start) };
  } finally {
    ['ticker-input', 'shares-input', 'cost-input'].forEach(id => { $(id).value = ''; }); $('use-cash').checked = false;
    portfolio = saved[0];
    for (const k of Object.keys(quoteData)) delete quoteData[k];
    Object.assign(quoteData, saved[1]);
    confirm = saved[2]; refreshAll = saved[3]; fetchOneSymbolNow = saved[4];
  }
}
const CASH_1000 = { symbol: 'USDUSD=X', shares: 1000, costBasis: 0, purchaseDate: '' };
const HOLD = (symbol, shares, costBasis) => ({ symbol, shares, costBasis, purchaseDate: '' });

test('a buy with cash takes its cost out, and one undo reverses both', () => {
  const r = tradeWithCash({ start: [CASH_1000], ticker: 'KO', shares: 3, cost: 70.1 });
  eq(r.rows, [['CASH', 789.7, 0], ['KO', 3, 70.1]]);
  ok(r.undone && /takes \$210\.30 from cash, leaving \$789\.70/.test(r.hint), r.hint);
  eq(tradeWithCash({ start: [CASH_1000], ticker: 'KO', shares: 3, cost: 70.1, use: false }).rows[0], ['CASH', 1000, 0], 'unticked leaves cash alone');
});
test('a sale puts its proceeds into cash and keeps the basis of what is left', () => {
  const r = tradeWithCash({ start: [CASH_1000, HOLD('KO', 10, 50)], ticker: 'KO', shares: -4, cost: 70 });
  eq(r.rows, [['CASH', 1280, 0], ['KO', 6, 50]]);
  ok(!/short/.test(r.hint), r.hint);
  ok(/You hold 10, so the rest becomes a short/.test(tradeWithCash({ start: [CASH_1000, HOLD('KO', 10, 50)], ticker: 'KO', shares: -12, cost: 70 }).hint));
});
test('a blank cost uses the last price; with no price it asks for one', () => {
  eq(tradeWithCash({ start: [CASH_1000], ticker: 'KO', shares: 2, quotes: { KO: { price: 71 } } }).rows, [['CASH', 858, 0], ['KO', 2, 71]]);
  eq(tradeWithCash({ start: [CASH_1000], ticker: 'KO', shares: 2 }).rows, [['CASH', 1000, 0]], 'nothing changes');
});
test('spending more cash than there is asks first', () => {
  eq(tradeWithCash({ start: [CASH_1000], ticker: 'KO', shares: 20, cost: 70, answer: false }), {
    rows: [['CASH', 1000, 0]], asked: 1,
    hint: 'Buying 20 KO at $70.00 takes $1,400.00 from cash, leaving -$400.00. That is more than the $1,000.00 you have.', undone: true });
  eq(tradeWithCash({ start: [CASH_1000], ticker: 'KO', shares: 20, cost: 70 }).rows[0], ['CASH', -400, 0]);
});
test('a foreign trade moves cash in dollars, or not at all without a rate', () => {
  const had = _fxRates.GBP;
  try {
    _fxRates.GBP = { usd: 1.25 };
    eq(tradeWithCash({ start: [CASH_1000], ticker: 'VOD.L', shares: 100, cost: 80, quotes: { 'VOD.L': { price: 80, currency: 'GBp' } } }).rows[0], ['CASH', 900, 0], 'pence');
    eq(tradeWithCash({ start: [CASH_1000], ticker: 'VOD.L', shares: 100, cost: 80 }).rows, [['CASH', 1000, 0]], 'currency unknown: refused');
  } finally { if (had) _fxRates.GBP = had; else delete _fxRates.GBP; }
  eq(tradeWithCash({ start: [CASH_1000], ticker: 'BRK.B', shares: 1, cost: 480 }).rows[0], ['CASH', 520, 0], 'a share class is not a foreign listing');
});
test('adding cash with the box ticked just adds it, and without cash there is no box', () => {
  eq(tradeWithCash({ start: [CASH_1000], ticker: 'CASH', shares: 50 }).rows, [['CASH', 1050, 0]]);
  eq(tradeWithCash({ start: [HOLD('KO', 1, 50)], ticker: 'KO', shares: 1, cost: 70 }).rows, [['KO', 2, 60]]);
  eq(document.getElementById('use-cash-wrap').style.display, 'none');
});

// ---- Cash in other currencies ----
function withRates(rates, fn) {
  const had = { ..._fxRates };
  try { for (const [c, usd] of Object.entries(rates)) _fxRates[c] = { usd, prev: null, src: 'test', live: true, at: Date.now() }; return fn(); }
  finally { for (const k of Object.keys(_fxRates)) delete _fxRates[k]; Object.assign(_fxRates, had); }
}
const YEN = (n, cost = 0) => HOLD('JPYUSD=X', n, cost);
const TOYOTA = { '7203.T': { price: 3400, currency: 'JPY' } };

test('a listing is paid for from the balance in its own currency, unconverted', () => {
  withRates({ JPY: 0.0064 }, () => {
    const r = tradeWithCash({ start: [CASH_1000, YEN(50000)], ticker: '7203.T', shares: 10, quotes: TOYOTA });
    eq(r.rows, [['CASH', 1000, 0], ['JPY', 16000, 0], ['7203.T', 10, 3400]]);
    ok(r.undone && /takes \u00a534,000 from your JPY, leaving \u00a516,000\./.test(r.hint), r.hint);
    eq(tradeWithCash({ start: [CASH_1000, YEN(50000)], ticker: 'KO', shares: 1, cost: 70 }).rows[0], ['CASH', 930, 0], 'a dollar stock uses dollars');
    eq(tradeWithCash({ start: [YEN(50000)], ticker: 'KO', shares: 1, cost: 64 }).rows[0], ['JPY', 40000, 0], 'or what there is, converted');
  });
  // No rate is needed when the currencies match, nor a quote where the exchange has one currency.
  withRates({}, () => eq(tradeWithCash({ start: [YEN(50000)], ticker: '6758.T', shares: 2, cost: 3000 }).rows[0], ['JPY', 44000, 0]));
  eq(['7203.T', 'SAP.DE', 'KO', 'VOD.L', 'HXT-U.TO', 'SHOP.TO'].map(tradeCurrency), ['JPY', 'EUR', 'USD', null, null, 'CAD']);
});
test('pence come out of pounds, and a sale puts its currency back at today\u2019s rate', () => {
  withRates({ GBP: 1.25, JPY: 0.0064 }, () => {
    eq(tradeWithCash({ start: [HOLD('GBPUSD=X', 500, 0)], ticker: 'VOD.L', shares: 100, cost: 80, quotes: { 'VOD.L': { price: 80, currency: 'GBp' } } }).rows[0], ['GBP', 420, 0]);
    const r = tradeWithCash({ start: [YEN(10000, 0.0068), HOLD('7203.T', 10, 3000)], ticker: '7203.T', shares: -5, cost: 2000, quotes: TOYOTA });
    eq([r.rows[0][1], +r.rows[0][2].toFixed(6)], [20000, 0.0066], 'averaged into a known cost');
  });
});
test('the balance picked in the form is the one used, and currencies buy each other', () => {
  withRates({ JPY: 0.0064, EUR: 1.28 }, () => {
    try {
      _cashPicked = 'JPYUSD=X';
      eq(tradeWithCash({ start: [CASH_1000, YEN(50000)], ticker: 'KO', shares: 1, cost: 64 }).rows.slice(0, 2), [['CASH', 1000, 0], ['JPY', 40000, 0]]);
      eq(_cashPicked, null, 'for one add only');
      _cashPicked = 'JPYUSD=X';
      eq(tradeWithCash({ start: [CASH_1000, YEN(50000)], ticker: 'EUR', shares: 100 }).rows, [['CASH', 1000, 0], ['JPY', 30000, 0], ['EUR', 100, 1.28]]);
      eq(tradeWithCash({ start: [CASH_1000, YEN(50000)], ticker: 'CASH', shares: 50 }).rows, [['CASH', 1050, 0], ['JPY', 50000, 0]], 'a deposit is not an exchange');
    } finally { _cashPicked = null; }
    const over = tradeWithCash({ start: [YEN(36)], ticker: '7203.T', shares: 1, quotes: TOYOTA, answer: false });
    ok(over.asked === 1 && /more than the \u00a536 you have/.test(over.hint), over.hint);
  });
});
test('a currency\u2019s cost typed the wrong way up is pointed out', () => {
  withRates({ JPY: 0.0064, EUR: 1.1 }, () => {
    ok(/looks like JPY per dollar: enter 0\.006369 instead/.test(currencyCostNote('JPYUSD=X', 157)));
    ok(/a cost of \$33\.0000 each looks wrong/.test(currencyCostNote('JPYUSD=X', 33)));
    eq([currencyCostNote('JPYUSD=X', 0.009), currencyCostNote('EURUSD=X', 0.9), currencyCostNote('USDUSD=X', 5), currencyCostNote('KO', 157)], ['', '', '', '']);
    ok(/all 36 use the \$33\.0000 you already had\. 1 JPY is worth/.test(tradeWithCash({ start: [YEN(33, 33)], ticker: 'JPY', shares: 3, use: false }).hint));
  });
});
test('import: cash in another currency stays in it', () => {
  const broker = parseImportData('Symbol,Quantity,Price,Currency\nAAPL,10,260,USD\nCash & Cash Investments,1500,1,EUR\nCash & Cash Investments,900,1,TWD\n');
  eq(broker.map(p => [p.symbol, p.shares]), [['AAPL', 10], ['EURUSD=X', 1500]]);
  eq(broker.leftOut, [{ why: 'currency', label: 'Cash & Cash Investments (TWD)' }]);
  const file = cur => 'Type,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n'
    + 'CARD,2026-12-01 09:00:00,2026-12-02 09:00:00,Cafe,-4.50,0,' + cur + ',COMPLETED,95.50\nTOPUP,2026-12-03 09:00:00,2026-12-03 09:00:00,Top up,20,0,EUR,COMPLETED,115.50\n';
  const one = parseImportData(file('EUR'));
  eq([one[0].symbol, one[0].shares, one.bank.currency], ['EURUSD=X', 115.5, 'EUR']);
  const two = parseImportData(file('GBP'));
  eq([two[0].shares, two.bank.currencies], [null, ['GBP', 'EUR']], 'two currencies have no one balance');
  const none = parseImportData(file('EUR').replace(/EUR/g, 'TWD'));
  eq([none[0].shares, none.bank.balance], [null, null], 'no rate: never read as dollars');
  const uk = parseImportData('Date,Description,Amount,Balance\n03/12/2026,Rent,-500,700\n25/11/2026,Pay,1000,1200\n');
  eq([uk[0].shares, uk.bank.balanceDate], [700, '2026-12-03'], 'day first');
});
test('import: a pasted bank page in pounds is pounds, and other currencies are not added in', () => {
  const p = parseImportData('Everyday Savings ...1234\n\u00a31,234.56\nTravel savings ...5678\n\u20ac50.00\nRainy day savings ...9999\n\u00a3100.00');
  eq([p[0].symbol, p[0].shares], ['GBPUSD=X', 1334.56]);
  eq(p.bank.accounts.map(a => a.code), ['GBP', 'EUR', 'GBP']);
});

// ---- A blank cost basis is unknown, not zero ----
test('merging with a blank cost basis uses the known one for every share', () => {
  eq(mergedCostBasis(2, 0, 3, 460), 460, 'the old shares had none');
  eq(mergedCostBasis(3, 460, 2, 0), 460, 'the new ones have none');
  eq(mergedCostBasis(-2, 0, -3, 460), 460, 'shorts too');
  eq(mergedCostBasis(2, 0, 3, 0), 0, 'neither known stays blank');
  eq(mergedCostBasis(0, 0, 3, 460), 460);
  eq(mergedCostBasis(5, 0, -2, 460), 0, 'a sale price is not a cost');
});
test('the reason is given before, after, and on the row until the cost is edited', () => {
  const r = tradeWithCash({ start: [HOLD('KO', 2, 0), CASH_1000], ticker: 'KO', shares: 3, cost: 70 });
  const why = 'The 2 KO you already had have no cost basis, so all 5 use the $70.00 of the new shares.';
  eq(r.rows[0], ['KO', 5, 70]);
  ok(r.hint.endsWith('leaving $790.00. ' + why), r.hint);
  eq(tradeWithCash({ start: [HOLD('KO', 2, 0)], ticker: 'KO', shares: 3, cost: 70, use: false }).hint, why, 'without cash');
  eq(tradeWithCash({ start: [HOLD('KO', 2, 50)], ticker: 'KO', shares: 3, cost: 70, use: false }).hint, '', 'nothing assumed, nothing said');
  const p = HOLD('KO', 2, 0);
  eq(mergeLot(p, 3, 70), why);
  ok(basisMarkHtml(p).includes('no cost basis'));
  mergeLot(p, 5, 80); eq([p.shares, p.costBasis], [10, 75]); ok(/averaged in\.$/.test(p.basisWhy));
  eq(sanitizePortfolio([p])[0].basisWhy, p.basisWhy, 'kept across a reload');
  ok(!('basisWhy' in sanitizePortfolio([HOLD('KO', 1, 1)])[0]) && !('basisWhy' in sanitizePortfolio([{ ...p, basisWhy: { a: 1 } }])[0]));
  ok(!/<img/.test(basisMarkHtml({ ...p, basisWhy: '"><img src=x>' })), 'escaped');
  mergeLot(p, -10, 90); ok(!p.basisWhy, 'gone with the position');
  const saved = portfolio;
  try { portfolio = [{ ...HOLD('KO', 5, 70), basisWhy: why }]; updateCost('KO', '65'); eq([portfolio[0].costBasis, portfolio[0].basisWhy], [65, undefined]); }
  finally { portfolio = saved; }
});
test('the import preview says which cost bases it assumes, without touching the portfolio', () => {
  const saved = portfolio;
  try {
    portfolio = [HOLD('KO', 2, 0)];
    ok(/all 5 use the \$70\.00/.test(_basisNotesHtml([{ symbol: 'KO', shares: 3, costBasis: 70 }])));
    eq(_basisNotesHtml([{ symbol: 'MSFT', shares: 3, costBasis: 70 }]), '');
    eq(portfolio, [HOLD('KO', 2, 0)]);
  } finally { portfolio = saved; }
});

// ---- Private companies ----
const OPENAI = priv => ({ ...HOLD('OPENAI.PVT', 10, 400), ...(priv ? { priv } : {}) });
const withPrivate = (list, fn) => {
  const before = portfolio;
  portfolio = list;
  for (const k of Object.keys(_privateMarks)) delete _privateMarks[k];
  delete quoteData['OPENAI.PVT'];
  try { syncPrivateQuotes(); return fn(quoteData['OPENAI.PVT']); } finally { portfolio = before; delete quoteData['OPENAI.PVT']; }
};

test('private companies are recognised by name, and ones that have listed give the stock', () => {
  eq(resolveSymbolInput('openai').symbol, 'OPENAI.PVT');
  eq(resolveSymbolInput('Epic Games.pvt').symbol, 'EPICGAMES.PVT');
  eq(resolveSymbolInput('SpaceX').symbol, 'SPCX');
  eq(resolveSymbolInput('Anthropic').symbol, 'ANT');
  eq(displaySymbol('OPENAI.PVT'), 'OPENAI');
  eq(quoteName('OPENAI.PVT', null), 'OpenAI');
  eq(assetClassOf('OPENAI.PVT'), 'private');
  eq([isNonStock('OPENAI.PVT'), _isForeignTicker('OPENAI.PVT'), _isForeignTicker('VOD.L')], [true, false, true]);
});
test('a private holding is worth its cost until a price is set, then that price', () => {
  withPrivate([OPENAI()], q => { eq(q.price, 400); ok(/held at what they cost/.test(q.privNote)); eq(q.change, null); });
  withPrivate([OPENAI({ price: 992.06, date: '2026-11-20' })], q => { eq(q.price, 992.06); eq(q.priceEstimated, false); });
  withPrivate([{ ...OPENAI(), costBasis: 0 }], q => eq(q, undefined));
});
test('the market moves a private price by ratio, and its own number is never the price', () => {
  withPrivate([OPENAI({ price: 1000, date: '2026-11-20', live: true, val: 1250 })], q => {
    eq(q.price, 1000);                       // no market reading yet: the price as set
    _privateMarks['io:OAI'] = 1500;
    syncPrivateQuotes();
    const live = quoteData['OPENAI.PVT'];
    eq([live.price, live.priceEstimated], [1200, true]);
    ok(/up 20\.0%/.test(live.privNote) && /\$1\.25T to \$1\.50T/.test(live.privNote), live.privNote);
    delete _privateMarks['io:OAI'];
    syncPrivateQuotes();
    eq(quoteData['OPENAI.PVT'].price, 1200); // an outage keeps the last estimate
  });
});
test('with no company value given, the price is measured from the first reading', () => {
  withPrivate([OPENAI({ price: 1000, date: '', live: true })], () => {
    _privateMarks['io:OAI'] = 1600;
    syncPrivateQuotes();
    eq([quoteData['OPENAI.PVT'].price, portfolio[0].priv.val], [1000, 1600]);
    _privateMarks['io:OAI'] = 800;
    syncPrivateQuotes();
    eq(quoteData['OPENAI.PVT'].price, 500);
  });
});
test('a saved private price survives a reload, and junk in one does not', () => {
  const kept = sanitizePortfolio([OPENAI({ price: 1000, date: '2026-11-20', live: true, val: 1250 })])[0];
  eq(kept.priv, { price: 1000, date: '2026-11-20', live: true, val: 1250 });
  eq(sanitizePortfolio([OPENAI({ price: -5 })])[0].priv, undefined);
  eq(sanitizePortfolio([OPENAI({ price: 5, date: '"><img>' })])[0].priv, { price: 5, date: '' });
  eq(sanitizePortfolio([{ ...HOLD('AAPL', 1, 1), priv: { price: 9 } }])[0].priv, undefined);
});
test('a private holding imports by name, with the price in the file', () => {
  const [row] = parseImportData('Symbol,Shares,Cost Basis Per Share,Last Price\nDATABRICKS.PVT,100,90,150');
  eq([row.symbol, row.shares, row.costBasis, row.lastPrice], ['DATABRICKS.PVT', 100, 90, 150]);
});
test('no stock source is asked about a private company', async () => {
  const asked = [], was = fetch;
  fetch = async (u, o) => { asked.push(String(u) + ' ' + ((o && o.body) || '')); throw new Error('offline'); };
  const before = portfolio;
  portfolio = [OPENAI({ price: 1000, date: '' })];
  try { await fetchFxQuotes(['OPENAI.PVT']); await fetchKrakenStockQuotes(['OPENAI.PVT']); await fetchOneSymbolNow('OPENAI.PVT'); }
  finally { fetch = was; portfolio = before; delete quoteData['OPENAI.PVT']; }
  eq(asked, []);
});
test('sharing keeps a private price, and a date that has no cost beside it', () => {
  const $ = id => document.getElementById(id), was = [portfolio, confirm, refreshAll, window.location.hash];
  const start = [OPENAI({ price: 1000, date: '2026-11-20', live: true, val: 1250 }), { symbol: 'KO', shares: 3, costBasis: 0, purchaseDate: '2024-01-15' }];
  try {
    portfolio = structuredClone(start);
    sharePortfolio();
    portfolio = []; confirm = () => true; refreshAll = async () => {};
    window.location.hash = '#p=' + $('share-url').value.split('#p=')[1];
    loadFromURL();
    eq(portfolio, start);
  } finally { [portfolio, confirm, refreshAll] = was; window.location.hash = was[3]; delete quoteData['OPENAI.PVT']; }
});

// ---- Seoul, Tokyo and London ----
// Lines as the service sent them on 2026-12-25 (London's Chinese name left out).
const TENCENT = [
  'v_kr005930="352~Samsung Electronics Co., Ltd.~005930.KS~183700~180800~184100~13599728~~~~~~~~~~~~~~~~~~~~~~~~2026-12-24 14:30:03~2900~1.60398~185000~181600~~13599728~~~~~~~~~11962410.4354~Samsung Electronics Co., Ltd.~~374500~111100~~~~~~~~~~~~~~~~~~~~~~";',
  'v_jp7203="351~Toyota Motor Corp.~7203.T~3549~3551~3572~5809200~~~~~~~~~~~~~~~~~~~~~~~~2026-12-25 13:38:35~-2~-0.05632216~3595~3543~~5809200~~~~~~~~~418010.4422~Toyota Motor Corp.~~4000~2686~~~~~~~~~~~~~~~~~~~~~~";',
  'v_ukVOD="300~x~VOD~127.05~126.70~126.30~8200319~0~0~110.00~6000~0~0~0~0~0~0~0~0~128.65~3295~0~0~0~0~0~0~0~0~~2026-12-24 13:30:00~0.35~0.28~127.60~126.30~GBX~8200319~783650037~0.04~-5.65~~-88.85~0~1.03~~29253.38824~Vodafone Group Public Limited Company~-22.50~130.14~92.55~2705~0.66~3.10~373.71293~33.87~3.29~GP~";',
  'v_ukCSPX="300~x~CSPX~799.88~792.88~799.08~33949~0~0~785.00~16~0~0~0~0~0~0~0~0~807.00~165~0~0~0~0~0~0~0~0~~2026-12-24 17:10:22~7.00~0.88~804.65~798.60~USD~33949~13986050~0.02~~~~0~0.76~~1553.54257~iShares Core S&P 500 UCITS ETF~~804.65~798.60~-149~~~1553.54257~~~GP-ETF~";',
].join('\n');
// In GBK, as the service answers: Node can only read that, so look each character up.
function gbk(text) {
  const read = new TextDecoder('gbk'), codes = new Map(), want = new Set([...text].filter(c => c.charCodeAt(0) > 127));
  for (let a = 0x81; want.size && a < 0xff; a++) for (let b = 0x40; b < 0xff; b++) {
    const c = read.decode(new Uint8Array([a, b]));
    if (want.has(c) && !codes.has(c)) codes.set(c, [a, b]);
  }
  return new Uint8Array([...text].flatMap(c => codes.get(c) || c.charCodeAt(0))).buffer;
}
async function withTencent(fn, body = TENCENT) {
  const had = fetch, asked = [];
  for (const k of Object.keys(_intlCache)) delete _intlCache[k];
  _intlSkipUntil = 0; _intlFails = 0;   // earlier tests refresh with no network
  fetch = async url => { asked.push(url); return { ok: true, status: 200, arrayBuffer: async () => gbk(body) }; };
  try { return await fn(asked); } finally { fetch = had; for (const k of Object.keys(_intlCache)) delete _intlCache[k]; }
}
test('listings in Seoul, Tokyo and London have a direct source, others do not', () => {
  eq(['005930.KS', '247540.KQ', '7203.T', '285A.T', 'VOD.L', 'BP.L', 'BT-A.L', 'III.L'].map(_intlCode),
    ['kr005930', 'kr247540', 'jp7203', 'jp285A', 'ukVOD', 'ukBP.', 'ukBT.A', 'ukIII']);
  eq(['AAPL', 'SHOP.TO', '2330.TW', 'BRK.B', 'BTC-USD', 'JPYUSD=X', 'ACME.PVT', '5930.KS', ''].map(_intlCode), Array(9).fill(null));
});
test('one request prices all of them, each in its own currency', () => withTencent(async asked => {
  const syms = ['005930.KS', '7203.T', 'VOD.L', 'CSPX.L', '069500.KS', 'AAPL'];
  const r = await fetchIntlQuotes(syms);
  eq(asked, ['https://qt.gtimg.cn/q=kr005930,jp7203,ukVOD,ukCSPX,kr069500']);
  eq(Object.keys(r.data), syms.slice(0, 4), 'a fund it does not list is left for Yahoo');
  const q = r.data;
  eq([q['005930.KS'].name, q['005930.KS'].price, q['005930.KS'].change, q['005930.KS'].currency, q['005930.KS'].wk52High], ['Samsung Electronics Co., Ltd.', 183700, 2900, 'KRW', 374500]);
  eq([q['VOD.L'].currency, q['VOD.L'].wk52High, q['CSPX.L'].currency, q['CSPX.L'].marketCap], ['GBp', null, 'USD', null]);
  ok(delayMarkHtml(q['7203.T'], '7203.T').includes('Tokyo price from Tencent'));
  await fetchIntlQuotes(syms); eq(asked.length, 1, 'asked again only after a while');
  withRates({ KRW: 1 / 1334, GBP: 1.28 }, () => {
    ok(Math.abs(mktCapUsd(q['005930.KS']) / 8.97e11 - 1) < 0.01, 'about $897B');
    ok(Math.abs(mktCapUsd(q['VOD.L']) / 3.74e10 - 1) < 0.01, 'pounds, not pence');
  });
}));
test('an answer that is not quotes prices nothing', () => withTencent(async () => {
  eq(await fetchIntlQuotes(['005930.KS']), null);
}, 'v_pv_none_match="1";<html>'));
test('a bare number is a ticker in Seoul or Tokyo', () => {
  eq(['005930', '0126Z0', '7203', '285A', '=005930'].map(t => resolveSymbolInput(t).symbol), ['005930.KS', '0126Z0.KS', '7203.T', '285A.T', '005930.KS']);
  eq(['0700', '12', '9988.HK', '7203.US', 'AAPL'].map(t => resolveSymbolInput(t).symbol), ['0700', '12', '9988.HK', '7203', 'AAPL']);
});
test('won and yen prices have no decimals they do not need', () => {
  const had = { ...quoteData };
  try {
    quoteData['005930.KS'] = { currency: 'KRW' }; quoteData['9432.T'] = { currency: 'JPY' };
    eq([fmtPx('005930.KS', 71500), fmtPx('9432.T', 182.3), fmtChg('005930.KS', 2900, 183700), fmtPx('KO', 70), fmtPx('6758.T', 4255)], ['71,500', '182.3', '2,900', '70.00', '4,255']);
  } finally { for (const k of Object.keys(quoteData)) delete quoteData[k]; Object.assign(quoteData, had); }
});

// ---- Totals in another currency ----
function shownIn(code, fn) { const had = displayCode; try { displayCode = code; return fn(); } finally { displayCode = had; } }
test('totals are shown in the chosen currency, and in dollars until there is a rate', () => {
  withRates({ KRW: 0.00075, GBP: 1.25 }, () => {
    eq([fmtTotal(1234.5), fmtBig(2e9), fmtWhole(-1234.5)], ['$1,234.50', '$2.00B', '$1,235']);
    shownIn('KRW', () => {
      eq([fmtTotal(750), fmtTotal(-7.5), fmtTotal(null), fmtWhole(750)], ['\u20a91,000,000', '-\u20a910,000', '\u2014', '\u20a91,000,000']);
      eq(fmtBig(9e11), '\u20a91200.00T');
      eq(_compactDollars(2.5e12), '\u20a92.5T');
      eq(fmtDollar(5), '$5.00', 'a cash balance in dollars stays in dollars');
    });
    shownIn('KRW', () => eq([fmtWhole(138375), fmtWhole(2e6)], ['\u20a9184.5M', '\u20a92.67B'], 'large amounts are shortened in the charts'));
    shownIn('GBP', () => eq(fmtTotal(125), '\u00a3100.00'));
  });
  withRates({}, () => shownIn('KRW', () => eq(fmtTotal(750), '$750.00')));
});
test('money gains against the currency it is counted in', () => {
  withRates({ KRW: 0.00080, JPY: 0.0064 }, () => {
    _fxRates.KRW.prev = 0.00075;
    const day = (symbol, price, change, shares) => positionFigures({ symbol, shares, costBasis: 0 }, { price, change }).dayPL;
    eq([day('KRWUSD=X', 0.0008, 0.00005, 1e6), day('USDUSD=X', 1, 0, 1000)], [50, 0], 'in dollars');
    shownIn('KRW', () => {
      eq(day('KRWUSD=X', 0.0008, 0.00005, 1e6), 0, 'won do not move against won');
      eq(fmtTotal(day('USDUSD=X', 1, 0, 1000)), '-\u20a983,333', '1,000 dollars: 1,333,333 won yesterday, 1,250,000 now');
      eq(day('KO', 70, 1, 10), 10, 'a stock keeps its price change');
    });
  });
});
test('the value history uses each day\u2019s own rate', () => {
  withRates({ KRW: 0.0008 }, () => shownIn('KRW', () => {
    const had = _dispHist;
    try {
      _dispHist = { code: 'KRW', days: ['2026-12-01', '2026-12-04'], usd: [0.0007, 0.00075] };
      eq(['2026-11-20', '2026-12-01', '2026-12-03', '2026-12-06'].map(_histRate), [0.0007, 0.0007, 0.0007, 0.00075]);
      _dispHist = null; eq(_histRate('2026-12-01'), 0.0008);
    } finally { _dispHist = had; }
  }));
});

// ---- Files from Korean, Japanese and UK brokers ----
const holdings = text => parseImportData(text).map(p => [p.symbol, p.shares, p.costBasis, p.currency]);
test('import: Korean column names, and codes with an A, a name or lost zeros', () => {
  eq(holdings('종목코드,종목명,보유수량,매입단가,현재가(원),평가금액\nA005930,삼성전자,10,"71,500","183,700","1,837,000"\n5380,현대차,2,₩250000,326500,653000\n069500 KODEX 200,KODEX 200,5,30000,40000,200000\n합계,,,,,2690000\n'),
    [['005930.KS', 10, 71500, 'KRW'], ['005380.KS', 2, 250000, 'KRW'], ['069500.KS', 5, 30000, 'KRW']]);
  eq(holdings('종목코드,종목명,잔고수량,평균단가,통화\n005930,삼성전자,3,70000,KRW\nAAPL,애플,2,180,USD\n').map(r => r.slice(0, 3)), [['005930.KS', 3, 70000], ['AAPL', 2, 180]]);
});
test('import: Japanese column names, with units and full-width digits', () => {
  eq(holdings('銘柄コード,銘柄名,保有数量［株］,平均取得価額［円］,現在値［円］\n７２０３,トヨタ自動車,100,"2,450.5","3,549"\n285A,キオクシア,10,8000,8852\n'),
    [['7203.T', 100, 2450.5, 'JPY'], ['285A.T', 10, 8000, 'JPY']]);
});
test('import: a file in EUC-KR, Shift_JIS or Windows-1252 is read as such', () => {
  const buf = (...b) => new Uint8Array(b.flatMap(x => typeof x === 'string' ? [...x].map(c => c.charCodeAt(0)) : x)).buffer;
  eq(_decodeFile(buf([0xC1, 0xBE, 0xB8, 0xF1], ',1')), '종목,1');
  eq(_decodeFile(buf([0x96, 0xC1, 0x95, 0xBF], ',1')), '銘柄,1');
  eq(_decodeFile(buf('Value (', [0xA3], ')')), 'Value (\u00a3)');
  eq(_decodeFile(new TextEncoder().encode('銘柄 \u00a3').buffer), '銘柄 \u00a3');
});
test('import: a UK file means London, and its pounds become pence once the quote says so', () => {
  const file = 'Code,Stock,Units held,Price (pence),Value (\u00a3),Cost (\u00a3)\nVOD,Vodafone,1000,127.05,1270.50,900.00\nVUSA,Vanguard S&P 500,10,10960,1096.00,800\nBP.,BP,100,561.7,561.70,500\n';
  const got = parseImportData(file);
  eq(got.map(p => [p.symbol, p.shares, p.costBasis, p.costCcy]), [['VOD.L', 1000, 0.9, 'GBP'], ['VUSA.L', 10, 80, 'GBP'], ['BP.L', 100, 5, 'GBP']]);
  const had = [portfolio, { ...quoteData }];
  try {
    portfolio = sanitizePortfolio(got);
    _settleCostUnits(); eq(portfolio[0].costBasis, 0.9, 'no quote yet');
    quoteData['VOD.L'] = { price: 127.05, currency: 'GBp' }; quoteData['VUSA.L'] = { price: 109.6, currency: 'GBP' };
    _settleCostUnits(); _settleCostUnits();
    eq(portfolio.map(p => [p.costBasis, p.costCcy]), [[90, undefined], [80, undefined], [5, 'GBP']]);
  } finally { portfolio = had[0]; for (const k of Object.keys(quoteData)) delete quoteData[k]; Object.assign(quoteData, had[1]); }
  _importKeepTickers = true;
  try { eq(parseImportData(file)[0].symbol, 'VOD', 'unless told to keep the tickers'); } finally { _importKeepTickers = false; }
});
test('import: a row\u2019s own currency says which market a bare code is in', () => {
  eq(holdings('Symbol,Quantity,Average Cost,Currency\nVOD,100,0.95,GBP\n9988,10,80,HKD\n2330,5,1000,TWD\n7203,1,3000,JPY\nVOD,3,10,USD\nGBP,50,,GBP\n').map(r => r[0]),
    ['VOD.L', '9988.HK', '2330.TW', '7203.T', 'VOD', 'GBPUSD=X']);
  eq(holdings('Symbol,Quantity,Average Cost,Currency\nVOD.L,100,95,GBp\nBT-A.L,1,150,GBp\n').map(r => r.slice(0, 3)), [['VOD.L', 100, 95], ['BT-A.L', 1, 150]], 'our own export is unchanged');
});
test('a cost still waiting for its unit is compared in the listing\u2019s unit', () => {
  withRates({ GBP: 1.25 }, () => {
    const pos = { symbol: 'VOD.L', shares: 1000, costBasis: 0.9, costCcy: 'GBP' };
    eq(Math.round(positionFigures(pos, { price: 127, change: 1, currency: 'GBp' }).totalPL * 100) / 100, 462.5);
  });
});

// ---- China and Hong Kong ----
const TENCENT_CN = [
  'v_sh600519="1~贵州茅台~600519~1534.17~1526.75~1518.75~16111~10112~5997~1532.60~1~1532.53~1~1532.52~1~1532.49~1~1532.48~2~1534.17~6~1534.18~1~1534.26~1~1534.90~5~1534.99~1~~20261225140802~7.42~0.49~1537.70~1518.00~1534.17/16111/2465756070~16111~246576~0.13~23.34~~1537.70~1518.00~1.29~19178.38~19178.38~8.02~1679.43~1374.08~0.68~-8~1530.50~22.31~23.30~~~-0.11~246575.6070~0.0000~0~   A~GP-A~15.91~1.17~3.50~30.29~26.74~1539.75~1125.41~1.17~6.04~26.64~1250081601~1250081601~-40.00~9.10~1250081601~~~12.76~0.14~~CNY~0~___D__F__N~1536.00~-42~";',
  'v_hk00700="100~腾讯控股~00700~359.000~360.600~356.800~10113183.0~0~0~359.000~0~0~0~0~0~0~0~0~0~359.000~0~0~0~0~0~0~0~0~0~10113183.0~2026/12/24 11:59:59~-1.600~-0.44~361.600~355.800~359.000~10113183.0~3621857086.630~0~13.11~~0~0~1.61~32635.1037~32635.1037~TENCENT~1.48~633.700~333.000~0.46~-39.79~0~0~0~0~0~11.87~2.31~0.11~100~-39.53~4.97~GP~19.38~10.24~2.75~5.28~-16.90~9090558139.00~9090558139.00~11.82~5.316~358.132~-28.59~HKD~1~50";',
].join('\n');
test('Shanghai is priced live, Hong Kong delayed, and volume is in shares', () => withTencent(async asked => {
  const { data } = await fetchIntlQuotes(['600519.SS', '0700.HK', '300750.SZ', '80700.HK']);
  eq(asked, ['https://qt.gtimg.cn/q=sh600519,hk00700,sz300750,hk80700']);
  const m = data['600519.SS'], t = data['0700.HK'];
  eq([m.price, m.currency, m.volume, m.wk52High, m.delayedBy, m.marketCap], [1534.17, 'CNY', 1611100, null, null, 19178.38 * 1e8]);
  eq([m.name, quoteName('600519.SS', m), quoteName('600519.SS', { name: 'Kweichow Moutai' })], ['600519.SS', '贵州茅台', 'Kweichow Moutai']);
  eq([t.price, t.currency, t.volume, t.wk52High, t.delayedBy, t.name], [359, 'HKD', 10113183, null, 20, 'TENCENT']);
  const old = { price: 1500, delayedBy: 15, delayedNote: 'x', perf1Y: 3 };
  _applyIntlPrice(old, m); eq([old.price, old.delayedBy, old.delayedNote, old.perf1Y], [1534.17, null, null, 3]);
  eq(fmtPx('510300.SS', 3.984), '3.984'); eq(fmtPx('600519.SS', 1534.1), '1,534.10');
}, TENCENT_CN));
test('Chinese and Hong Kong codes, as they are written there', () => {
  eq(['600519', '688981', '600519.SH', 'SH600519', 'SZ000001', 'SZ.300750', '00700', '700.HK', 'HK.00700', '0700.HK', '300750.SZ', '80700.HK', '005930', '000660'].map(t => resolveSymbolInput(t).symbol),
    ['600519.SS', '688981.SS', '600519.SS', '600519.SS', '000001.SZ', '300750.SZ', '0700.HK', '0700.HK', '0700.HK', '0700.HK', '300750.SZ', '80700.HK', '005930.KS', '000660.KS']);
  eq(['600519.SS', '900901.SS', '200002.SZ', '0700.HK', '80700.HK'].map(tradeCurrency), ['CNY', 'USD', 'HKD', 'HKD', 'CNY']);
});
test('import: Chinese column names, in tabs, with Hong Kong shares among them', () => {
  eq(holdings('证券代码\t证券名称\t股票余额\t可用余额\t成本价\t市价\t市值\n="600519"\t贵州茅台\t100\t100\t1400.5\t1534.17\t153417\n858\t五粮液\t200\t200\t70\t75.8\t15160\n300750\t宁德时代\t10\t10\t180\t206.33\t2063.3\n00700\t腾讯控股\t100\t100\t300\t359\t35900\n合计\t\t\t\t\t\t206540\n'),
    [['600519.SS', 100, 1400.5, 'CNY'], ['000858.SZ', 200, 70, 'CNY'], ['300750.SZ', 10, 180, 'CNY'], ['0700.HK', 100, 300, 'HKD']]);
  eq(holdings('代码,名称,数量,平均成本,币种\n700,腾讯,100,300,港币\n000001,平安银行,100,10,人民币\nAAPL,苹果,5,200,美元\n').map(r => [r[0], r[3]]), [['0700.HK', 'HKD'], ['000001.SZ', 'CNY'], ['AAPL', 'USD']]);
  eq(holdings('股票代號,股票名稱,數量,平均成本\n00700,騰訊,100,300\n').map(r => r[0]), ['0700.HK']);
  eq(_decodeFile(new Uint8Array([0xD6, 0xA4, 0xC8, 0xAF, 0xB4, 0xFA, 0xC2, 0xEB]).buffer), '证券代码');
});
test('import: a sale is a sale in Korean, Japanese and Chinese', () => {
  const net = text => holdings(text).map(r => [r[0], r[1]]);
  eq(net('종목코드,매매구분,수량,매입단가\n005930,매수,10,70000\n005930,매도,4,80000\n'), [['005930.KS', 10], ['005930.KS', -4]]);
  eq(net('銘柄コード,売買区分,数量,取得単価\n7203,現物買,100,2400\n7203,現物売,40,2500\n'), [['7203.T', 100], ['7203.T', -40]]);
  eq(net('证券代码,操作,数量,成本价\n600519,买入,100,1400\n600519,卖出,50,1500\n'), [['600519.SS', 100], ['600519.SS', -50]]);
});
test('a redraw writes only what is different in a cell', () => {
  const cell = (was, now) => {
    const log = [], td = { firstChild: { set data(v) { log.push('text ' + v); } }, set className(v) { log.push('class ' + v); }, replaceWith() { log.push('replaced'); }, querySelector: () => ({ value: '5', defaultValue: '10' }) };
    const tr = { _cells: [was], children: [td] };
    _patchCell(tr, 0, now); eq(tr._cells[0], now);
    return log;
  };
  const krw = '<span class="ccy" data-why="Quoted in won > x">KRW</span>';
  eq(cell('<td class="pos">1.00</td>', '<td class="pos">1.00</td>'), []);
  eq(cell('<td class="pos">1.00</td>', '<td class="neg">0.99</td>'), ['class neg', 'text 0.99']);
  eq(cell('<td class="pos">70,000' + krw + '</td>', '<td class="pos">70,100' + krw + '</td>'), ['text 70,100']);
  eq(cell('<td>70,000' + krw + '</td>', '<td>70,100</td>'), ['replaced']);
  eq(cell('<td data-why="a > b">1</td>', '<td data-why="a > c">1</td>'), ['replaced']);
  eq(cell('<td>A &amp; B</td>', '<td>A</td>'), ['replaced']);
  // Typed and turned down: the HTML is the same, the field is not.
  eq(cell('<td><input value="10"></td>', '<td><input value="10"></td>'), ['replaced']);
});
// Tencent's own answer on 2026-12-28, cut to the fields it needs.
const TENCENT_US = 'v_usEQIX="200~易昆尼克斯~EQIX.OQ~1077.65~1072.96~1072.90~397645~0~0~1075.95~10~0~0~0~0~0~0~0~0~1078.56~10~0~0~0~0~0~0~0~0~~2026-12-28 16:00:01~4.69~0.44~1078.00~1071.10~USD~397645~427986502~0.40~64.72~~78.32~~0.64~931.77115~1066.74761~Equinix, Inc.~16.65~1113.01~740.33~0~7.34";\n' +
  'v_usVOO="200~标普500~VOO.AM~679.22~680.68~677.22~6277628~0~0~678.75~40~0~0~0~0~0~0~0~0~678.84~280~0~0~0~0~0~0~0~0~~2026-12-28 16:00:01~-1.46~-0.21~679.57~675.60~USD~6277628~4254960268~~~~~~0.58~~~Vanguard Index Funds S&P 500 Etf Usd~~716.31~573.56~-240";';
test('without a key, a US stock Kraken has no token for comes from Tencent', () => withTencent(async asked => {
  const r = await fetchUsQuotes(['EQIX', 'AAPL', 'VOO', 'ZZZZQ', 'BTC-USD', 'VOD.L', 'SHOP.TO', 'JPYUSD=X', 'ACME.PVT'], { data: { AAPL: { price: 1, prevClose: 1 } } });
  eq(asked, ['https://qt.gtimg.cn/q=usEQIX,usVOO,usZZZZQ'], 'nothing that is priced already, or not a US listing');
  eq(Object.keys(r.data), ['EQIX', 'VOO']);
  const q = r.data.EQIX;
  eq([q.price, q.prevClose, q.name, q.marketCap, q.volume, q.wk52High, q.delayedBy, q.currency || null], [1077.65, 1072.96, 'Equinix, Inc.', 1066.74761 * 1e8, 397645, null, 15, null]);
  eq(+q.change.toFixed(2), 4.69); eq(r.data.VOO.marketCap, null);
  ok(!/min behind/.test(delayMarkHtml(q, 'EQIX')));
}, TENCENT_US));
test('with a key, Tencent is not asked about US stocks', () => withTencent(async asked => {
  const had = _hasStockKey; _hasStockKey = () => true;
  try { eq([await fetchUsQuotes(['EQIX'], null), asked], [null, []]); } finally { _hasStockKey = had; }
}, TENCENT_US));
test('share classes are written the way each source wants them', () => {
  eq(['BRK.B', 'BRK-B', 'BF.B', 'AAPL', 'VOD.L', '7203.T', 'GC=F'].map(_usCode), ['usBRK.B', 'usBRK.B', 'usBF.B', 'usAAPL', null, null, null]);
});
test('a currency can be typed by name', () => {
  eq(['yen', 'Euro', 'YUAN', 'won', 'pound'].map(s => resolveSymbolInput(s).symbol), ['JPYUSD=X', 'EURUSD=X', 'CNYUSD=X', 'KRWUSD=X', 'GBPUSD=X']);
  eq(['RAND', 'REAL', 'CNH'].map(s => resolveSymbolInput(s).symbol), ['RAND', 'REAL', 'CNH'], 'these are listed companies');
  ok(/useCurrencyFor\('YEN'\)/.test(rowStatusHtml('YEN', {}, false)));
});
test('a token row takes the official close from Tencent, and says so once', () => withTencent(async asked => {
  const had = [portfolio, _closeBefore], sym = 'EQIX';
  try {
    portfolio = [{ symbol: sym, shares: 1, costBasis: 1 }];
    _closeBefore = () => Date.parse('2026-12-28T21:00:00Z');
    const tok = { price: 1080, prevClose: 1079, _closeFromToken: true, tokenNote: 'Price of EQIXx on Kraken.' + _XSTOCK_CLOSE_NOTE };
    quoteData[sym] = tok;
    eq(await fetchUsQuotes([sym], { data: { EQIX: tok } }), null, 'its price stays the token\u2019s');
    applyUsCloses();
    eq([tok.price, tok.prevClose, +tok.change.toFixed(2), tok.tokenNote, tok._closeFromToken], [1080, 1077.65, 2.35, 'Price of EQIXx on Kraken.', false]);
    await fetchUsQuotes([sym], { data: { EQIX: { ...tok, prevClose: null } } }); eq(asked.length, 1, 'asked once a session');
    _closeBefore = () => Date.parse('2026-12-24T18:00:00Z'); eq(_usAnchor(sym), 1072.96, 'in the session it is the previous close');
    _closeBefore = () => Date.parse('2026-12-29T21:00:00Z'); eq(_usAnchor(sym), null, 'too old for the session after');
  } finally { [portfolio, _closeBefore] = had; delete quoteData[sym]; delete _usCloses[sym]; }
}, TENCENT_US));
