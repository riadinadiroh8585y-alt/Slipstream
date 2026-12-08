<script lang="ts">
export interface TimelineItem {
  id: string
  at: string
  title: string
  detail?: string
  wallet?: string | null
  tx?: string | null
  alert?: boolean
}
</script>

<script setup lang="ts">
import { ago, short, solscan } from '~/utils/format.ts'
/** Guard alerts, fills and plan changes, newest first. */
defineProps<{ items: TimelineItem[] }>()
</script>

<template>
  <ol class="space-y-3">
    <li v-for="e in items" :key="e.id" class="flex gap-3">
      <span class="mt-1.5 inline-block h-2.5 w-2.5 shrink-0 rounded-full" :class="e.alert ? 'bg-warning' : 'bg-axis'" aria-hidden="true"></span>
      <div class="min-w-0 text-sm">
        <p><span v-if="e.alert" class="font-semibold">Alert · </span>{{ e.title }}</p>
        <p v-if="e.detail" class="text-muted">{{ e.detail }}</p>
        <p class="text-xs text-faint">
          {{ ago(e.at) }}
          <template v-if="e.wallet"> · <a :href="solscan('account', e.wallet)" target="_blank" rel="noopener" class="num underline">{{ short(e.wallet) }}</a></template>
          <template v-if="e.tx"> · <a :href="solscan('tx', e.tx)" target="_blank" rel="noopener" class="underline">tx</a></template>
        </p>
      </div>
    </li>
    <li v-if="!items.length" class="text-sm text-muted">Nothing yet. The guard checks this token's pools every 30 seconds.</li>
  </ol>
</template>
