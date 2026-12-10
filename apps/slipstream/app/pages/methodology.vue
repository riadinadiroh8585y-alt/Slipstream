<script setup lang="ts">
import type { Methodology } from '@slipstream/shared'
import { api } from '~/utils/client.ts'
import Attribution from '~/components/Attribution.vue'
import PageState from '~/components/PageState.vue'
import { useApi } from '~/composables/useApi.ts'

definePageMeta({ title: 'Methodology' })

const m = useApi(() => api<Methodology>('/methodology'))
const endpoints = [
  ['/onchain/networks/solana/tokens/{mint}', 'Price, FDV, liquidity, volume, decimals'],
  ['/onchain/networks/solana/tokens/{mint}/info', 'Mint / freeze authority, developer holding, holder distribution'],
  ['/onchain/networks/solana/tokens/{mint}/pools', 'Every pool: reserve, DEX, price; the liquidity map'],
  ['/onchain/networks/solana/tokens/{mint}/top_holders?include_pnl_details=true', 'The exit queue: balances, unrealized PnL, labels'],
  ['/onchain/networks/solana/tokens/{mint}/top_traders', 'Realized profit, early-buyer labels'],
  ['/onchain/networks/solana/pools/{pool}/trades', 'Who sold in the last hour; guard alerts; accuracy samples'],
  ['/onchain/networks/solana/pools/{pool}/ohlcv/minute', '24h price line'],
  ['/onchain/simple/networks/solana/token_price/{mints}', 'Paper fills and live plan prices (batched)'],
  ['/onchain/networks/solana/trending_pools', 'Home page list and accuracy sampling'],
]
</script>

<template>
  <div class="max-w-3xl">
    <h1 class="text-2xl font-bold">Methodology</h1>
    <p class="mt-1 text-muted">Everything Slipstream shows is computed from public on-chain data with the model below. Weights are versioned so results can be reproduced.</p>
    <PageState :loading="m.loading.value" :error="m.error.value">
      <div v-if="m.data.value" class="mt-6 space-y-6 text-sm">
        <section class="card">
          <h2 class="font-semibold">1. Pools</h2>
          <p class="mt-1 text-muted">
            Each pool is modelled as constant product (x·y = k) from its reported reserve, half on each side. Concentrated
            pools (DLMM, CLMM, Orca) get {{ (m.data.value.depthFactorConcentrated * 100).toFixed(0) }}% of their reserve as
            usable depth and are marked "approx.". Fees come from the DEX (default {{ m.data.value.defaultFeePct }}%). Sells
            and buys route across all pools in small chunks, always to the best price. Dust pools and pools priced more than
            15% from the main pool are left out.
          </p>
        </section>
        <section class="card">
          <h2 class="font-semibold">2. The exit queue</h2>
          <p class="mt-1 text-muted">Each top holder gets a sell probability q = sigmoid(z), with z a weighted sum of:</p>
          <div class="overflow-x-auto">
            <table class="num mt-2 w-full">
              <tbody>
                <tr v-for="(v, k) in m.data.value.weights" :key="k" class="border-t border-rule"><td class="py-1">{{ k }}</td><td class="py-1 text-right">{{ v }}</td></tr>
              </tbody>
            </table>
          </div>
          <p class="mt-2 text-muted">Holders with q ≥ 0.5 sell before your stop. Pool and program accounts (label "LP") are excluded. Weights version <span class="num text-ink">{{ m.data.value.weightsVersion }}</span>.</p>
        </section>
        <section class="card">
          <h2 class="font-semibold">3. Scenarios</h2>
          <ul class="mt-2 space-y-1 text-muted">
            <li v-for="s in m.data.value.scenarios" :key="s.scenario">
              <span class="font-semibold text-ink">{{ s.scenario }}</span>: {{ s.description }}
              <span class="num text-faint">(bias {{ s.bias > 0 ? '+' : '' }}{{ s.bias }}, first wave sells {{ (s.firstWaveShare * 100).toFixed(0) }}% of their bag)</span>
            </li>
          </ul>
        </section>
        <section class="card">
          <h2 class="font-semibold">4. The replay</h2>
          <p class="mt-1 text-muted">
            Buy your size through the pools. The sellers ahead of you sell their first wave; the price falls to your stop; then
            your stop sells the whole position into what is left. Naive loss = the stop %. Realistic loss = what you'd actually
            receive. Max safe size is a binary search for the largest size whose realistic loss stays within your limit.
          </p>
        </section>
        <section class="card">
          <h2 class="font-semibold">5. Exit Score</h2>
          <p class="num mt-1 text-muted">{{ m.data.value.exitScoreFormula }}</p>
        </section>
        <section class="card">
          <h2 class="font-semibold">6. Plans and the guard</h2>
          <p class="mt-1 text-muted">
            The stop trigger is solved by bisection so the realistic fill lands at your loss limit. Take-profits are split so each
            tranche moves the price at most {{ m.data.value.trancheMaxImpactPct }}%. The guard reads each active plan's pool trades
            every 30 seconds; a sell by the developer or a top holder over 100% in profit raises an alert and tightens paper stops.
          </p>
        </section>
        <section class="card">
          <h2 class="font-semibold">Assumptions</h2>
          <ul class="mt-2 list-disc space-y-1 pl-5 text-muted">
            <li v-for="a in m.data.value.assumptions" :key="a">{{ a }}</li>
          </ul>
        </section>
        <section class="card">
          <h2 class="font-semibold">Data sources</h2>
          <div class="overflow-x-auto">
            <table class="mt-2 w-full">
              <tbody>
                <tr v-for="[path, use] in endpoints" :key="path" class="border-t border-rule align-top">
                  <td class="num py-1.5 pr-3 text-xs [overflow-wrap:anywhere]">{{ path }}</td>
                  <td class="py-1.5 text-muted">{{ use }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="mt-2 text-muted">Live swaps and the cross-check quote use Jupiter Swap v2 (<span class="num">/swap/v2/order</span>, <span class="num">/swap/v2/execute</span>).</p>
          <Attribution compact />
        </section>
      </div>
    </PageState>
  </div>
</template>
