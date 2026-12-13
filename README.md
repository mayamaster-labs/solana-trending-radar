# solana trending radar

what's moving on solana right now. trending long-tail pools, top 24h gainers and top 24h volume, straight from coingecko data, with a **swap** button on every row that opens that token on jupiter.

**live:** https://solana-trending-radar.vercel.app

built by [@mayamaster](https://x.com/mayamaster) for the [coingecko api x superteam long tail hackathon](https://superteam.fun/earn/hackathon/long-tail).

## what it shows

- **hero + snapshot cards:** sol price, number of trending pools, green / red count in the trending list, top gainer 24h
- **🔥 trending now (long tail):** trending solana pools from coingecko onchain (geckoterminal), up to 30 tokens, with price, 24h change, 24h volume, pool liquidity and dex. pools under $20k liquidity and stablecoins are hidden, one row per token (the most liquid pool wins)
- **📈 top gainers 24h:** top 25 by 24h price change among solana ecosystem tokens on coingecko, with at least $100k 24h volume
- **💧 top volume 24h:** top 25 by 24h trading volume among solana ecosystem tokens on coingecko
- gainers and volume lists hide stablecoins, wrapped / bridged / tokenized assets and big non-solana coins that only trade on solana
- **refresh** button pulls fresh data (`/api/radar?fresh=1`), and the page also refreshes every 60 seconds
- works on desktop and mobile. no wallet connection, nothing to sign

## how it uses the coingecko api

the browser never calls coingecko directly. it calls the serverless function `/api/radar` (`api/radar.js`), which holds the api key server-side, merges the data and caches the result for 45 seconds.

| endpoint | used for |
| --- | --- |
| `GET /onchain/networks/solana/trending_pools?include=base_token,dex&duration=24h` | trending now (long tail) list |
| `GET /coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc&per_page=250&page=1&price_change_percentage=24h` | top gainers and top volume lists, sol price |
| `GET /coins/list?include_platform=true` | maps coingecko coin ids to solana mint addresses for the jupiter links (cached 6 hours) |

key modes in `api/radar.js`:

- `COINGECKO_API_KEY` set (default, pro / analyst plan and above): `pro-api.coingecko.com/api/v3` with the `x-cg-pro-api-key` header
- `COINGECKO_API_KEY` set and `COINGECKO_API_PLAN=demo`: `api.coingecko.com/api/v3` with the `x-cg-demo-api-key` header
- no key: public `api.coingecko.com`, and trending pools fall back to the public geckoterminal api (`https://api.geckoterminal.com/api/v2/networks/solana/trending_pools`, pages 1–3)

the live deployment runs with a key on the analyst plan.

## how it uses solana and jupiter

- every token is identified by its solana mint address (from the onchain pool data or from coingecko's platform map)
- each row's **swap** button links to jupiter: `https://jup.ag/swap?sell=So11111111111111111111111111111111111111112&buy=<mint>` (sol → token, preselected on jupiter), opened in a new tab. the app never touches funds or asks for a wallet

## project structure

```
index.html      page markup
styles.css      styles
app.js          frontend: fetches /api/radar, renders tabs, stats and rows
api/radar.js    vercel serverless function: coingecko proxy, filters, caching
dev-server.js   local preview server (static files + /api/radar)
vercel.json     function config
favicon.svg
```

## run locally

needs node.js 18+ (uses the built-in `fetch`). no dependencies are required to run the app.

```bash
git clone <this repo>
cd solana-trending-radar

# optional: use your coingecko api key (otherwise it uses the free public api)
export COINGECKO_API_KEY=your_key_here
# export COINGECKO_API_PLAN=demo   # only for a demo-plan key

node dev-server.js
# open http://127.0.0.1:3077
```

## deploy on vercel

1. import the repo into vercel (no build step, static files + the `api/` function)
2. in project settings → environment variables add `COINGECKO_API_KEY` (and `COINGECKO_API_PLAN=demo` if it's a demo key)
3. deploy

or with the cli:

```bash
npm i -g vercel
vercel
vercel env add COINGECKO_API_KEY
vercel --prod
```

never commit the api key. it is only read from the environment.

## hackathon

made for the coingecko api x superteam **long tail** hackathon: learn on coingecko, execute on solana.

not financial advice. long-tail tokens can be extremely volatile or illiquid, always check the token before you swap.
