// Zero-cost, keyless live clock (IST) + Weather / News / Market grounding for Edge runtime.
// Uses only standard Web APIs (fetch, AbortController, Intl.DateTimeFormat).

const IST_TZ = 'Asia/Kolkata';
const FETCH_TIMEOUT_MS = 3_400;
const WEATHER_TTL_MS = 5 * 60_000;
const NEWS_TTL_MS = 5 * 60_000;
const MARKET_TTL_MS = 2 * 60_000;
const UA = 'Mozilla/5.0 (compatible; DashboardOneAI/1.0)';

const webCache = new Map();
function cacheGet(key, ttl) {
  const hit = webCache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.val;
  return null;
}
function cacheSet(key, val) {
  webCache.set(key, { at: Date.now(), val });
  if (webCache.size > 120) {
    const oldest = webCache.keys().next().value;
    if (oldest) webCache.delete(oldest);
  }
}

export function istDayKey(ts = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ts));
}

export function formatIstShort(ts) {
  const d = ts instanceof Date ? ts : new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const datePart = new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ, day: 'numeric', month: 'short',
  }).format(d);
  const timePart = new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ, hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(d).toUpperCase();
  return `${datePart}, ${timePart} IST`;
}

export function formatIstNow(ts = Date.now()) {
  const d = new Date(ts);
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ,
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (t) => (parts.find((p) => p.type === t)?.value || '');
  const hour24 = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  const weekday = get('weekday');
  const time12 = new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ, hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(d).toUpperCase();
  const time24 = `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const mins = hour24 * 60 + minute;
  const isWeekday = !/^(Saturday|Sunday)$/i.test(weekday);
  const isNseOpen = isWeekday && mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
  return {
    dateIso: istDayKey(ts),
    weekday,
    time12,
    time24,
    isNseOpen,
    display: `${weekday}, ${get('day')} ${get('month')} ${get('year')}, ${time12} (${time24} IST, UTC+05:30)`,
  };
}

async function fetchText(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: '*/*' },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const txt = await fetchText(url, timeoutMs);
  return JSON.parse(txt);
}

const WMO_CODES = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Depositing rime fog',
  51: 'Light drizzle', 53: 'Moderate drizzle', 55: 'Dense drizzle',
  56: 'Light freezing drizzle', 57: 'Dense freezing drizzle',
  61: 'Light rain', 63: 'Moderate rain', 65: 'Heavy rain',
  66: 'Light freezing rain', 67: 'Heavy freezing rain',
  71: 'Light snow', 73: 'Moderate snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Light rain showers', 81: 'Moderate rain showers', 82: 'Violent rain showers',
  85: 'Light snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Severe thunderstorm with hail',
};

const WEATHER_RE = /\b(weather|temperature|temp\b|forecast|rain(?:ing|fall|y)?|humidity|wind(?:\s+speed)?|monsoon|heat\s*wave|sunny|cloudy|overcast|storm|cyclone|feels\s+like|umbrella|climate)\b/i;
const NEWS_RE = /\b(news|headlines?|latest\s+(?:updates?|developments?|stories?)|breaking|current\s+events?|what(?:'s|\s+is)\s+happening|what\s+happened|today'?s\s+(?:news|headlines)|world\s+news|india\s+news|business\s+news|tech\s+news|steel\s+news|cricket|ipl|election|budget|rbi|repo\s+rate|inflation|gdp|us\s+fed|federal\s+reserve|tariff|geopolit)\b/i;
const MARKET_STRONG_RE = /\b(nifty|bank\s*nifty|sensex|bse|nse|dow\s*jones|s&p\s*500?|sp500|nasdaq|share\s+price|stock\s+price|stock\s+market|share\s+market|equity\s+market|market\s+today|markets?\s+today|how\s+is\s+the\s+market|how\s+are\s+markets|gold\s+(?:price|rate)|silver\s+(?:price|rate)|crude(?:\s+oil)?|brent|wti|oil\s+price|copper\s+price|iron\s+ore|usd\s*(?:to|\/|-)?\s*inr|inr\s*(?:to|\/|-)?\s*usd|dollar\s+(?:rate|price|to\s+rupee)|rupee\s+(?:rate|vs)|euro\s+(?:rate|to\s+inr)|forex|exchange\s+rate|bitcoin|btc|ethereum|eth\b|crypto|jindalstel|tatasteel|jswsteel|bullion|mcx|indices|index\s+today|stocks?\s+today)\b/i;
const MARKET_SOFT_RE = /\b(stock|stocks|share|shares|market|markets|gold|silver|oil|commodity|commodities|steel\s+price|rebar|hrc\s+price|ticker)\b/i;
const INTERNAL_PLANT_ONLY_RE = /\b(zstk|slab\s*stock|plate\s*stock|pm\s*stock|free\s*stock|stock\s*age|stock\s*aging|opening\s*stock|closing\s*stock|rm\s*stock|fg\s*stock|yard|batch|so\s*no|ebtp|btr|btp|rake|balance\s*heat|tph|vdo|sob\s*share|freight\s*rate|tolerance|clubbing|order\s*status|plate\s*tracker|tag(?:ging)?\s*plate)\b/i;

function extractWeatherCity(text) {
  const raw = String(text || '').replace(/[?!.,]+/g, ' ').trim();
  const skip = new Set([
    'today', 'now', 'tomorrow', 'tonight', 'here', 'there', 'outside', 'currently',
    'this', 'week', 'morning', 'evening', 'night', 'afternoon', 'right', 'like',
    'the', 'my', 'our', 'city', 'place', 'area', 'india', 'weather', 'forecast',
    'temperature', 'temp', 'rain', 'is', 'at', 'in', 'for', 'of', 'what', 'how',
    'whats', 'please', 'tell', 'me', 'check', 'show', 'give', 'will', 'it', 'be',
  ]);
  const clean = (s) => s.trim().split(/\s+/).filter((w) => w && !skip.has(w.toLowerCase())).join(' ').trim();

  const patterns = [
    /\b(?:weather|temperature|temp|forecast|rain|humidity|climate)\s+(?:in|at|for|of)\s+([a-zA-Z][a-zA-Z\s-]{1,36})/i,
    /\b(?:in|at|for)\s+([a-zA-Z][a-zA-Z\s-]{1,28})\s+(?:weather|temperature|temp|forecast|today|right now)/i,
    /\b([a-zA-Z][a-zA-Z\s-]{1,28})\s+(?:weather|temperature|temp|forecast)\b/i,
    /\bhow\s+(?:hot|cold|warm|humid|rainy)\s+is\s+(?:it\s+in\s+)?([a-zA-Z][a-zA-Z\s-]{1,28})/i,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m && m[1]) {
      const c = clean(m[1]).replace(/\s+(today|tomorrow|now|tonight|right)$/i, '').trim();
      if (c.length >= 2 && c.length <= 36) return c;
    }
  }
  return '';
}

const KNOWN_CITIES = {
  angul: [20.8409, 85.1019, 'Angul, Odisha, India'],
  bhubaneswar: [20.2961, 85.8245, 'Bhubaneswar, Odisha, India'],
  cuttack: [20.4625, 85.8830, 'Cuttack, Odisha, India'],
  rourkela: [22.2604, 84.8536, 'Rourkela, Odisha, India'],
  sambalpur: [21.4669, 83.9812, 'Sambalpur, Odisha, India'],
  raigarh: [21.8974, 83.3950, 'Raigarh, Chhattisgarh, India'],
  raipur: [21.2514, 81.6296, 'Raipur, Chhattisgarh, India'],
  jamshedpur: [22.8046, 86.2029, 'Jamshedpur, Jharkhand, India'],
  visakhapatnam: [17.6868, 83.2185, 'Visakhapatnam, Andhra Pradesh, India'],
  vizag: [17.6868, 83.2185, 'Visakhapatnam, Andhra Pradesh, India'],
  mumbai: [19.0760, 72.8777, 'Mumbai, Maharashtra, India'],
  bombay: [19.0760, 72.8777, 'Mumbai, Maharashtra, India'],
  delhi: [28.6139, 77.2090, 'New Delhi, India'],
  'new delhi': [28.6139, 77.2090, 'New Delhi, India'],
  gurugram: [28.4595, 77.0266, 'Gurugram, Haryana, India'],
  gurgaon: [28.4595, 77.0266, 'Gurugram, Haryana, India'],
  noida: [28.5355, 77.3910, 'Noida, Uttar Pradesh, India'],
  bengaluru: [12.9716, 77.5946, 'Bengaluru, Karnataka, India'],
  bangalore: [12.9716, 77.5946, 'Bengaluru, Karnataka, India'],
  kolkata: [22.5726, 88.3639, 'Kolkata, West Bengal, India'],
  chennai: [13.0827, 80.2707, 'Chennai, Tamil Nadu, India'],
  hyderabad: [17.3850, 78.4867, 'Hyderabad, Telangana, India'],
  pune: [18.5204, 73.8567, 'Pune, Maharashtra, India'],
  ahmedabad: [23.0225, 72.5714, 'Ahmedabad, Gujarat, India'],
  jaipur: [26.9124, 75.7873, 'Jaipur, Rajasthan, India'],
  lucknow: [26.8467, 80.9462, 'Lucknow, Uttar Pradesh, India'],
  surat: [21.1702, 72.8311, 'Surat, Gujarat, India'],
  kochi: [9.9312, 76.2673, 'Kochi, Kerala, India'],
  chandigarh: [30.7333, 76.7794, 'Chandigarh, India'],
  nagpur: [21.1458, 79.0882, 'Nagpur, Maharashtra, India'],
  indore: [22.7196, 75.8577, 'Indore, Madhya Pradesh, India'],
  patna: [25.5941, 85.1376, 'Patna, Bihar, India'],
  bhopal: [23.2599, 77.4126, 'Bhopal, Madhya Pradesh, India'],
  guwahati: [26.1445, 91.7362, 'Guwahati, Assam, India'],
  goa: [15.4909, 73.8278, 'Panaji, Goa, India'],
  dubai: [25.2048, 55.2708, 'Dubai, UAE'],
  singapore: [1.3521, 103.8198, 'Singapore'],
  london: [51.5072, -0.1276, 'London, United Kingdom'],
  'new york': [40.7128, -74.0060, 'New York, United States'],
  tokyo: [35.6762, 139.6503, 'Tokyo, Japan'],
};

async function fetchWeatherContext(query) {
  const city = extractWeatherCity(query);
  const effectiveCity = city || 'Angul';
  const keyNorm = effectiveCity.toLowerCase().trim();
  const cacheKey = `weather:${keyNorm}`;
  const cached = cacheGet(cacheKey, WEATHER_TTL_MS);
  if (cached) return cached;

  let lat, lon, displayLoc;
  if (KNOWN_CITIES[keyNorm]) {
    [lat, lon, displayLoc] = KNOWN_CITIES[keyNorm];
  } else {
    const geo = await fetchJson(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(effectiveCity)}&count=1&format=json`,
    );
    const hit = geo?.results?.[0];
    if (!hit) return null;
    lat = hit.latitude;
    lon = hit.longitude;
    displayLoc = [hit.name, hit.admin1, hit.country].filter(Boolean).join(', ');
  }

  const fc = await fetchJson(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum` +
    `&timezone=Asia%2FKolkata&forecast_days=5`,
  );
  const cur = fc?.current;
  if (!cur) return null;
  const daily = fc?.daily || {};
  const lines = [
    `### Live Weather — ${displayLoc}${!city ? ' (default: Jindal Steel Angul plant — mention this briefly if user didn\'t specify a city)' : ''}`,
    `Source: Open-Meteo · Local time (IST): ${cur.time ? String(cur.time).replace('T', ' ') + ' IST' : formatIstShort(Date.now())}`,
    `Current: ${cur.temperature_2m}°C (feels like ${cur.apparent_temperature}°C) · ${WMO_CODES[cur.weather_code] || `Code ${cur.weather_code}`}`,
    `Humidity: ${cur.relative_humidity_2m}% · Wind: ${cur.wind_speed_10m} km/h · Precipitation now: ${cur.precipitation} mm`,
  ];
  if (Array.isArray(daily.time) && daily.time.length) {
    lines.push('5-Day Forecast (IST):');
    for (let i = 0; i < Math.min(5, daily.time.length); i++) {
      lines.push(
        `- ${daily.time[i]}: ${daily.temperature_2m_min?.[i]}°C – ${daily.temperature_2m_max?.[i]}°C, ` +
        `${WMO_CODES[daily.weather_code?.[i]] || '—'}, rain chance ${daily.precipitation_probability_max?.[i] ?? '—'}%` +
        (Number(daily.precipitation_sum?.[i]) > 0 ? ` (${daily.precipitation_sum[i]} mm)` : ''),
      );
    }
  }
  const result = lines.join('\n');
  cacheSet(cacheKey, result);
  return result;
}

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .trim();
}

