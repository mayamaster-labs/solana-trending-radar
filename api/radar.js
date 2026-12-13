// /api/radar — server-side proxy for CoinGecko data.
// The CoinGecko key (if any) lives only in the env var COINGECKO_API_KEY and never reaches the browser.
//
// Key modes:
//   no key                          -> free public api.coingecko.com (keyless, low rate limit)
//   COINGECKO_API_KEY + PRO plan    -> pro-api.coingecko.com, header x-cg-pro-api-key  (Analyst plan and above; default)
//   COINGECKO_API_KEY + demo plan   -> api.coingecko.com,     header x-cg-demo-api-key  (set COINGECKO_API_PLAN=demo)
//
// Onchain (long-tail) trending pools:
//   with key -> CoinGecko onchain endpoint /onchain/networks/solana/trending_pools
//   no key   -> CoinGecko Onchain (GeckoTerminal) public API, same data

const TTL_MS = 45_000;            // radar payload cache
const PLATFORMS_TTL_MS = 6 * 60 * 60 * 1000; // coingecko id -> solana mint map cache
const SOL_MINT = "So11111111111111111111111111111111111111112";
const MIN_POOL_LIQUIDITY_USD = 20_000; // hide near-empty long-tail pools

let radarCache = { at: 0, body: null };
let platformsCache = { at: 0, map: null };

function keyConfig() {
  const key = (process.env.COINGECKO_API_KEY || "").trim();
  const plan = (process.env.COINGECKO_API_PLAN || "pro").trim().toLowerCase();
  if (!key) return { mode: "public", base: "https://api.coingecko.com/api/v3", headers: {} };
  if (plan === "demo") return { mode: "demo", base: "https://api.coingecko.com/api/v3", headers: { "x-cg-demo-api-key": key } };
  return { mode: "pro", base: "https://pro-api.coingecko.com/api/v3", headers: { "x-cg-pro-api-key": key } };
}

