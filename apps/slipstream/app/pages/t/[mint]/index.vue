<script setup lang="ts">
import type { ExitQueue, LiquidityMap, SimResult, TokenHeader } from '@slipstream/shared'
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, ApiRequestError } from '~/utils/client.ts'
import Attribution from '~/components/Attribution.vue'
import ExitScoreBadge from '~/components/ExitScoreBadge.vue'
import LiquidityMapView from '~/components/LiquidityMap.vue'
import PageState from '~/components/PageState.vue'
import QueueBars from '~/components/QueueBars.vue'
import SimulatorPanel from '~/components/SimulatorPanel.vue'
import Sparkline from '~/components/Sparkline.vue'
import StatTile from '~/components/StatTile.vue'
import { age, num, pct, price, solscan, usd, signClass } from '~/utils/format.ts'
import { useApi } from '~/composables/useApi.ts'

definePageMeta({ title: 'Token' })

const route = useRoute()
const router = useRouter()
const mint = computed(() => String(route.params.mint))
const header = useApi(async () => {
  const address = mint.value
  try {
    return await api<TokenHeader>(`/tokens/${address}`, { timeoutMs: 45_000 })
  } catch (err) {
    // A pool address (from a GeckoTerminal or DexScreener link) is not a token: move to its token.
    if (!(err instanceof ApiRequestError) || err.status !== 404) throw err
    const resolved = await api<{ mint: string }>(`/resolve/${address}`, { timeoutMs: 20_000 }).catch(() => null)
    if (!resolved || resolved.mint === address) throw err
    await router.replace(`/t/${resolved.mint}`)
    return new Promise<TokenHeader>(() => {}) // the route change reloads the header for the token
  }
})
// The rest loads once the token is known to exist (the server then answers from the same market
// snapshot, so this costs no extra upstream calls); a wrong address makes one request, not four.
const afterHeader = <T,>(load: () => Promise<T>) => () => (header.data.value ? load() : new Promise<T>(() => {}))
const liquidity = useApi(afterHeader(() => api<LiquidityMap>(`/tokens/${mint.value}/liquidity`, { timeoutMs: 45_000 })))
const queue = useApi(afterHeader(() => api<ExitQueue>(`/tokens/${mint.value}/queue`, { timeoutMs: 45_000 })))
const chart = useApi(afterHeader(() => api<{ points: [number, number][] }>(`/tokens/${mint.value}/chart`, { timeoutMs: 45_000 })))
const points = computed(() => (chart.data.value?.points ?? []).map(([t, close]) => ({ t, close })))
const sim = ref<SimResult | null>(null)
/** Some token images point at dead hosts: hide the broken icon instead of showing it. */
const imageFailed = ref(false)
const h = computed(() => header.data.value)

const flags = computed(() => {
  const x = h.value
  if (!x) return []
  const out: { text: string; bad: boolean }[] = []
  if (x.mintAuthority) out.push({ text: 'Mint authority active: supply can grow', bad: true })
  if (x.freezeAuthority) out.push({ text: 'Freeze authority active: wallets can be frozen', bad: true })
  if ((x.devHoldingPct ?? 0) > 5) out.push({ text: `Developer holds ${pct(x.devHoldingPct)}`, bad: true })
  if ((x.top10Pct ?? 0) > 40) out.push({ text: `Top 10 hold ${pct(x.top10Pct)}`, bad: true })
  if (x.ageHours !== null && x.ageHours < 24) out.push({ text: `Only ${age(x.ageHours)} old`, bad: true })
  if (!out.length) out.push({ text: 'No authority or concentration red flags', bad: false })
  return out
})
</script>

<template>
  <PageState :loading="header.loading.value" :error="header.error.value" loading-text="Reading pools, holders and trades from CoinGecko…">
    <div v-if="h">
      <!-- Header -->
      <section class="flex flex-wrap items-start justify-between gap-4">
        <div class="flex items-center gap-3">
          <img v-if="h.image && !imageFailed" :src="h.image" alt="" class="h-12 w-12 rounded-full" @error="imageFailed = true" />
          <div>
            <h1 class="text-2xl font-bold">{{ h.symbol }} <span class="text-base font-normal text-muted">{{ h.name }}</span></h1>
            <p class="flex flex-wrap items-baseline gap-x-3 text-sm">
              <span class="num text-lg">{{ price(h.priceUsd) }}</span>
              <span class="num" :class="signClass(h.priceChange24hPct)">{{ pct(h.priceChange24hPct, { signed: true }) }} 24h</span>
              <a :href="solscan('token', h.mint)" target="_blank" rel="noopener" class="num text-xs text-faint hover:underline">{{ h.mint }}</a>
            </p>
          </div>
        </div>
        <div class="flex w-full flex-wrap items-center gap-4 sm:w-auto">
          <Sparkline v-if="points.length >= 2" :points="points" :width="180" :height="44" />
          <ExitScoreBadge :score="sim?.exitScore ?? h.exitScore" size="lg" />
          <NuxtLink :to="`/t/${mint}/plan`" class="btn btn-primary w-full justify-center whitespace-nowrap sm:w-auto">Build an exit plan</NuxtLink>
        </div>
      </section>

      <section class="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile label="Liquidity" :value="usd(h.liquidityUsd, { compact: true })" />
        <StatTile label="24h volume" :value="usd(h.volume24hUsd, { compact: true })" />
        <StatTile label="Market cap" :value="usd(h.marketCapUsd ?? h.fdvUsd, { compact: true })" />
        <StatTile label="Holders" :value="num(h.holders)" />
        <StatTile label="Top 10 hold" :value="pct(h.top10Pct)" />
        <StatTile label="Age" :value="age(h.ageHours)" />
      </section>
      <ul class="mt-3 flex flex-wrap gap-2 text-xs">
        <li v-for="f in flags" :key="f.text" class="chip">
          <span aria-hidden="true">{{ f.bad ? '⚠' : '✓' }}</span>{{ f.text }}
        </li>
        <li v-if="h.accuracy === 'reduced'" class="chip"><span aria-hidden="true">⚠</span>Reduced accuracy: holder PnL not available yet</li>
      </ul>

      <!-- Simulator + liquidity -->
      <div class="mt-6 grid gap-4 lg:grid-cols-5">
        <div class="min-w-0 lg:col-span-3">
          <SimulatorPanel :mint="mint" :symbol="h.symbol" @result="sim = $event" />
          <Attribution compact />
        </div>
        <div class="min-w-0 space-y-4 lg:col-span-2">
          <section class="card">
            <PageState :loading="liquidity.loading.value" :error="liquidity.error.value">
              <LiquidityMapView v-if="liquidity.data.value" :map="liquidity.data.value" />
            </PageState>
          </section>
          <section class="card text-sm">
            <h3 class="font-semibold">What the Exit Score means</h3>
            <p class="mt-1 text-muted">
              0–100, from a $100 position with a −20% stop in the "insiders exit" scenario: how much worse than the stop
              you'd fill, how deep the pools are, and how much supply sits with likely sellers.
              <NuxtLink to="/methodology" class="underline">Formula</NuxtLink>
            </p>
            <p class="mt-2 text-xs text-faint">≥ 70 easy exit · 40–69 caution · &lt; 40 hard exit</p>
          </section>
        </div>
      </div>

      <!-- Queue -->
      <section class="card mt-4">
        <PageState :loading="queue.loading.value" :error="queue.error.value">
          <QueueBars v-if="queue.data.value" :queue="queue.data.value" />
        </PageState>
      </section>
      <Attribution compact />
    </div>
  </PageState>
</template>