function extractNewsTopic(text) {
  const cleaned = String(text || '')
    .replace(/[?!.,]+/g, ' ')
    .replace(/\b(what(?:'s|\s+is|\s+are)|tell\s+me|show\s+me|give\s+me|fetch|get|check|please|latest|breaking|current|daily|main|major|big|today'?s?|tonight|yesterday|this\s+(?:morning|evening|week|month)|morning|evening|right\s+now|now|news|headlines?|updates?|stories?|happening|events?|about|regarding|on|the|for|of|in\s+brief|in|summarize|summary|top|me)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 2) return '';
  if (/^(india|indian|national)$/i.test(cleaned)) return '';
  if (/^(world|global|international)$/i.test(cleaned)) return 'world news';
  return cleaned.slice(0, 64);
}

function parseRssItems(xml, limit = 8) {
  const items = [];
  const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(xml)) && items.length < limit) {
    const block = m[1];
    const tM = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const sM = block.match(/<source\b[^>]*>([\s\S]*?)<\/source>/i);
    const dM = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i);
    if (!tM) continue;
    let title = decodeXmlEntities(tM[1]);
    const source = sM ? decodeXmlEntities(sM[1]) : '';
    if (source && title.endsWith(` - ${source}`)) {
      title = title.slice(0, -(source.length + 3)).trim();
    }
    const pubIst = dM ? formatIstShort(new Date(decodeXmlEntities(dM[1]))) : '';
    items.push({ title, source, pubIst });
  }
  return items;
}

