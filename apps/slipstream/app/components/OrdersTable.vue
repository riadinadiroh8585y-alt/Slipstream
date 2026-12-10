<script setup lang="ts">
import type { Order } from '@slipstream/shared'
import { price, solscan } from '~/utils/format.ts'

/** The plan's orders: entry, take-profit tranches, stop, and any exit, with expected vs filled prices. */
defineProps<{ orders: Order[] }>()
const kindText = { entry: 'Entry', tp: 'Take profit', sl: 'Stop-loss', exit: 'Exit' }
const statusText = { planned: 'Planned', pending: 'Pending', filled: 'Filled', cancelled: 'Cancelled' }
</script>

<template>
  <div class="overflow-x-auto">
    <!-- Keeps its columns readable on phones: the box scrolls sideways instead of squeezing them. -->
    <table class="w-full min-w-[32rem] whitespace-nowrap text-sm">
      <thead class="text-left text-xs text-faint">
        <tr>
          <th class="py-1 font-normal">Order</th>
          <th class="py-1 text-right font-normal">Trigger</th>
          <th class="py-1 text-right font-normal">Sells</th>
          <th class="py-1 text-right font-normal">Expected fill</th>
          <th class="py-1 text-right font-normal">Filled</th>
          <th class="py-1 pl-3 font-normal">Status</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="o in orders" :key="o.id" class="border-t border-rule" :title="o.note ?? ''">
          <td class="py-1.5">{{ kindText[o.kind] }}</td>
          <td class="num py-1.5 text-right">{{ o.triggerPriceUsd ? price(o.triggerPriceUsd) : 'now' }}</td>
          <td class="num py-1.5 text-right">{{ o.kind === 'entry' ? '—' : `${o.sellPct.toFixed(0)}%` }}</td>
          <td class="num py-1.5 text-right">{{ price(o.expectedFillUsd) }}</td>
          <td class="num py-1.5 text-right">{{ price(o.filledPriceUsd) }}</td>
          <td class="py-1.5 pl-3">
            <span class="chip" :class="o.status === 'filled' ? 'border-muted text-ink' : ''">{{ statusText[o.status] }}</span>
            <a v-if="o.tx" :href="solscan('tx', o.tx)" target="_blank" rel="noopener" class="ml-1 text-xs underline">tx</a>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
