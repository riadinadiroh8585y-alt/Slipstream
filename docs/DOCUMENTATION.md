# Slipstream: design document

> This is the original design document (spec "02"), kept for reference. The build differs in these places:
>
> 1. **Jupiter Swap v2** (`GET /swap/v2/order`, `POST /swap/v2/execute`) replaces the older `swap/v1 quote/swap`. A quote with no `taker` is used as a free cross-check of the simulator's entry impact.
> 2. **Live stops and take-profits are watched, not resting.** Jupiter Trigger v2 needs JWT auth, a Jupiter-managed vault and a $10 minimum per order, so live TP/SL is handled by the guard, which prompts a one-click exit swap. Paper plans fill automatically.
> 3. **Young tokens:** `top_holders` / `top_traders` are empty for roughly the first 12–36 hours. The queue then falls back to `/info` aggregates and the UI marks it "reduced accuracy". Holders labelled `LP` are excluded.
> 4. **Stack:** Nuxt 4 full-stack (Vue SPA + Nitro server routes) instead of Next.js; Drizzle/libSQL; Tailwind 4; hand-built SVG charts. Sign-In With Solana sessions replace JWTs.
> 5. **Pool model details** that were left open: reserves are split half/half; concentrated pools use 60% usable depth; fees come from a per-DEX table because CoinGecko's pool list does not report them; pools priced more than 15% from the deepest pool are left out and every kept pool is aligned to the deepest pool's price.

---


> **Know your exit before you enter.**

| | |
|---|---|
| Track | Trading & Financial Markets |
| Judge lens | "Are the numbers right? Is the risk handled?" Devnet and paper trading are allowed. |
| Repo | `slipstream` (separate repository) |

---

## 1. Summary
Slipstream shows long-tail traders where they stand in line to exit **before** they enter:

