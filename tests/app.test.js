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
      [['AAPL', 10, 150], ['SPAXX', 500, 0]]],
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
  delete quoteData.OLD; _enrichDay = null;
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
