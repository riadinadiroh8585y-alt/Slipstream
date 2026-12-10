<script setup lang="ts">
import type { AccuracyPoint, AccuracyReport } from '@slipstream/shared'
import { computed, ref } from 'vue'
import { api } from '~/utils/client.ts'
import Attribution from '~/components/Attribution.vue'
import PageState from '~/components/PageState.vue'
import StatTile from '~/components/StatTile.vue'
import { ago, pct, usd } from '~/utils/format.ts'
import { useApi } from '~/composables/useApi.ts'

definePageMeta({ title: 'Model accuracy' })

/**
 * Predicted vs actual price impact of real sells observed on trending pools. Every point is a
 * real trade: the model predicts its impact from the pools just before it, then we compare with
 * the price right after it.
 */
const report = useApi(() => api<AccuracyReport>('/accuracy'))
const r = computed(() => report.data.value)

const S = 340
const M = 40
const inner = S - M - 12
const max = computed(() => {
  const v = (r.value?.points ?? []).flatMap((p) => [Math.abs(p.predictedPct), Math.abs(p.actualPct)])
  return Math.max(2, Math.ceil(Math.min(30, Math.max(...v, 1))))
})
const sx = (v: number) => M + (Math.min(Math.abs(v), max.value) / max.value) * inner
const sy = (v: number) => 12 + inner - (Math.min(Math.abs(v), max.value) / max.value) * inner
const ticks = computed(() => {
  const step = max.value > 10 ? 5 : max.value > 4 ? 2 : 1
  const out: number[] = []
  for (let v = 0; v <= max.value; v += step) out.push(v)
  return out
})
const hover = ref<AccuracyPoint | null>(null)
</script>

<template>
  <div>
    <h1 class="text-2xl font-bold">Is the model right?</h1>
    <p class="mt-1 max-w-3xl text-sm text-muted">
      Every hour Slipstream takes real sells of $300 or more on trending Solana pools, predicts each sell's price impact from
      the pool before it, and compares with the price right after it. Only observed trades are used; nothing here is simulated.
    </p>
    <PageState :loading="report.loading.value" :error="report.error.value" :empty="!r?.samples" empty-text="No samples yet: the accuracy job runs every hour and records real trades only.">
      <div v-if="r">
        <section class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatTile label="Samples" :value="r.samples.toLocaleString('en-US')" />
          <StatTile label="Mean abs. error" :value="r.meanAbsErrPct === null ? '—' : `${r.meanAbsErrPct.toFixed(2)} pts`" note="percentage points of impact" />
          <StatTile label="Median abs. error" :value="r.medianAbsErrPct === null ? '—' : `${r.medianAbsErrPct.toFixed(2)} pts`" />
          <StatTile label="Updated" :value="ago(r.updatedAt)" />
        </section>
        <div class="mt-4 grid gap-4 lg:grid-cols-5">
          <section class="card min-w-0 lg:col-span-3">
            <h2 class="font-semibold">Predicted vs actual price impact</h2>
            <p class="text-xs text-faint">Dots on the diagonal are perfect predictions. Above it, the real impact was bigger than predicted.</p>
            <div class="relative mx-auto mt-2 max-w-md">
              <svg :viewBox="`0 0 ${S} ${S}`" class="w-full" role="img" aria-label="Scatter of predicted versus actual price impact">
                <line v-for="t in ticks" :key="`gx${t}`" :x1="sx(t)" :x2="sx(t)" y1="12" :y2="12 + inner" stroke="var(--color-grid)" stroke-width="1" />
                <line v-for="t in ticks" :key="`gy${t}`" :x1="M" :x2="M + inner" :y1="sy(t)" :y2="sy(t)" stroke="var(--color-grid)" stroke-width="1" />
                <text v-for="t in ticks" :key="`tx${t}`" :x="sx(t)" :y="S - 14" text-anchor="middle" font-size="10" fill="var(--color-muted)" class="num">{{ t }}%</text>
                <text v-for="t in ticks" :key="`ty${t}`" :x="M - 6" :y="sy(t) + 3" text-anchor="end" font-size="10" fill="var(--color-muted)" class="num">{{ t }}%</text>
                <text :x="M + inner / 2" :y="S - 1" text-anchor="middle" font-size="10" fill="var(--color-muted)">predicted</text>
                <text :x="10" :y="12 + inner / 2" text-anchor="middle" font-size="10" fill="var(--color-muted)" :transform="`rotate(-90 10 ${12 + inner / 2})`">actual</text>
                <line :x1="sx(0)" :y1="sy(0)" :x2="sx(max)" :y2="sy(max)" stroke="var(--color-axis)" stroke-width="1" />
                <circle
                  v-for="(p, i) in r.points"
                  :key="i"
                  :cx="sx(p.predictedPct)"
                  :cy="sy(p.actualPct)"
                  :r="hover === p ? 6 : 4"
                  fill="var(--color-series-1)"
                  fill-opacity="0.75"
                  stroke="var(--color-card)"
                  stroke-width="2"
                  @pointerenter="hover = p"
                  @pointerleave="hover = null"
                />
              </svg>
              <div v-if="hover" class="pointer-events-none absolute right-2 top-2 rounded-lg border border-rule bg-raised px-3 py-2 text-xs">
                <p class="font-semibold">{{ usd(hover.sizeUsd) }} sell · {{ hover.dex }}</p>
                <p>Predicted <span class="num">{{ pct(hover.predictedPct, { digits: 2 }) }}</span></p>
                <p>Actual <span class="num">{{ pct(hover.actualPct, { digits: 2 }) }}</span></p>
              </div>
            </div>
          </section>
          <section class="card min-w-0 lg:col-span-2">
            <h2 class="font-semibold">By DEX</h2>
            <div class="overflow-x-auto">
              <table class="mt-2 w-full text-sm">
                <thead class="text-left text-xs text-faint"><tr><th class="py-1 font-normal">DEX</th><th class="py-1 text-right font-normal">Samples</th><th class="py-1 text-right font-normal">Mean abs. error</th></tr></thead>
                <tbody>
                  <tr v-for="d in r.byDex" :key="d.dex" class="border-t border-rule">
                    <td class="py-1.5">{{ d.dex }}</td>
                    <td class="num py-1.5 text-right">{{ d.samples }}</td>
                    <td class="num py-1.5 text-right">{{ d.meanAbsErrPct.toFixed(2) }} pts</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p class="mt-3 text-xs text-faint">Concentrated-liquidity pools (DLMM, CLMM, Orca) are approximated as constant-product with 60% usable depth, so expect larger errors there.</p>
          </section>
        </div>
        <Attribution compact />
      </div>
    </PageState>
  </div>
</template>