1. **Liquidity map.** It maps every pool of a token with CoinGecko onchain data.
2. **Exit queue.** It ranks holders by how likely they are to sell before you, using top-holder unrealized PnL, developer holdings, labeled top traders and recent sells.
3. **Simulation.** It replays their expected sells through the pools' reserves. The result is your **realistic exit price**, your **max safe position size** and an **Exit Score (0–100)**.
4. **Plan.** It generates take-profit and stop-loss orders sized to the liquidity that will really be there, then executes them through **Jupiter** (signed by the user's wallet) or in **paper mode**.
5. **Live guard.** It watches trades and tightens your stop when a large, profitable holder starts selling.
6. **Accuracy check.** A public page compares the simulator's predicted price impact with real trades.

**Form pitch:** *Slipstream simulates who sells before you in thin Solana pools, shows your realistic exit price and safe size, and places liquidity-aware TP/SL that tighten when insiders start selling.*

---

## 2. Problem, users, novelty
**Problem.** In thin pools full of insiders, a −20% stop-loss often fills at −50% or worse, because insiders sell first and liquidity vanishes. Terminals such as Axiom, GMGN and Jupiter offer TP/SL but treat price as if it were independent of who sells first. Risk tools such as RugCheck give a static rating with no position sizing.

**Users:** retail long-tail traders, small funds, and copy traders who want to size positions sensibly.

**Novelty:**

| Existing | Gap | Slipstream |
|---|---|---|
| TP/SL in terminals | Assumes your order fills at the trigger price | Simulates the **queue of sellers ahead of you** |
| Slippage calculators | Static pool depth now | Depth **after** insiders exit |
| Risk scores | No action | Max safe size + an executable plan + a live guard |

---

## 3. Features
### MVP
| # | Feature | Acceptance criteria |
|---|---|---|
| F1 | **Token lookup** | Paste a mint or pick from trending → token header (price, FDV, liquidity, age, GT Score) in < 3 s |
| F2 | **Liquidity map** | All pools with dex, reserve, share of liquidity, type (constant-product vs concentrated, flagged) |
| F3 | **Exit queue** | Top 40 holders ranked by sell probability `q_i` with reasons ("+640% unrealized", "dev wallet", "sold 12% in last hour"), plus expected sell supply |
| F4 | **Exit simulator** | Input: buy size in USD, stop %, scenario (Calm / Insiders exit / Panic). Output: naive vs realistic exit price, realistic loss %, slippage, Exit Score, size-vs-loss curve. |
| F5 | **Max safe size** | The largest size whose realistic loss in the "Insiders exit" scenario stays ≤ the user's loss limit (binary search) |
| F6 | **Plan builder** | Generates TP tranches + an adjusted SL trigger so the expected fill is ≈ the user's chosen max loss; each tranche's impact is ≤ the tranche limit |
| F7 | **Paper trading** | Default mode. Plans are executed against live CoinGecko prices and simulated fills; P&L uses the same simulator. Portfolio page. |
| F8 | **Live execution (opt-in)** | The entry swap and trigger orders go through Jupiter; the user signs in the wallet. The backend never holds user keys. |
| F9 | **Live guard** | For active plans it polls pool trades every 30 s. When a top-holder wallet with unrealized PnL > 100% sells ≥ `GUARD_MIN_SELL_USD`, it creates an alert. Paper mode auto-tightens the SL; live mode prepares a "tighten" order for one-click signing. |
| F10 | **Accuracy page** | For recent large sells observed in the trades feed, it compares predicted impact with actual (`price_from` → `price_to`) and shows MAPE and a scatter plot, updated hourly. |

### Stretch
| # | Feature |
|---|---|
| S1 | Telegram alerts for guard events |
| S2 | Shareable "Exit Card" image (Exit Score + realistic exit) |
| S3 | Wallet import: analyze the user's current holdings' Exit Scores |
| S4 | Historical replay: "what if you bought at launch with $X" |

---

## 4. Architecture & flow
```mermaid
flowchart LR
  U[User + wallet] --> WEB[Next.js]
  WEB --> API[Hono API]
  API --> CG[CoinGecko: pools, holders,\ntraders, trades, ohlcv]
  API --> SIM[Simulator\nqueue + CPMM replay]
  SIM --> PLAN[Plan builder]
  PLAN -->|paper| PAPER[(paper fills)]
  PLAN -->|live| JUP[Jupiter Swap / Trigger]
  JUP --> WEB
  WEB -->|signed tx| JUP
  CRON[Guard cron 30s] --> CG
  CRON --> ALERT[Alerts + SSE]
  ACC[Accuracy job hourly] --> CG
```
**User flow:**
1. Search token → Overview (liquidity map + Exit Score).
2. Enter size → simulation → see max safe size.
3. Build plan → Paper (default) or Live.
4. In Live, sign the swap and trigger orders.
5. The guard watches and alerts; the plan page shows events.

---

## 5. Tech stack & repo
Shared stack (see `README.md` §3) plus:
- **Simulation:** pure TypeScript `simulator.ts`, deterministic and unit-tested.
- **Jupiter:** a REST client with an `x-api-key` header.
- **Charts:** Recharts (size-vs-loss curve, queue bars, accuracy scatter).
- No LLM is needed. Optional: Claude writes a one-paragraph "why" for the plan (`EXPLAIN_WITH_CLAUDE=true`).

```
slipstream/
├─ packages/core/src/        coingecko.ts, features.ts, solana.ts
├─ packages/sim/src/         cpmm.ts, queue.ts, simulator.ts, plan.ts, exitScore.ts
├─ apps/api/src/
│  ├─ routes/                tokens.ts, simulate.ts, plans.ts, orders.ts, paper.ts, accuracy.ts, events.ts
│  ├─ jobs/                  guard.ts, paperFills.ts, accuracy.ts
│  ├─ jupiter.ts
│  └─ db/
├─ apps/web/
└─ test/                     sim tests with fixtures
```

---

## 6. CoinGecko endpoints used
| # | Endpoint | Tier | Purpose | Key fields | TTL | Calls |
|---|---|---|---|---|---|---|
| 1 | `GET /onchain/networks/solana/tokens/{mint}?include=top_pools` | Demo | Token header | price, fdv, market cap, top pools | 30 s | per lookup |
| 2 | `GET /onchain/networks/solana/tokens/{mint}/info` | Demo | GT Score, authorities, dev holding %, holder distribution | `gt_score`, `developer_holding_percentage`, `mint_authority` | 5 min | per lookup |
| 3 | `GET /onchain/networks/solana/tokens/{mint}/pools` | Demo | **Liquidity map** (all pools) | `reserve_in_usd`, dex id, base/quote | 30 s | per lookup |
| 4 | `GET /onchain/networks/solana/pools/{pool}?include=base_token,quote_token,dex` | Demo | Pool reserves for the CPMM model (price + reserve → token/quote reserves) | `base_token_price_usd`, `quote_token_price_usd`, `reserve_in_usd` | 15 s | per pool |
| 5 | `GET /onchain/networks/solana/tokens/{mint}/top_holders?holders=40&include_pnl_details=true` | Analyst | **Exit queue**: holdings + unrealized PnL | amount, %, avg buy price, unrealized PnL | 30 s | per lookup + guard |
| 6 | `GET /onchain/networks/solana/tokens/{mint}/top_traders?sort=realized_pnl_usd_desc&include_address_label=true` | Analyst | Labels, who already took profit (sold-out insiders vs still holding) | realized PnL, labels | 60 s | per lookup |
| 7 | `GET /onchain/networks/solana/tokens/{mint}/holders_chart?days=7` | Analyst | Holder trend (rising/leaving) → scenario weight | holder counts | 5 min | per lookup |
| 8 | `GET /onchain/networks/solana/pools/{pool}/trades?trade_volume_in_usd_greater_than=…` | Demo | **Guard** (who is selling now) + **accuracy** (actual impact) | `kind`, `volume_in_usd`, `from_token_amount`, `price_from_in_usd`, `price_to_in_usd`, `tx_from_address`, `block_timestamp` | 0 | guard: 2/min per active token |
| 9 | `GET /onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate=5&limit=288` | Demo | Price chart, volatility for TP spacing | OHLCV | 60 s | per lookup |
| 10 | `GET /onchain/simple/networks/solana/token_price/{mints}` | Demo | Paper fills / mark-to-market (batched) | price | 15 s | 2/min |
| 11 | `GET /onchain/networks/solana/trending_pools?include=base_token` | Demo | "Try one" list on the home page | pools | 2 min | ~30/h |

The Analyst endpoints (5–7) power the queue. Without them, the queue falls back to "dev holding % + top-10 concentration from `/info`" and the UI marks the result as "reduced accuracy".

---

## 7. Other external services
| Service | Endpoint | Use |
|---|---|---|
| Jupiter Swap API | `GET https://api.jup.ag/swap/v1/quote`, `POST https://api.jup.ag/swap/v1/swap` (header `x-api-key`) | Live entry swap; compare the Jupiter quote with our simulation |
| Jupiter Trigger API (V2) | Base `https://api.jup.ag/trigger/v2`: create order, execute, cancel, list orders. Exact paths are pinned from Jupiter docs at build time and wrapped in `jupiter.ts`. | Live TP/SL orders signed by the user |
| Solana RPC (Helius) | `getBalance`, `getTokenAccountsByOwner`, `getSignatureStatuses` | Wallet balances, confirmation |
| Wallet adapter | `signTransaction`, `signMessage` | The user signs everything; no custody |

Jupiter runs on mainnet only. Live mode is therefore opt-in, with small amounts and an explicit warning. **Paper mode is the default and is what the demo shows first.** The rules allow paper trading.

---

## 8. Internal REST API
Base `/api/v1`.

### 8.1 `GET /tokens/:mint` (Overview header)
```json
{ "mint": "7xKX…", "symbol": "PEPE2", "priceUsd": 0.00231, "fdvUsd": 2310000, "liquidityUsd": 182000,
  "ageHours": 31.2, "gtScore": 48.1, "devHoldingPct": 9.8, "mintAuthority": false, "freezeAuthority": false,
  "exitScore": 37, "sources": [{ "endpoint": "/onchain/networks/solana/tokens/7xKX…/info", "fetchedAt": "…" }] }
```

### 8.2 `GET /tokens/:mint/liquidity` (Liquidity map)
```json
{ "totalReserveUsd": 182000,
  "pools": [{ "address": "9wFF…", "dex": "raydium", "type": "cpmm", "reserveUsd": 150000, "share": 0.82,
              "baseReserve": 32467000, "quoteReserveUsd": 75000, "priceUsd": 0.00231 },
            { "address": "Bq1…", "dex": "meteora-dlmm", "type": "concentrated", "reserveUsd": 32000, "share": 0.18, "approx": true }] }
```

### 8.3 `GET /tokens/:mint/queue` (Exit queue)
```json
{ "holders": [
    { "rank": 1, "address": "Dev1…", "label": "developer", "pctSupply": 9.8, "valueUsd": 226000,
      "unrealizedPnlPct": 1450, "q": 0.82, "reasons": ["developer wallet", "+1450% unrealized"] }
  ],
  "expectedSellSupplyPct": 18.4, "expectedSellUsd": 425000, "coverage": "top40", "accuracy": "full" }
```
`accuracy` is `"full"` or `"reduced"`.

### 8.4 `POST /simulate` (Simulator)
Request:
```json
{ "mint": "7xKX…", "sizeUsd": 500, "stopPct": 20, "scenario": "insiders", "maxLossPct": 30 }
```
`scenario` is one of `"calm"`, `"insiders"`, `"panic"`.

Response:
```json
{ "entry": { "priceUsd": 0.00231, "impactPct": 0.66, "tokens": 214800 },
  "naive": { "exitPriceUsd": 0.001848, "lossPct": 20.0 },
  "realistic": { "exitPriceUsd": 0.000991, "lossPct": 57.1, "slippagePct": 21.3, "sellersAhead": 6, "usdAhead": 310000 },
  "exitScore": 37, "maxSafeSizeUsd": 140,
  "curve": [{ "sizeUsd": 50, "realisticLossPct": 41.2 }, { "sizeUsd": 500, "realisticLossPct": 57.1 }],
  "assumptions": ["CPMM on 82% of liquidity; DLMM approximated", "q from top 40 holders"], "computedAt": "…" }
```

### 8.5 `POST /plans` (Create plan)
Request:
```json
{ "mint": "7xKX…", "wallet": "Fh3…", "sizeUsd": 140, "maxLossPct": 30, "tp": [{ "multiple": 2, "sellPct": 50 }, { "multiple": 4, "sellPct": 50 }], "mode": "paper" }
```
`mode` is `"paper"` or `"live"`.

Response:
```json
{ "id": "pl_…", "status": "draft", "mode": "paper",
  "orders": [
    { "kind": "sl", "triggerPriceUsd": 0.00197, "sellPct": 100, "expectedFillUsd": 0.00162, "note": "trigger raised from -20% to -15% so expected fill ≈ -30%" },
    { "kind": "tp", "triggerPriceUsd": 0.00462, "sellPct": 50, "trancheImpactPct": 1.9 }
  ] }
```

### 8.6 Plan management
- `GET /plans?wallet=…`, `GET /plans/:id`: the plan, its orders, fills and guard events.
- `POST /plans/:id/activate`: in paper mode the plan becomes active immediately. In live mode the response is:
  ```json
  { "transactions": [{ "purpose": "entry_swap", "base64": "AQAB…", "requestId": "…" }, { "purpose": "sl_order", "base64": "…" }] }
  ```
- `POST /plans/:id/submit`, body `{ "signed": [{ "requestId": "…", "base64": "…" }] }` → execute through Jupiter. Response: `{ "results": [{ "purpose": "entry_swap", "signature": "…", "status": "confirmed" }] }`.
- `POST /plans/:id/tighten`, body `{ "newStopPct": 10 }`: paper mode applies it; live mode returns cancel + create transactions to sign.
- `POST /plans/:id/cancel`.

### 8.7 `GET /plans/:id/events` (SSE)
- `guard.alert`, for example:
  ```json
  { "wallet": "Dev1…", "label": "developer", "soldUsd": 18200, "unrealizedPnlPct": 1450, "action": "tightened SL to -10%", "tx": "…" }
  ```
- `order.filled`
- `price.tick`

### 8.8 `GET /paper/portfolio?wallet=…`
`{ "cashUsd": 9860, "positions": [{ "mint": "…", "tokens": 60600, "avgPrice": 0.00231, "markUsd": 151, "pnlPct": 7.8 }], "realizedPnlUsd": -40 }`
Paper accounts start at 10,000 virtual USD per wallet.

### 8.9 `GET /accuracy`
`{ "samples": 312, "mapePct": 14.6, "medianAbsErrPct": 9.1, "byDex": [{ "dex": "raydium", "mapePct": 8.2 }], "points": [{ "predictedPct": -4.1, "actualPct": -3.7 }] }`

### 8.10 `GET /trending`
List of trending tokens with an Exit Score badge.

---

## 9. Database & jobs
| Table | Columns |
|---|---|
| `plans` | id, wallet, mint, mode, size_usd, max_loss_pct, status, created_at, sim_json |
| `orders` | id, plan_id, kind (entry/tp/sl), trigger_price, sell_pct, status, jupiter_order_id, tx, filled_price |
| `guard_events` | id, plan_id, at, wallet, label, sold_usd, pnl_pct, action, applied |
| `paper_accounts` | wallet, cash_usd, realized_pnl |
| `paper_positions` | wallet, mint, tokens, avg_price |
| `accuracy_samples` | id, pool, trade_tx, at, size_usd, predicted_pct, actual_pct, dex |

| Job | Schedule | Work |
|---|---|---|
| guard | every 30 s | For active plans: fetch trades, match sellers with top holders, alert/tighten |
| paperFills | every 15 s | Batched token prices → trigger paper TP/SL with simulated fills |
| liveSync | every 1 min | Jupiter order status → orders table |
| accuracy | hourly | Large sells on trending pools → compare predicted vs actual |

---

## 10. Core algorithms

### 10.1 Pool reserves
For a CPMM pool:
- `quoteReserveUsd ≈ reserve_in_usd / 2`
- `baseReserve = (reserve_in_usd / 2) / base_token_price_usd`
- `k = baseReserve × quoteReserve`

Concentrated pools (Orca, Raydium CLMM, Meteora DLMM) are approximated as CPMM with depth factor `DEPTH_FACTOR_CLMM` (default 0.6), calibrated on the accuracy page, and flagged `approx`.

### 10.2 Sell probability per holder (`q_i`, 0–1)
```
z = 0.9·log1p(max(unrealizedPnlPct,0)/100) + 1.2·isDev + 0.8·isEarlyOrSniperLabel
  + 1.0·soldRecently(trades in last 1h) − 0.6·isLp/Program + scenarioBias
q = sigmoid(z − 1.5)
```
- `scenarioBias`: calm −1, insiders 0, panic +1.
- Exchange/program/LP accounts are excluded from the queue.
- Weights are versioned and shown on the "Methodology" tab.

### 10.3 Exit replay
1. Apply your entry buy to the main pools (routing in proportion to liquidity).
2. Order holders by `q` descending. Each sells `q_i × holding` through the pools; sells are routed greedily to the pool with the best marginal price.
3. Your stop triggers once the price crosses the trigger. Your sell is executed after the sellers ahead of you who have `q ≥ 0.5`. That gives the **realistic fill** = average execution price of your sell.
4. `realisticLossPct = 1 − fillValue / entryValue`.

### 10.4 Exit Score (0–100, higher is safer)
`ExitScore = 100 × (1 − realisticLoss_insiders(size=$100)) × liquidityFactor × (1 − devHold/100)^0.5`
`liquidityFactor = min(1, log10(reserveUsd)/6)`

### 10.5 Max safe size
Binary search over size ∈ [$10, $50k] for the largest size with `realisticLoss_insiders ≤ maxLossPct`.

### 10.6 Plan
- **SL trigger:** solve for the trigger price at which the expected realistic fill equals `−maxLossPct`.
- **TP tranches:** split each TP so the tranche's price impact is ≤ `TRANCHE_MAX_IMPACT` (2%).
- **Guard tightening:** move the SL up to `max(currentSL, price × (1 − 0.10))` after a qualifying insider sell.

---

## 11. Frontend pages
| Route | Content |
|---|---|
| `/` | Search box, trending tokens with Exit Score badges, a 3-step "how it works" |
| `/t/[mint]` | Header, **liquidity map** (stacked bar of pools), **exit queue** (ranked bars coloured by q, tooltips with reasons), **simulator** (size slider, stop %, scenario toggle, naive vs realistic result, size-vs-loss curve, max safe size callout) |
| `/t/[mint]/plan` | Plan builder (TP ladder editor, SL with "adjusted trigger" explanation), Paper/Live toggle with warning, wallet sign flow |
| `/plans/[id]` | Status, orders, live price, guard events timeline |
| `/portfolio` | Paper portfolio + live plans |
| `/accuracy` | Scatter (predicted vs actual), MAPE, methodology |

Attribution footer on every page. Design: trading-terminal dark, numbers in tabular mono, red/amber/green for Exit Score.

---

## 12. Solana integration
- Wallet connect and transaction signing (wallet adapter).
- Live entry swaps through Jupiter Swap on **mainnet**, opt-in and with small amounts.
- TP/SL as **Jupiter Trigger orders** (onchain limit orders) signed by the user.
- Paper mode needs no transactions; trades are recorded per wallet, identified with a `signMessage` login.
- The simulation is computed from Solana DEX pool reserves (via CoinGecko onchain data).

---

## 13. `.env.example`
```bash
COINGECKO_API_KEY=
COINGECKO_PLAN=pro
JUPITER_API_KEY=
SOLANA_RPC_MAINNET=
LIVE_TRADING_ENABLED=false     # true enables live mode in the UI
LIVE_MAX_SIZE_USD=25
GUARD_MIN_SELL_USD=2000
DEPTH_FACTOR_CLMM=0.6
TRANCHE_MAX_IMPACT=0.02
EXPLAIN_WITH_CLAUDE=false
ANTHROPIC_API_KEY=
DATABASE_URL=file:./data/slipstream.db
DATABASE_AUTH_TOKEN=
PORT=8788
WEB_ORIGIN=http://localhost:3000
NEXT_PUBLIC_API_URL=http://localhost:8788/api/v1
```

---

## 14. Security & compliance
- **Non-custodial:** the backend never sees private keys. Transactions are built by Jupiter and signed in the wallet.
- Live mode is capped (`LIVE_MAX_SIZE_USD`) and labelled "experimental, not financial advice".
- No paid tiers; no redistribution of raw holder lists beyond what's needed on screen.
- Accuracy numbers come from real observed trades only.
- Keys stay in env; the Jupiter key is server-side only.

---

## 15. Testing, deploy, demo
**Tests:**
- `cpmm.test.ts` (invariant, impact vs closed form)
- `queue.test.ts` (ordering, exclusions)
- `simulator.test.ts` (fixture token: realistic loss is always ≥ naive)
- `plan.test.ts` (SL trigger solves to the target fill)
- `exitScore.test.ts`
- Jupiter client tests with mocked fetch

**Deploy:** free tiers only: one Render free web service (Docker: pages, API and jobs) kept awake by an uptime ping, and Turso free for the database. Railway and Vercel from the original spec were dropped (Railway is paid after the trial; one Nuxt server replaces the separate web host).

**Demo (≤ 3:00):**
| Time | Scene |
|---|---|
| 0:00–0:20 | The −20% stop that filled at −55% (a real example from trades data) |
| 0:20–1:10 | Search token → liquidity map → exit queue (dev +1450%) → simulator: naive −20% vs realistic −57%; max safe size $140 |
| 1:10–1:50 | Build plan → adjusted SL → paper activate (and a live sign in Phantom with $5) |
| 1:50–2:25 | Guard event: insider sells → SL tightened → event timeline |
| 2:25–2:50 | Accuracy page: MAPE on real trades |
| 2:50–3:00 | Close + attribution |

---

## 16. Risks & timeline
| Risk | Mitigation |
|---|---|
| CLMM/DLMM pools are not CPMM | Depth factor calibrated on the accuracy page; flagged in the UI |
| `q` weights are arbitrary | Shown openly; the accuracy page validates impact; scenarios bound the uncertainty |
| Jupiter Trigger API details change | Isolated in `jupiter.ts`; paper mode is fully functional regardless |
| Top 40 holders only | Coverage label; remaining supply is modelled as diffuse retail with low q |

**Timeline:** simulator + API on 9 Dec → plans/paper/guard + Jupiter on 10 Dec → UI 9–11 Dec → **submit 12 Dec**.
