# Slipstream

> **Know your exit before you enter.**

On a thin Solana pool, a −20% stop-loss rarely fills at −20%. The holders sitting on +3,000% gains sell first,
the pool drains, and your stop fills far below its trigger. Slipstream shows you that line **before** you buy:

1. **Liquidity map**: every pool of the token, how deep each one really is.
2. **Exit queue**: top holders ranked by how likely they are to sell before you (unrealized PnL, developer, early
   buyers, who sold in the last hour).
3. **Exit simulator**: replays their sells through the pools, then your stop. You get the **realistic exit price**,
   the **max safe position size** and an **Exit Score (0–100)**, plus a live **Jupiter cross-check** of the model.
4. **Exit plan**: a stop solved so the *realistic* fill lands at your loss limit, and take-profit tranches split so
   each one moves the price at most 2%.
5. **Guard**: watches the token's trades and tightens your stop when a profitable insider starts selling.

Paper trading is the default and fully featured. Live mode is an opt-in Jupiter swap signed in your own wallet.

Built for the **Long Tail** hackathon (CoinGecko × Superteam Earn), **Trading & Financial Markets** track.

- Live app: _add URL after deploy_
- Demo video (≤ 3 min): _add link_

![Token page: exit simulator, liquidity map and exit queue](docs/screenshots/token.png)

![Home: trending Solana tokens with $1K buy impact and Exit Score](docs/screenshots/home.png)

## Are the numbers right?

The track asks whether the numbers are right and whether the risk is visible. Slipstream checks itself two ways:

- **Jupiter cross-check (every simulation).** For the same USD buy, the simulator's pool model is compared with a live
  Jupiter Swap v2 quote over all routes. On the tokens we tested, the model was within −0.1% to +1.7% of Jupiter.
- **Accuracy page (real trades only).** Every hour a job takes real sells of $300 or more on trending Solana pools,
  predicts each one's price impact from the pools before it, and compares with the price right after it. Predicted vs
  actual is plotted at `/accuracy` with the mean and median absolute error. Nothing on that page is simulated.

![Accuracy page: predicted vs actual impact of real sells](docs/screenshots/accuracy.png)

## How CoinGecko API is used

All market data comes from the CoinGecko on-chain API (GeckoTerminal data). Every data set in the UI carries the
attribution "Powered by CoinGecko API · On-chain data provided by GeckoTerminal", and API responses list the endpoints
each number came from (`sources`).

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/tokens/{mint}` | Price, FDV, market cap, liquidity, volume, decimals |
| `GET /onchain/networks/solana/tokens/{mint}/info` | Mint/freeze authority, developer holding %, holder count and distribution (fallback queue for young tokens) |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | Every pool's reserve, DEX and price: the liquidity map and the pool model |
| `GET /onchain/networks/solana/tokens/{mint}/top_holders?include_pnl_details=true` | The exit queue: balances, unrealized PnL, labels (LP accounts excluded) |
| `GET /onchain/networks/solana/tokens/{mint}/top_traders` | Realized profit and early-buyer labels |
| `GET /onchain/networks/solana/pools/{pool}/trades` | Who sold in the last hour (queue), insider sells (guard), real sells (accuracy) |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/minute` | 24h price line on the token page |
| `GET /onchain/simple/networks/solana/token_price/{mints}` | Batched prices for paper fills and active plans (every 15 s) |
| `GET /onchain/networks/solana/trending_pools` | Home page list and accuracy sampling |
| `GET /simple/price?ids=solana` | SOL price for live-swap sizing |

Calls go through one throttled, cached client (`packages/core/src/coingecko.ts`) capped by `COINGECKO_RPM`. Raw
CoinGecko data is never exported: the API only returns what each screen shows.

## How Solana is used

- **Sign-In With Solana.** Your wallet (any Wallet Standard wallet: Phantom, Solflare, Backpack…) signs a one-time
  message; the server verifies the ed25519 signature and opens a session. No keys or funds ever reach the server.
- **Live swaps through Jupiter Swap v2.** In live mode the server asks Jupiter for an order with your wallet as
  `taker`; your wallet signs the transaction in the browser; the server checks that the signed message bytes are exactly
  the ones Jupiter built (only signatures may differ) and calls `/swap/v2/execute`. Entry is SOL → token; "Exit now" is
  token → SOL. Every swap links to Solscan.