async function getJson(url, headers = {}, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json", "user-agent": "solana-trending-radar/1.0", ...headers },
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const err = new Error("HTTP " + res.status + " for " + url.split("?")[0]);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

function num(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function swapUrl(mint) {
  if (!mint) return null;
  if (mint === SOL_MINT) return "https://jup.ag/swap?sell=" + SOL_MINT + "&buy=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"; // SOL -> USDC
  // query format: the old path format jup.ag/swap/SOL-<mint> now redirects to SOL -> USDC and loses the token
  return "https://jup.ag/swap?sell=" + SOL_MINT + "&buy=" + mint; // SOL -> token
}

// ---------- stablecoin / non-token filters for the "solana ecosystem" market list ----------
const STABLE_IDS = new Set([
  "tether", "usd-coin", "dai", "usds", "ethena-usde", "usd1-wlfi", "paypal-usd", "first-digital-usd",
  "true-usd", "frax", "global-dollar", "agora-dollar", "blockchain-usd", "solayer-usd", "ondo-us-dollar-yield",
  "euro-coin", "societe-generale-forge-eurcv", "paxos-standard", "gemini-dollar", "liquity-usd", "susds",
  "ethena-staked-usde", "usual-usd", "resolv-usr", "falcon-finance", "usdgo", "sofiusd", "re-protocol-reusd",
  "savings-dai", "sky-dollar", "paypal-pyusd",
]);

function looksStable(c) {
  if (STABLE_IDS.has(c.id)) return true;
  const sym = String(c.symbol || "").toLowerCase();
  const name = String(c.name || "").toLowerCase();
  if (/^(usdt|usdc|dai|usde|usds|pyusd|fdusd|tusd|usd1|usdg|usdd|frax|eurc|usdg0)$/.test(sym)) return true;
  const p = num(c.current_price);
  if (p !== null && p > 0.97 && p < 1.03 && /(usd|dollar|stable)/.test(sym + " " + name)) return true;
  return false;
}

const EXCLUDE_ID = /xstock|ondo-tokenized|tokenized|pre-ipo|etf|bridged|securities|^wrapped-|coinbase-wrapped|liquidity-provider|wormhole/i;
// big multi-chain coins that trade on solana but are not solana projects
const FOREIGN_IDS = new Set([
  "ethena", "chainlink", "aave", "starknet", "injective-protocol", "pancakeswap-token", "apecoin",
  "world-liberty-financial", "portal-2", "bitcoin", "ethereum", "ripple", "zcash", "pax-gold",
  "tether-gold", "ondo-finance", "arbitrum", "optimism", "avalanche-2", "polkadot", "cardano",
  "tron", "dogecoin", "shiba-inu", "pepe", "uniswap", "litecoin", "binancecoin", "the-open-network",
  "sui", "near", "aptos", "hedera-hashgraph", "stellar", "algorand", "cosmos", "celestia",
  "mantle", "hyperliquid", "virtual-protocol", "basic-attention-token", "chiliz", "gala",
  "render-token", "wormhole",
]);

// ---------- platforms (coingecko id -> solana mint) ----------
async function getPlatforms(cfg, notes) {
  if (platformsCache.map && Date.now() - platformsCache.at < PLATFORMS_TTL_MS) return platformsCache.map;
  try {
    const list = await getJson(cfg.base + "/coins/list?include_platform=true", cfg.headers, 12000);
    const map = new Map();
    for (const c of list) {
      const mint = c.platforms && c.platforms.solana;
      map.set(c.id, { mint: mint || null, platforms: c.platforms || {} });
    }
    map.set("solana", { mint: SOL_MINT, platforms: { solana: SOL_MINT } });
    platformsCache = { at: Date.now(), map };
    return map;
  } catch (e) {
    notes.push("contract lookup failed: " + e.message);
    return platformsCache.map; // stale map if we have one
  }
}

// ---------- solana ecosystem market list ----------
async function getMarkets(cfg, notes) {
  const url = cfg.base + "/coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc&per_page=250&page=1&price_change_percentage=24h";
  try {
    return await getJson(url, cfg.headers);
  } catch (e) {
    if (cfg.mode !== "public") {
      notes.push("markets via " + cfg.mode + " key failed (" + e.message + "), retried public api");
      try {
        return await getJson(url.replace(cfg.base, "https://api.coingecko.com/api/v3"), {});
      } catch (e2) {
        notes.push("markets public retry failed: " + e2.message);
        return null;
      }
    }
    notes.push("markets failed: " + e.message);
    return null;
  }
}

// ---------- onchain trending pools (long tail) ----------
async function getOnchainTrending(cfg, notes) {
  const sources = [];
  if (cfg.mode !== "public") {
    sources.push({ name: "coingecko-onchain", url: cfg.base + "/onchain/networks/solana/trending_pools?include=base_token,dex&duration=24h", headers: cfg.headers });
  }
  for (const page of [1, 2, 3]) {
    sources.push({ name: "geckoterminal-public", url: "https://api.geckoterminal.com/api/v2/networks/solana/trending_pools?include=base_token,dex&duration=24h&page=" + page });
  }

  const pools = [];
  const included = new Map();
  let used = null;
  for (const s of sources) {
    if (used && used !== s.name) break; // stick to the first source that worked
    try {
      const j = await getJson(s.url, s.headers || {});
      for (const p of j.data || []) pools.push(p);
      for (const t of j.included || []) included.set(t.id, t.attributes || {});
      used = s.name;
      if (s.name === "coingecko-onchain") break; // one page is enough with a key
    } catch (e) {
      notes.push(s.name + " failed: " + e.message);
    }
  }
  if (!pools.length) return { source: null, tokens: [] };

  const byMint = new Map();
  for (const p of pools) {
    const a = p.attributes || {};
    const baseId = p.relationships && p.relationships.base_token && p.relationships.base_token.data && p.relationships.base_token.data.id;
    const tok = included.get(baseId) || {};
    const mint = tok.address || (baseId ? String(baseId).replace(/^solana_/, "") : null);
    if (!mint) continue;
    const sym = String(tok.symbol || "").toLowerCase();
    const px = num(a.base_token_price_usd);
    if (/^(usdc|usdt|usds|pyusd|usd1|usdg|usde|eurc|usdh|fdusd|cash)$/.test(sym)) continue;
    if (tok.coingecko_coin_id && (EXCLUDE_ID.test(tok.coingecko_coin_id) || FOREIGN_IDS.has(tok.coingecko_coin_id))) continue;
    if (px !== null && px > 0.97 && px < 1.03 && /usd/.test(sym + " " + String(tok.name || "").toLowerCase())) continue;
    const liq = num(a.reserve_in_usd);
    if (liq !== null && liq < MIN_POOL_LIQUIDITY_USD) continue;
    const dexId = p.relationships && p.relationships.dex && p.relationships.dex.data && p.relationships.dex.data.id;
    const dexTok = included.get(dexId) || {};
    const row = {
      id: tok.coingecko_coin_id || "solana:" + mint,
      name: tok.name || String(a.name || "").split(" / ")[0],
      symbol: String(tok.symbol || String(a.name || "").split(" / ")[0]).toUpperCase(),
      image: tok.image_url && tok.image_url !== "missing.png" ? tok.image_url : null,
      price: num(a.base_token_price_usd),
      change24h: num(a.price_change_percentage && a.price_change_percentage.h24),
      volume24h: num(a.volume_usd && a.volume_usd.h24),
      marketCap: num(a.market_cap_usd) || num(a.fdv_usd),
      marketCapIsFdv: !num(a.market_cap_usd) && !!num(a.fdv_usd),
      liquidity: liq,
      mint,
      dex: dexTok.name || dexId || null,
      poolCreatedAt: a.pool_created_at || null,
      swapUrl: swapUrl(mint),
      source: "onchain",
    };
    const prev = byMint.get(mint);
    if (!prev || (row.liquidity || 0) > (prev.liquidity || 0)) byMint.set(mint, row);
  }
  return { source: used, tokens: [...byMint.values()] };
}

function marketRow(c, platforms) {
  const info = platforms && platforms.get(c.id);
  const mint = c.id === "solana" ? SOL_MINT : info && info.mint;
  return {
    id: c.id,
    name: c.name,
    symbol: String(c.symbol || "").toUpperCase(),
    image: c.image || null,
    price: num(c.current_price),
    change24h: num(c.price_change_percentage_24h ?? c.price_change_percentage_24h_in_currency),
    volume24h: num(c.total_volume),
    marketCap: num(c.market_cap),
    marketCapIsFdv: false,
    rank: c.market_cap_rank || null,
    mint: mint || null,
    swapUrl: swapUrl(mint),
    source: "coingecko-markets",
  };
}

async function buildRadar() {
  const cfg = keyConfig();
  const notes = [];
  const [markets, platforms, onchain] = await Promise.all([
    getMarkets(cfg, notes),
    getPlatforms(cfg, notes),
    getOnchainTrending(cfg, notes),
  ]);

  let gainers = [];
  let volume = [];
  if (Array.isArray(markets)) {
    const clean = markets.filter((c) => !looksStable(c) && !EXCLUDE_ID.test(c.id) && !FOREIGN_IDS.has(c.id) && c.current_price);
    const rows = clean.map((c) => marketRow(c, platforms));
    gainers = rows
      .filter((r) => r.change24h !== null && (r.volume24h || 0) >= 100_000)
      .sort((a, b) => b.change24h - a.change24h)
      .slice(0, 25);
    volume = rows
      .filter((r) => r.volume24h !== null)
      .sort((a, b) => b.volume24h - a.volume24h)
      .slice(0, 25);
  }

  const trending = onchain.tokens.slice(0, 30);

  return {
    updatedAt: new Date().toISOString(),
    keyMode: cfg.mode,
    sources: {
      trending: onchain.source,
      markets: Array.isArray(markets) ? "coingecko /coins/markets?category=solana-ecosystem" : null,
      mints: platforms ? "coingecko /coins/list?include_platform=true" : null,
    },
    trending,
    gainers,
    volume,
    notes,
  };
}

module.exports = async function handler(req, res) {
  res.setHeader("content-type", "application/json; charset=utf-8");
  const fresh = req.query && (req.query.fresh === "1");
  if (!fresh && radarCache.body && Date.now() - radarCache.at < TTL_MS) {
    res.setHeader("cache-control", "public, s-maxage=45, stale-while-revalidate=120");
    res.setHeader("x-radar-cache", "hit");
    return res.status(200).send(JSON.stringify(radarCache.body));
  }
  try {
    const body = await buildRadar();
    const ok = body.trending.length || body.gainers.length || body.volume.length;
    if (!ok) {
      res.setHeader("cache-control", "no-store");
      return res.status(502).send(JSON.stringify({ error: "no data from coingecko right now", notes: body.notes }));
    }
    radarCache = { at: Date.now(), body };
    res.setHeader("cache-control", fresh ? "no-store" : "public, s-maxage=45, stale-while-revalidate=120");
    res.setHeader("x-radar-cache", "miss");
    return res.status(200).send(JSON.stringify(body));
  } catch (e) {
    res.setHeader("cache-control", "no-store");
    return res.status(500).send(JSON.stringify({ error: String(e && e.message || e) }));
  }
}