async function fetchNewsContext(topicRaw, maxItems = 8) {
  const topic = String(topicRaw || '').trim();
  const cacheKey = `news:${topic.toLowerCase() || '__top__'}:${maxItems}`;
  const cached = cacheGet(cacheKey, NEWS_TTL_MS);
  if (cached) return cached;

  const url = topic
    ? `https://news.google.com/rss/search?q=${encodeURIComponent(topic)}&hl=en-IN&gl=IN&ceid=IN:en`
    : 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en';
  let xml = '';
  let label = topic ? `Google News Search — "${topic}"` : 'Google News — India Top Headlines';
  try {
    xml = await fetchText(url, topic ? FETCH_TIMEOUT_MS : 2_200);
  } catch {
    if (topic) throw new Error('news fetch failed');
    xml = await fetchText('https://feeds.bbci.co.uk/news/world/asia/india/rss.xml', 1_400);
    label = 'BBC News — India Top Headlines';
  }
  const items = parseRssItems(xml, maxItems);
  if (!items.length) return null;

  const lines = [`### Live News (${label}, timestamps in IST)`];
  items.forEach((it, i) => {
    lines.push(`${i + 1}. ${it.title}${it.source ? ` — *${it.source}*` : ''}${it.pubIst ? ` (${it.pubIst})` : ''}`);
  });
  const result = lines.join('\n');
  cacheSet(cacheKey, result);
  return result;
}

