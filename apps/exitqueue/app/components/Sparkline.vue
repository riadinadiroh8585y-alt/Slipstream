<script setup lang="ts">
import { computed, ref } from 'vue'
import { price } from '~/utils/format.ts'

/** 24h price line (single series, so no legend). Hover shows the close at that time. */
const props = defineProps<{ points: { t: number; close: number }[]; width?: number; height?: number }>()
const W = computed(() => props.width ?? 220)
const H = computed(() => props.height ?? 48)
const range = computed(() => {
  const v = props.points.map((p) => p.close)
  return { lo: Math.min(...v), hi: Math.max(...v) }
})
const x = (i: number) => 2 + (i / Math.max(1, props.points.length - 1)) * (W.value - 4)
const y = (v: number) => H.value - 3 - ((v - range.value.lo) / (range.value.hi - range.value.lo || 1)) * (H.value - 6)
const path = computed(() => props.points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.close).toFixed(1)}`).join(' '))
const hover = ref<number | null>(null)
function onMove(e: PointerEvent) {
  const rect = (e.currentTarget as SVGElement).getBoundingClientRect()
  const i = Math.round(((e.clientX - rect.left) / rect.width) * (props.points.length - 1))
  hover.value = Math.min(props.points.length - 1, Math.max(0, i))
}
const hp = computed(() => (hover.value === null ? null : props.points[hover.value]))
</script>

<template>
  <div v-if="points.length >= 2" class="relative inline-block">
    <svg :width="W" :height="H" :viewBox="`0 0 ${W} ${H}`" role="img" aria-label="Price over the last 24 hours" @pointermove="onMove" @pointerleave="hover = null">
      <path :d="path" fill="none" stroke="var(--color-series-1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
      <circle v-if="hover === null" :cx="x(points.length - 1)" :cy="y(points.at(-1)!.close)" r="4" fill="var(--color-series-1)" stroke="var(--color-card)" stroke-width="2" />
      <template v-if="hp && hover !== null">
        <line :x1="x(hover)" :x2="x(hover)" y1="0" :y2="H" stroke="var(--color-muted)" stroke-width="1" />
        <circle :cx="x(hover)" :cy="y(hp.close)" r="4" fill="var(--color-series-1)" stroke="var(--color-card)" stroke-width="2" />
      </template>
    </svg>
    <div v-if="hp" class="pointer-events-none absolute -top-9 left-0 whitespace-nowrap rounded border border-rule bg-raised px-2 py-1 text-xs">
      <span class="num">{{ price(hp.close) }}</span>
      <span class="ml-1 text-faint">{{ new Date(hp.t * 1000).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) }}</span>
    </div>
  </div>
</template>