- **On-chain data.** Pools, holders and trades are Solana on-chain data (via CoinGecko), and all addresses link to
  Solscan.
- **Guardrails.** Live trading is off unless `LIVE_TRADING_ENABLED=true`, size is capped by `LIVE_MAX_SIZE_USD`
  (default $25), and the user must tick an explicit real-money confirmation. Live stops and take-profits are watched by
  the guard and prompt a one-click exit; they are not resting on-chain orders, and the UI says so.

## Run it

Requires Node.js ≥ 22.16 (it uses the built-in `node:sqlite`) and a CoinGecko API key with on-chain access.

```bash
git clone <this repo> slipstream && cd slipstream
npm install
cp .env.example .env        # then set COINGECKO_API_KEY
npm run dev                 # Nuxt: pages and API on http://127.0.0.1:5174
```

Open http://127.0.0.1:5174, pick a trending token, move the size slider. To paper trade, connect a wallet (it only signs
a login message) and press **Build an exit plan**.

Other commands:

```bash
npm test             # unit + API tests, no API key needed (synthetic fixtures)
npm run typecheck    # all packages, the Nuxt app, scripts and tests
npm run e2e:paper    # with the server running: sign in with a throwaway key, paper buy, events, exit (real data, paper money)
npm run probe -- <mint>   # fetch the real CoinGecko responses for a token (written to data/probe, git-ignored)
npm run build && npm start # production build (.output/) served by Nitro
```

**Production:** one Docker image runs the Nuxt server (Nitro), which serves the API and the SPA:

```bash
docker build -t slipstream .
docker run -p 8788:8788 --env-file .env -e PUBLIC_URL=https://your.domain slipstream
```

Use a Turso database (`DATABASE_URL=libsql://…`, `DATABASE_AUTH_TOKEN`) or mount a volume on `/app/data`.
Migrations run at start.

### Free deploy ($0: Render + Turso + an uptime ping)

Every piece runs on a free tier. CoinGecko uses the hackathon's free Analyst key. A free Demo key also
works, but holder PnL is then unavailable and the queue is marked "reduced". Jupiter is keyless.

