<script setup lang="ts">
import type { ExitQueue } from '@slipstream/shared'
import { computed, ref } from 'vue'
import { pct, short, solscan, usd } from '~/utils/format.ts'

/**
 * The exit queue: top holders ranked by how likely they are to sell before you.
 * Bar = sell probability; "Ahead of you" marks the first wave that sells before your stop.
 */
const props = defineProps<{ queue: ExitQueue }>()
const showAll = ref(false)
const rows = computed(() => [...props.queue.holders].sort((a, b) => b.q - a.q).slice(0, showAll.value ? 40 : 10))
const roleText = { developer: 'Developer', early: 'Early buyer', holder: 'Holder', aggregate: 'Holder group' }
</script>

<template>
  <div>
    <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h3 class="font-semibold">Exit queue</h3>
      <p class="text-sm text-muted">
        <span class="num text-ink">{{ queue.holders.filter((h) => h.q >= 0.5).length }}</span> likely sellers ·
        <span class="num text-ink">{{ usd(queue.expectedSellUsd, { compact: true }) }}</span> expected to sell
      </p>
    </div>
    <p class="mt-1 text-xs text-faint">
      Holders ranked by sell probability, from profit, role and what they sold in the last hour. Data: {{ queue.coverage }}.
      <span v-if="queue.accuracy === 'reduced'" class="text-warning">Reduced accuracy: holder PnL is not available yet for this token.</span>
    </p>
    <div class="overflow-x-auto">
      <table class="mt-3 w-full text-sm">
        <thead class="text-left text-xs text-faint">
          <tr>
            <th class="py-1 font-normal">Wallet</th>
            <th class="py-1 text-right font-normal">Holds</th>
            <th class="py-1 text-right font-normal">PnL</th>
            <th class="w-2/5 py-1 pl-3 font-normal">Sell probability</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="h in rows" :key="h.address" class="border-t border-rule align-middle" :title="h.reasons.join(' · ') || 'No strong sell signal'">
            <td class="py-1.5">
              <a v-if="h.role !== 'aggregate'" :href="solscan('account', h.address)" target="_blank" rel="noopener" class="num hover:underline">{{ short(h.address) }}</a>
              <span v-else class="text-muted">{{ h.label ?? 'Holders' }}</span>
              <span v-if="h.role !== 'holder'" class="chip ml-1">{{ roleText[h.role] }}</span>
            </td>
            <td class="num py-1.5 text-right">{{ usd(h.valueUsd, { compact: true }) }}</td>
            <td class="num py-1.5 text-right" :class="(h.unrealizedPnlPct ?? 0) > 0 ? 'text-good-ink' : 'text-muted'">{{ pct(h.unrealizedPnlPct, { signed: true }) }}</td>
            <td class="py-1.5 pl-3">
              <div class="flex items-center gap-2">
                <div class="h-2 flex-1 rounded-full bg-raised">
                  <div class="h-2 rounded-full" :class="h.q >= 0.5 ? 'bg-series-1' : 'bg-axis'" :style="{ width: `${Math.max(2, h.q * 100)}%` }"></div>
                </div>
                <span class="num w-9 text-right text-xs">{{ Math.round(h.q * 100) }}%</span>
                <span class="w-16 text-xs" :class="h.q >= 0.5 ? 'text-ink' : 'text-faint'">{{ h.q >= 0.5 ? 'Ahead' : '' }}</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <button v-if="queue.holders.length > 10" class="mt-2 text-xs text-muted underline" @click="showAll = !showAll">
      {{ showAll ? 'Show top 10' : `Show all ${queue.holders.length}` }}
    </button>
    <p v-if="queue.excluded.length" class="mt-2 text-xs text-faint">
      Excluded: {{ queue.excluded.length }} pool / program accounts ({{ queue.excluded.reduce((s, e) => s + e.pctSupply, 0).toFixed(1) }}% of supply), they don't sell.
    </p>
  </div>
</template>
