<script setup lang="ts">
import type { Portfolio } from '@slipstream/shared'
import { computed } from 'vue'
import { api } from '~/utils/client.ts'
import Attribution from '~/components/Attribution.vue'
import PageState from '~/components/PageState.vue'
import StatTile from '~/components/StatTile.vue'
import { ago, pct, price, usd, signClass } from '~/utils/format.ts'
import { useApi } from '~/composables/useApi.ts'

definePageMeta({ title: 'Paper portfolio', walletOnly: true })

const pf = useApi(() => api<Portfolio>('/paper/portfolio'))
const d = computed(() => pf.data.value)
const equity = computed(() => (d.value ? d.value.cashUsd + d.value.positions.reduce((s, p) => s + (p.valueUsd ?? 0), 0) : null))
const statusText = { draft: 'Draft', active: 'Active', closed: 'Closed', cancelled: 'Cancelled' }
</script>

<template>
  <PageState :loading="pf.loading.value" :error="pf.error.value">
    <div v-if="d">
      <h1 class="text-2xl font-bold">Paper portfolio</h1>
      <p class="mt-1 text-sm text-muted">Simulated money, real prices: fills use the same pool model as the simulator, not the screen price.</p>
      <section class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatTile label="Equity" :value="usd(equity)" />
        <StatTile label="Cash" :value="usd(d.cashUsd)" />
        <StatTile label="Realized PnL" :value="usd(d.realizedPnlUsd)" />
        <StatTile label="Return" :value="pct(equity !== null ? (equity / d.startingCashUsd - 1) * 100 : null, { signed: true, digits: 2 })" :note="`from ${usd(d.startingCashUsd)}`" />
      </section>

      <section class="card mt-4">
        <h2 class="font-semibold">Open positions</h2>
        <p v-if="!d.positions.length" class="mt-2 text-sm text-muted">No open positions. <NuxtLink to="/" class="underline">Find a token</NuxtLink> and build a plan.</p>
        <div v-else class="overflow-x-auto">
          <table class="mt-2 w-full text-sm">
            <thead class="text-left text-xs text-faint">
              <tr><th class="py-1 font-normal">Token</th><th class="py-1 text-right font-normal">Avg price</th><th class="py-1 text-right font-normal">Mark</th><th class="py-1 text-right font-normal">Value</th><th class="py-1 text-right font-normal">PnL</th></tr>
            </thead>
            <tbody>
              <tr v-for="p in d.positions" :key="p.planId" class="border-t border-rule">
                <td class="py-1.5"><NuxtLink :to="`/plans/${p.planId}`" class="font-semibold hover:underline">{{ p.symbol }}</NuxtLink></td>
                <td class="num py-1.5 text-right">{{ price(p.avgPriceUsd) }}</td>
                <td class="num py-1.5 text-right">{{ price(p.markPriceUsd) }}</td>
                <td class="num py-1.5 text-right">{{ usd(p.valueUsd) }}</td>
                <td class="num py-1.5 text-right" :class="signClass(p.pnlPct)">{{ pct(p.pnlPct, { signed: true }) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="card mt-4">
        <h2 class="font-semibold">All plans</h2>
        <p v-if="!d.plans.length" class="mt-2 text-sm text-muted">No plans yet.</p>
        <ul v-else class="mt-2 divide-y divide-rule text-sm">
          <li v-for="p in d.plans" :key="p.id" class="flex flex-wrap items-center gap-3 py-2">
            <NuxtLink :to="`/plans/${p.id}`" class="font-semibold hover:underline">{{ p.symbol }}</NuxtLink>
            <span class="chip">{{ p.mode === 'paper' ? 'Paper' : 'Live' }}</span>
            <span class="chip">{{ statusText[p.status] }}</span>
            <span class="num text-muted">{{ usd(p.sizeUsd) }}</span>
            <span class="num ml-auto" :class="signClass(p.pnlPct)">{{ pct(p.pnlPct, { signed: true }) }}</span>
            <span class="w-24 text-right text-xs text-faint">{{ ago(p.createdAt) }}</span>
          </li>
        </ul>
      </section>
      <Attribution compact />
    </div>
  </PageState>
</template>
