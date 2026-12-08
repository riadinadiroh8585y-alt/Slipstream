<script setup lang="ts">
import { computed } from 'vue'
import { scoreBand } from '~/utils/format.ts'

/** Exit Score 0–100 with its band in words: the colour never carries the meaning alone. */
const props = defineProps<{ score: number | null | undefined; size?: 'sm' | 'lg' }>()
const band = computed(() => scoreBand(props.score))
const ring = computed(
  () =>
    ({
      good: 'border-good',
      warning: 'border-warning',
      critical: 'border-critical',
      none: 'border-rule',
    })[band.value.tone],
)
const dot = computed(
  () =>
    ({
      good: 'bg-good',
      warning: 'bg-warning',
      critical: 'bg-critical',
      none: 'bg-faint',
    })[band.value.tone],
)
</script>

<template>
  <span
    class="inline-flex items-center gap-2 rounded-lg border bg-card"
    :class="[ring, size === 'lg' ? 'px-3 py-2' : 'px-2 py-0.5']"
    :title="`Exit Score ${score ?? '—'} / 100: ${band.label}`"
  >
    <span class="inline-block rounded-full" :class="[dot, size === 'lg' ? 'h-3 w-3' : 'h-2 w-2']" aria-hidden="true"></span>
    <span class="num font-semibold" :class="size === 'lg' ? 'text-2xl' : 'text-sm'">{{ score ?? '—' }}</span>
    <span class="text-muted" :class="size === 'lg' ? 'text-sm' : 'text-xs'">{{ band.label }}</span>
  </span>
</template>
