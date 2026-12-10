<script setup lang="ts">
import type { LossPoint } from '@slipstream/shared'
import { computed, ref } from 'vue'
import { loss, usd } from '~/utils/format.ts'

/**
 * Size vs loss: what the stop promises (naive) against what the exit queue and pool depth
 * deliver (realistic). One y-axis (loss %), log x-axis (position size).
 */
const props = defineProps<{ curve: LossPoint[]; sizeUsd: number; maxLossPct: number }>()

const W = 560
const H = 220
const M = { l: 44, r: 84, t: 12, b: 30 }
const iw = W - M.l - M.r
const ih = H - M.t - M.b

const xs = computed(() => props.curve.map((p) => p.sizeUsd))
const lx = (v: number) => Math.log10(v)
const x = (v: number) => {
  const lo = lx(xs.value[0] ?? 10)
  const hi = lx(xs.value.at(-1) ?? 100_000)
  return M.l + ((lx(v) - lo) / (hi - lo || 1)) * iw
}
const yMax = computed(() => {
  const top = Math.max(props.maxLossPct, ...props.curve.map((p) => Math.max(p.naiveLossPct, p.realisticLossPct)))
  return Math.min(100, Math.ceil((top + 5) / 10) * 10)
})
const y = (v: number) => M.t + ih - (Math.min(v, yMax.value) / yMax.value) * ih
const ticksY = computed(() => {
  const step = yMax.value > 50 ? 20 : 10
  const out: number[] = []
  for (let v = 0; v <= yMax.value; v += step) out.push(v)
  return out
})
const ticksX = computed(() => [25, 100, 1_000, 10_000, 100_000].filter((v) => v >= (xs.value[0] ?? 0) && v <= (xs.value.at(-1) ?? 0)))
const line = (key: 'naiveLossPct' | 'realisticLossPct') =>
  props.curve.map((p, i) => `${i ? 'L' : 'M'}${x(p.sizeUsd).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ')
const last = computed(() => props.curve.at(-1))

const hover = ref<LossPoint | null>(null)
function onMove(e: PointerEvent) {
  const svg = e.currentTarget as SVGSVGElement
  const rect = svg.getBoundingClientRect()
  const px = ((e.clientX - rect.left) / rect.width) * W
  let best: LossPoint | null = null
  let bestD = Infinity
  for (const p of props.curve) {
    const d = Math.abs(x(p.sizeUsd) - px)
    if (d < bestD) [best, bestD] = [p, d]
  }
  hover.value = best
}
const fmtTick = (v: number) => (v >= 1000 ? `$${v / 1000}K` : `$${v}`)
</script>

<template>
  <figure>
    <figcaption class="flex flex-wrap items-baseline justify-between gap-2">
      <span class="font-semibold">Loss at your stop, by position size</span>
      <span class="flex gap-4 text-xs text-muted">
        <span class="flex items-center gap-1.5"><span class="inline-block h-0.5 w-4 rounded bg-series-2"></span>Naive (stop price)</span>
        <span class="flex items-center gap-1.5"><span class="inline-block h-0.5 w-4 rounded bg-series-1"></span>Realistic (after the queue)</span>
      </span>
    </figcaption>
    <div class="relative mt-2">
      <svg :viewBox="`0 0 ${W} ${H}`" class="w-full touch-none select-none" role="img" aria-label="Loss by position size, naive versus realistic" @pointermove="onMove" @pointerleave="hover = null">
        <g>
          <line v-for="t in ticksY" :key="t" :x1="M.l" :x2="M.l + iw" :y1="y(t)" :y2="y(t)" stroke="var(--color-grid)" stroke-width="1" />
          <text v-for="t in ticksY" :key="`l${t}`" :x="M.l - 8" :y="y(t) + 4" text-anchor="end" class="num" font-size="11" fill="var(--color-muted)">{{ t ? `−${t}%` : '0%' }}</text>
          <text v-for="t in ticksX" :key="`x${t}`" :x="x(t)" :y="H - 8" text-anchor="middle" class="num" font-size="11" fill="var(--color-muted)">{{ fmtTick(t) }}</text>
          <line :x1="M.l" :x2="M.l + iw" :y1="M.t + ih" :y2="M.t + ih" stroke="var(--color-axis)" stroke-width="1" />
        </g>
        <!-- Your loss limit -->
        <line :x1="M.l" :x2="M.l + iw" :y1="y(maxLossPct)" :y2="y(maxLossPct)" stroke="var(--color-critical)" stroke-width="1" opacity="0.7" />
        <text :x="M.l + iw + 6" :y="y(maxLossPct) + 4" font-size="11" fill="var(--color-muted)">your limit</text>
        <!-- Your size -->
        <line :x1="x(sizeUsd)" :x2="x(sizeUsd)" :y1="M.t" :y2="M.t + ih" stroke="var(--color-faint)" stroke-width="1" />
        <path :d="line('naiveLossPct')" fill="none" stroke="var(--color-series-2)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
        <path :d="line('realisticLossPct')" fill="none" stroke="var(--color-series-1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
        <template v-if="last">
          <text :x="M.l + iw + 6" :y="y(last.realisticLossPct) + 4" font-size="11" fill="var(--color-ink)" class="num">{{ loss(last.realisticLossPct) }}</text>
        </template>
        <template v-if="hover">
          <line :x1="x(hover.sizeUsd)" :x2="x(hover.sizeUsd)" :y1="M.t" :y2="M.t + ih" stroke="var(--color-muted)" stroke-width="1" />
          <circle :cx="x(hover.sizeUsd)" :cy="y(hover.naiveLossPct)" r="4.5" fill="var(--color-series-2)" stroke="var(--color-card)" stroke-width="2" />
          <circle :cx="x(hover.sizeUsd)" :cy="y(hover.realisticLossPct)" r="4.5" fill="var(--color-series-1)" stroke="var(--color-card)" stroke-width="2" />
        </template>
      </svg>
      <div
        v-if="hover"
        class="pointer-events-none absolute top-0 rounded-lg border border-rule bg-raised px-3 py-2 text-xs shadow-xl"
        :style="{ left: `${(x(hover.sizeUsd) / W) * 100}%`, transform: x(hover.sizeUsd) > W / 2 ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)' }"
      >
        <p class="font-semibold">{{ usd(hover.sizeUsd) }} position</p>
        <p class="mt-1 flex items-center gap-1.5"><span class="inline-block h-2 w-2 rounded-full bg-series-1"></span>Realistic <span class="num ml-auto pl-3">{{ loss(hover.realisticLossPct) }}</span></p>
        <p class="flex items-center gap-1.5"><span class="inline-block h-2 w-2 rounded-full bg-series-2"></span>Naive <span class="num ml-auto pl-3">{{ loss(hover.naiveLossPct) }}</span></p>
      </div>
    </div>
    <details class="mt-1 text-xs text-muted">
      <summary class="cursor-pointer">Table view</summary>
      <div class="overflow-x-auto">
        <table class="num mt-2 w-full">
          <thead><tr class="text-left text-faint"><th class="font-normal">Size</th><th class="text-right font-normal">Naive</th><th class="text-right font-normal">Realistic</th></tr></thead>
          <tbody>
            <tr v-for="p in curve" :key="p.sizeUsd"><td>{{ usd(p.sizeUsd) }}</td><td class="text-right">{{ loss(p.naiveLossPct) }}</td><td class="text-right">{{ loss(p.realisticLossPct) }}</td></tr>
          </tbody>
        </table>
      </div>
    </details>
  </figure>
</template>