1. **Database:** create a free [Turso](https://turso.tech) database and a token:
   `turso db create slipstream`, `turso db show slipstream --url`, `turso db tokens create slipstream`.
2. **Host:** push this repository to GitHub, then in [Render](https://render.com) choose
   **New → Blueprint** and pick the repository. `render.yaml` creates one free Docker web service.
3. **Secrets:** in the Render dashboard set
   - `COINGECKO_API_KEY`
   - `DATABASE_URL` (the `libsql://…` URL)
   - `DATABASE_AUTH_TOKEN`
   - `PUBLIC_URL` (the `https://….onrender.com` URL)
4. **Keep it awake:** free Render services sleep after 15 minutes without traffic, which also pauses
   the background jobs. Add a free monitor on [cron-job.org](https://cron-job.org) or UptimeRobot that
   requests `https://….onrender.com/api/v1/health` every 10 minutes.
5. **Check:**
   - `/api/v1/health/ready` returns `{"ok":true,"db":true}`.
   - `BASE_URL=https://….onrender.com npm run e2e:paper` passes. It uses paper money only.

### VPS deploy (systemd + nginx)

The live demo runs on a small Ubuntu VPS shared with other projects, so Slipstream keeps to its own
folder, user and port. Templates live in [`deploy/vps`](deploy/vps).

| Piece | Location |
|---|---|
| App folder | `/opt/slipstream/{config,releases,shared/data}`, owned by the system user `slipstream` |
| Settings | `/opt/slipstream/config/slipstream.env` (`root:slipstream`, mode 640), from `slipstream.env.example` |
| Service | `slipstream.service`: Node on `127.0.0.1:8795`, 300 MB memory cap, read-only system |
| Web | nginx site + `snippets/slipstream-site.conf`, Let's Encrypt via the `/var/www/letsencrypt` webroot |

One-time setup:
1. `useradd --system --no-create-home --shell /usr/sbin/nologin slipstream` and create the folders above.
2. Write the env file, install the unit, then `systemctl enable slipstream`.
3. Install an HTTP-only site, issue the certificate with `certbot certonly --webroot`, then install
   `nginx-site.conf` and `nginx-snippet.conf`, run `nginx -t` and reload.

Each release: `SSH_TARGET=ubuntu@<vps> SSH_KEY=<key> deploy/vps/deploy.sh`. It builds locally, uploads
`.output` and `drizzle` into `releases/<timestamp>`, switches `current`, restarts the service, waits for
`/api/v1/health/ready` and keeps the last three releases. The SQLite database lives in `shared/data`, so
releases never touch it.

## Architecture

One **Nuxt 4** app: the browser side is a Vue SPA, and the API runs as Nitro server routes in the same process.
The model itself is a pure TypeScript package with no framework.


```
packages/core     CoinGecko client (throttle, TTL cache, Sourced<T>), Solana helpers, attribution
packages/shared   API DTO types shared by the API and the web app
packages/sim      Pure, deterministic model: pools (CPMM), exit queue, replay, max safe size,
                  Exit Score, stop solver, take-profit tranches  (unit-tested)
apps/slipstream   Nuxt 4 full-stack app (SPA mode)
  app/            Vue pages (Home, Token, Plan builder, Plan, Portfolio, Accuracy, Methodology),
                  components, Wallet Standard + Sign-In With Solana composables, Tailwind 4 theme
  server/api/v1/  Nitro server routes: tokens, simulate, trending, plans, paper portfolio, auth,
                  SSE plan events, accuracy, methodology
  server/plugins  boot: database migrations, dependencies, background jobs
                  (paper fills 15 s, guard 30 s, accuracy hourly)
  server/lib/     framework-free services: CoinGecko market loader, plan engine, Jupiter Swap v2
                  client, txguard, session auth, Drizzle/libSQL schema
```

The model, its weights (versioned) and every assumption are on the in-app **Methodology** page and in
[docs/DOCUMENTATION.md](docs/DOCUMENTATION.md).

### The model in one paragraph

Each pool is constant product from its reserve (half per side; concentrated pools at 60% usable depth; per-DEX fees).
Each top holder gets a sell probability `q = sigmoid(0.9·pnl + 1.2·developer + 0.8·early + 1.0·soldLastHour +
0.4·netSeller − 1.5 + scenario bias)`. Holders with `q ≥ 0.5` are ahead of you: after your buy they sell a first wave
(15% of `q × holding` in the default "insiders exit" scenario), the price falls to your stop, then your stop sells the
whole position into what is left. Naive loss is the stop %; realistic loss is what you actually receive.

## Limits, stated plainly

- Simulations are estimates, not predictions or advice. Concentrated-liquidity pools are approximated.
- Only the top 40 holders are modelled individually. Tokens younger than about a day have no holder PnL yet; the queue
  then uses aggregates and is marked "reduced accuracy".
- The accuracy page needs time to collect samples; it starts empty on a fresh database.

## Adapted utilities

Built during the hackathon. These pieces were adapted from the author's earlier projects:

| From | Used in |
|---|---|
| Who Got Paid (`packages/core` CoinGecko client, cache, attribution, Solana helpers; server skeleton: env, errors, log, db, rate limit, job scheduler; UI shell: PageState, Attribution) | `packages/core`, `apps/slipstream/server/lib`, `apps/slipstream/app` |
| Autonomous Launchpad (Sign-In With Solana session, Wallet Standard composable, base64/base58 helpers) | `apps/slipstream/server/lib/auth/session.ts`, `apps/slipstream/app/composables/useWallet.ts`, `apps/slipstream/app/utils/encoding.ts` |
| meridian (Jupiter order → sign → execute flow, re-written for in-browser signing) | `apps/slipstream/server/lib/jupiter.ts` |
| euto-protocol (dark theme tokens, as a starting palette) | `apps/slipstream/app/assets/css/main.css` |

## License

MIT. Data © CoinGecko / GeckoTerminal, used under the CoinGecko API terms; Slipstream is not affiliated with or endorsed
by CoinGecko or Jupiter.