const KNOWN_SYMBOLS = [
  [/\bbank\s*nifty\b/i, '^NSEBANK', 'Nifty Bank'],
  [/\bnifty(?:\s*50)?\b/i, '^NSEI', 'Nifty 50'],
  [/\bsensex\b|\bbse\b/i, '^BSESN', 'BSE Sensex'],
  [/\bjindal\s*steel|\bjspl\b|\bjindalstel\b/i, 'JINDALSTEL.NS', 'Jindal Steel'],
  [/\btata\s*steel|\btatasteel\b/i, 'TATASTEEL.NS', 'Tata Steel'],
  [/\bjsw\s*steel|\bjswsteel\b/i, 'JSWSTEEL.NS', 'JSW Steel'],
  [/\bsail\b/i, 'SAIL.NS', 'SAIL'],
  [/\bhindalco\b/i, 'HINDALCO.NS', 'Hindalco'],
  [/\breliance\b|\bril\b/i, 'RELIANCE.NS', 'Reliance Industries'],
  [/\btcs\b/i, 'TCS.NS', 'TCS'],
  [/\binfosys\b|\binfy\b/i, 'INFY.NS', 'Infosys'],
  [/\bhdfc(?:\s*bank)?\b/i, 'HDFCBANK.NS', 'HDFC Bank'],
  [/\bicici(?:\s*bank)?\b/i, 'ICICIBANK.NS', 'ICICI Bank'],
  [/\bsbi\b/i, 'SBIN.NS', 'State Bank of India'],
  [/\badani\s*ent/i, 'ADANIENT.NS', 'Adani Enterprises'],
  [/\bgold\b|\bbullion\b/i, 'GC=F', 'Gold Futures (USD/oz)'],
  [/\bsilver\b/i, 'SI=F', 'Silver Futures (USD/oz)'],
  [/\bbrent\b|\bcrude\b|\boil\b/i, 'BZ=F', 'Brent Crude (USD/bbl)'],
  [/\bwti\b/i, 'CL=F', 'WTI Crude (USD/bbl)'],
  [/\bcopper\b/i, 'HG=F', 'Copper Futures (USD/lb)'],
  [/\busd\b|\binr\b|\brupee\b|\bdollar\b|\bforex\b|\bexchange\s+rate\b/i, 'INR=X', 'USD / INR'],
  [/\beuro\b|\beur\b/i, 'EURINR=X', 'EUR / INR'],
  [/\bs&p\s*500?|\bsp500\b/i, '^GSPC', 'S&P 500'],
  [/\bnasdaq\b/i, '^IXIC', 'Nasdaq Composite'],
  [/\bdow(?:\s*jones)?\b/i, '^DJI', 'Dow Jones'],
  [/\bbitcoin\b|\bbtc\b/i, 'BTC-USD', 'Bitcoin (USD)'],
  [/\bethereum\b|\beth\b/i, 'ETH-USD', 'Ethereum (USD)'],
];

