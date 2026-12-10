<script setup lang="ts">
import type { Plan } from '@slipstream/shared'
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { api, ApiRequestError } from '~/utils/client.ts'
import Attribution from '~/components/Attribution.vue'
import EventTimeline, { type TimelineItem } from '~/components/EventTimeline.vue'
import OrdersTable from '~/components/OrdersTable.vue'
import PageState from '~/components/PageState.vue'
import StatTile from '~/components/StatTile.vue'
import { pct, price, usd } from '~/utils/format.ts'
import { signAndSubmit, type ActionResult } from '~/utils/swap.ts'
import { useApi } from '~/composables/useApi.ts'
import { useSse } from '~/composables/useSse.ts'

definePageMeta({ title: 'Plan', walletOnly: true })

const route = useRoute()
const id = String(route.params.id)
const plan = useApi(() => api<Plan>(`/plans/${id}`))
const p = computed(() => plan.data.value)
const livePrice = ref<number | null>(null)
const live = ref<TimelineItem[]>([])
const busy = ref('')
const error = ref('')
const newStop = ref<number | null>(null)

const mark = computed(() => livePrice.value ?? p.value?.lastPriceUsd ?? null)
const pnl = computed(() => (p.value?.entryPriceUsd && mark.value ? (mark.value / p.value.entryPriceUsd - 1) * 100 : p.value?.pnlPct ?? null))
const statusText = { draft: 'Draft', active: 'Active', closed: 'Closed', cancelled: 'Cancelled' }

const timeline = computed<TimelineItem[]>(() => {
  const fromDb: TimelineItem[] = (p.value?.events ?? []).map((e) => ({
    id: e.id,
    at: e.at,
    title: `${e.label ?? 'A top holder'} sold ${usd(e.soldUsd)}${e.unrealizedPnlPct !== null ? ` (was ${pct(e.unrealizedPnlPct, { signed: true })} in profit)` : ''}`,
    detail: e.action,
    wallet: e.wallet,
    tx: e.tx,
    alert: true,
  }))
  const fills: TimelineItem[] = (p.value?.orders ?? [])
    .filter((o) => o.status === 'filled' && o.filledAt)
    .map((o) => ({ id: o.id, at: o.filledAt!, title: `${o.kind === 'entry' ? 'Bought' : o.kind === 'tp' ? 'Took profit' : o.kind === 'sl' ? 'Stop filled' : 'Exited'} at ${price(o.filledPriceUsd)}`, detail: o.note ?? undefined, tx: o.tx }))
  // A live insider alert is also stored (same trade tx): once reloaded, show the stored one only.
  const storedTx = new Set(fromDb.map((e) => e.tx).filter(Boolean))
  return [...live.value.filter((e) => !e.tx || !storedTx.has(e.tx)), ...fromDb, ...fills].sort((a, b) => b.at.localeCompare(a.at))
})

let n = 0
useSse(`/api/v1/plans/${id}/events`, {
  'price.tick': (d) => (livePrice.value = d.priceUsd),
  'guard.alert': (d) => {
    live.value.unshift({
      id: `live-${n++}`,
      at: new Date().toISOString(),
      title: d.soldUsd ? `${d.label ?? 'A top holder'} sold ${usd(d.soldUsd)}` : d.kind === 'stop' ? `Stop price reached at ${price(d.priceUsd)}` : `Take-profit reached at ${price(d.priceUsd)}`,
      detail: d.action,
      wallet: d.wallet ?? null,
      tx: d.tx ?? null,
      alert: true,
    })
    if (live.value.length > 50) live.value.length = 50
    void plan.reload()
  },
  'order.filled': () => void plan.reload(),
  'plan.updated': () => void plan.reload(),
})

const message = (err: unknown) => (err instanceof ApiRequestError ? err.message : err instanceof Error ? err.message : String(err))

async function exitNow() {
  busy.value = 'exit'
  error.value = ''
  try {
    const res = await api<ActionResult>(`/plans/${id}/exit`, { method: 'POST', timeoutMs: 60_000 })
    if (res.toSign) {
      const out = await signAndSubmit(id, res.toSign)
      if (out.status !== 'Success') throw new Error(out.error ?? 'The exit swap failed. You still hold the tokens.')
    }
    await plan.reload()
  } catch (err) {
    error.value = message(err)
  } finally {
    busy.value = ''
  }
}

async function tighten() {
  if (!newStop.value) return
  busy.value = 'tighten'
  error.value = ''
  try {
    plan.data.value = await api<Plan>(`/plans/${id}/tighten`, { method: 'POST', body: { stopPriceUsd: newStop.value } })
    newStop.value = null
  } catch (err) {
    error.value = message(err)
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <PageState :loading="plan.loading.value && !p" :error="plan.error.value">
    <div v-if="p">
      <NuxtLink :to="`/t/${p.mint}`" class="text-sm text-muted hover:text-ink">← {{ p.symbol }} exit analysis</NuxtLink>
      <div class="mt-2 flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-2xl font-bold">
          {{ p.symbol }} plan
          <span class="chip ml-2 align-middle">{{ p.mode === 'paper' ? 'Paper' : 'Live' }}</span>
          <span class="chip ml-1 align-middle">{{ statusText[p.status] }}</span>
        </h1>
        <button v-if="p.status === 'active'" class="btn btn-danger" :disabled="busy !== ''" @click="exitNow">
          {{ busy === 'exit' ? (p.mode === 'live' ? 'Approve in your wallet…' : 'Selling…') : 'Exit now' }}
        </button>
      </div>
      <p v-if="error" class="mt-3 rounded-lg border border-critical p-3 text-sm" role="alert">{{ error }}</p>

      <section class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <StatTile label="Size" :value="usd(p.sizeUsd)" />
        <StatTile label="Entry" :value="price(p.entryPriceUsd)" />
        <StatTile label="Price now" :value="price(mark)" :note="livePrice ? 'live' : undefined" />
        <StatTile label="PnL" :value="pct(pnl, { signed: true })" />
        <StatTile label="Stop" :value="price(p.slTriggerPriceUsd)" />
      </section>

      <div class="mt-4 grid gap-4 lg:grid-cols-5">
        <section class="card min-w-0 lg:col-span-3">
          <h2 class="font-semibold">Orders</h2>
          <div class="mt-2"><OrdersTable :orders="p.orders" /></div>
          <p v-if="p.mode === 'live'" class="mt-3 text-xs text-faint">Live stops and take-profits are watched by Slipstream, not resting on-chain orders: when one triggers you get an alert here and sign the exit.</p>
          <form v-if="p.status === 'active'" class="mt-4 flex flex-wrap items-end gap-2" @submit.prevent="tighten">
            <label class="block">
              <span class="text-xs text-muted">Move the stop up to (USD price)</span>
              <input v-model.number="newStop" type="number" step="any" min="0" class="input num mt-1 w-48" :placeholder="p.slTriggerPriceUsd ? String(p.slTriggerPriceUsd.toPrecision(4)) : ''" />
            </label>
            <button class="btn" type="submit" :disabled="!newStop || busy !== ''">Tighten stop</button>
          </form>
        </section>
        <section class="card min-w-0 lg:col-span-2">
          <h2 class="font-semibold">Guard</h2>
          <p class="mt-1 text-xs text-faint">
            Watches this token's pools for sells by top holders in profit. On an alert, paper stops tighten to 10% below the price automatically.
          </p>
          <div class="mt-3"><EventTimeline :items="timeline" /></div>
        </section>
      </div>
      <Attribution compact />
    </div>
  </PageState>
</template>