const DEFAULT_MARKET_BASKET = [
  ['^NSEI', 'Nifty 50'],
  ['^BSESN', 'BSE Sensex'],
  ['INR=X', 'USD / INR'],
  ['JINDALSTEL.NS', 'Jindal Steel'],
  ['GC=F', 'Gold Futures (USD/oz)'],
  ['BZ=F', 'Brent Crude (USD/bbl)'],
  ['^GSPC', 'S&P 500'],
];

async function fetchYahooQuote(symbol, fallbackLabel) {
  const cacheKey = `yf:${symbol}`;
  const cached = cacheGet(cacheKey, MARKET_TTL_MS);
  if (cached) return cached;

  const data = await fetchJson(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`,
  );
  const res = data?.chart?.result?.[0];
  const meta = res?.meta;
  if (!meta || meta.regularMarketPrice == null) return null;

  const price = Number(meta.regularMarketPrice);
  const prev = Number(meta.chartPreviousClose ?? meta.previousClose ?? price);
  const chg = price - prev;
  const pct = prev ? (chg / prev) * 100 : 0;
  const cur = meta.currency || '';
  const sign = chg >= 0 ? '+' : '';
  const asOfIst = meta.regularMarketTime ? formatIstShort(meta.regularMarketTime * 1000) : '';
  const q = {
    symbol,
    name: fallbackLabel || meta.shortName || meta.longName || symbol,
    price,
    prev,
    chg,
    pct,
    currency: cur,
    dayHigh: meta.regularMarketDayHigh,
    dayLow: meta.regularMarketDayLow,
    asOfIst,
    line: `- **${fallbackLabel || meta.shortName || symbol}** (\`${symbol}\`): ${price.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${cur} (${sign}${chg.toFixed(2)}, ${sign}${pct.toFixed(2)}% vs prev close ${prev.toLocaleString('en-IN', { maximumFractionDigits: 2 })})` +
      (meta.regularMarketDayLow != null && meta.regularMarketDayHigh != null ? ` · Day range: ${Number(meta.regularMarketDayLow).toFixed(2)}–${Number(meta.regularMarketDayHigh).toFixed(2)}` : '') +
      (asOfIst ? ` · as of ${asOfIst}` : ''),
  };
  cacheSet(cacheKey, q);
  return q;
}

async function resolveUnknownTicker(text) {
  const cleaned = String(text || '')
    .replace(/[?!.,]+/g, ' ')
    .replace(/\b(what(?:'s|\s+is)|share|stock|price|rate|today|current|live|right\s+now|now|quote|value|market|of|the|for|please|check|show|tell|me|give|nse|bse|inr|usd|how\s+is|doing|performance)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 2 || cleaned.length > 36) return null;
  const data = await fetchJson(
    `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(cleaned)}&quotesCount=5&newsCount=0`,
  );
  const quotes = (data?.quotes || []).filter((q) => q?.symbol && (q.quoteType === 'EQUITY' || q.quoteType === 'INDEX' || q.quoteType === 'ETF' || q.quoteType === 'CRYPTOCURRENCY'));
  if (!quotes.length) return null;
  // Prefer Indian NSE/BSE listings first when available
  const pick = quotes.find((q) => /\.NS$/i.test(q.symbol))
    || quotes.find((q) => /\.BO$/i.test(q.symbol))
    || quotes[0];
  return [pick.symbol, pick.shortname || pick.longname || pick.symbol];
}

async function fetchMarketContext(query) {
  const picked = [];
  const seen = new Set();
  const add = (sym, label) => {
    if (!seen.has(sym) && picked.length < 7) {
      seen.add(sym);
      picked.push([sym, label]);
    }
  };
  for (const [re, sym, label] of KNOWN_SYMBOLS) {
    if (re.test(query)) add(sym, label);
  }
  // If user asked about gold/silver in India, include USD/INR so the AI can accurately quote INR conversions.
  if ((seen.has('GC=F') || seen.has('SI=F')) && !seen.has('INR=X')) add('INR=X', 'USD / INR');
  if (/\b(steel\s+stocks?|indian\s+steel)\b/i.test(query)) {
    add('JINDALSTEL.NS', 'Jindal Steel');
    add('TATASTEEL.NS', 'Tata Steel');
    add('JSWSTEEL.NS', 'JSW Steel');
    add('SAIL.NS', 'SAIL');
  }
  if (!picked.length && /\b(stock|share|price|quote|ticker)\b/i.test(query)) {
    try {
      const hit = await resolveUnknownTicker(query);
      if (hit) add(hit[0], hit[1]);
    } catch { /* ignore search miss */ }
  }
  if (!picked.length) {
    for (const [sym, label] of DEFAULT_MARKET_BASKET) add(sym, label);
  }

  const settled = await Promise.allSettled(picked.map(([sym, label]) => fetchYahooQuote(sym, label)));
  const quotes = settled.filter((r) => r.status === 'fulfilled' && r.value).map((r) => r.value);
  if (!quotes.length) return null;

  const lines = [
    `### Live Market Data (Yahoo Finance, timestamps in IST)`,
    ...quotes.map((q) => q.line),
  ];
  return lines.join('\n');
}

export async function buildLiveWebContext(userText, opts = {}) {
  if (opts?.isProactive) return { text: '', sources: [] };
  const q = String(userText || '').trim();
  if (!q) return { text: '', sources: [] };

  const internalOnly = INTERNAL_PLANT_ONLY_RE.test(q);
  const wantWeather = WEATHER_RE.test(q);
  const wantNews = NEWS_RE.test(q);
  const wantMarket = MARKET_STRONG_RE.test(q) || (!internalOnly && MARKET_SOFT_RE.test(q));

  if (!wantWeather && !wantNews && !wantMarket) return { text: '', sources: [] };

  let weatherSec = '', marketSec = '', newsSec = '';
  const sources = [];
  const tasks = [];

  if (wantWeather) {
    tasks.push((async () => {
      try {
        const w = await fetchWeatherContext(q);
        if (w) { weatherSec = w; sources.push('Weather (Open-Meteo)'); }
      } catch { /* non-fatal */ }
    })());
  }

  if (wantMarket) {
    tasks.push((async () => {
      try {
        const m = await fetchMarketContext(q);
        if (m) { marketSec = m; sources.push('Market Data (Yahoo Finance)'); }
      } catch { /* non-fatal */ }
    })());
  }

  if (wantNews) {
    const topic = extractNewsTopic(q);
    tasks.push((async () => {
      try {
        const n = await fetchNewsContext(topic, 8);
        if (n) { newsSec = n; sources.push('Google News (India)'); }
      } catch { /* non-fatal */ }
    })());
  } else if (wantMarket && /\b(market|nifty|sensex|stock|share|gold|silver|oil|crude|jindal|tata\s*steel|jsw)\b/i.test(q)) {
    const mTopic = /\bjindal\b/i.test(q) ? 'Jindal Steel share'
      : /\btata\s*steel\b/i.test(q) ? 'Tata Steel share'
      : /\bjsw\b/i.test(q) ? 'JSW Steel share'
      : /\bgold\b/i.test(q) ? 'gold price India'
      : /\boil|crude|brent\b/i.test(q) ? 'crude oil price'
      : 'Indian stock market Nifty Sensex';
    tasks.push((async () => {
      try {
        const n = await fetchNewsContext(mTopic, 4);
        if (n) { newsSec = n; if (!sources.includes('Google News (India)')) sources.push('Google News (India)'); }
      } catch { /* non-fatal */ }
    })());
  }

  await Promise.allSettled(tasks);
  const sections = [weatherSec, marketSec, newsSec].filter(Boolean);
  return { text: sections.join('\n\n'), sources };
}
