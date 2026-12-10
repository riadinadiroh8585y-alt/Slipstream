<script setup lang="ts">
import { SCENARIOS, type Scenario, type SimResult } from '@slipstream/shared'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { api, ApiRequestError } from '~/utils/client.ts'
import { loss, pct, price, usd } from '~/utils/format.ts'
import LossCurve from './LossCurve.vue'

/**
 * The exit simulator: buy `size`, set a stop, let the holders ahead of you sell first, then
 * see where your stop really fills. Re-runs (debounced) whenever an input changes.
 */
const props = defineProps<{ mint: string; symbol: string }>()
const emit = defineEmits<{ result: [SimResult] }>()

// The size slider is logarithmic: $10 → $50,000.
const sliderPos = ref(Math.log10(500))
const sizeUsd = computed(() => {
  const raw = 10 ** sliderPos.value
  const step = raw >= 10_000 ? 1_000 : raw >= 1_000 ? 100 : raw >= 100 ? 10 : 5
  return Math.max(10, Math.round(raw / step) * step)
})
const stopPct = ref(20)
const maxLossPct = ref(30)
const scenario = ref<Scenario>('insiders')

const result = ref<SimResult | null>(null)
const error = ref<ApiRequestError | null>(null)
const running = ref(false)

const scenarioText: Record<Scenario, string> = { calm: 'Calm', insiders: 'Insiders exit', panic: 'Panic' }

let timer: ReturnType<typeof setTimeout> | undefined
let seq = 0
let inflight: AbortController | null = null
async function run() {
  const mine = ++seq
  // A newer slider value supersedes the request still running: cancel it.
  inflight?.abort()
  const controller = (inflight = new AbortController())
  running.value = true
  try {
    const r = await api<SimResult>('/simulate', {
      method: 'POST',
      signal: controller.signal,
      body: { mint: props.mint, sizeUsd: sizeUsd.value, stopPct: stopPct.value, scenario: scenario.value, maxLossPct: maxLossPct.value },
    })
    if (mine !== seq) return
    result.value = r
    error.value = null
    emit('result', r)
    // The Jupiter quote is still loading on the server: fetch the cached result once it is ready.
    if (r.jupiterPending && jupiterRetries < 3) {
      jupiterRetries++
      clearTimeout(timer)
      timer = setTimeout(run, 1_500)
    }
  } catch (err) {
    if (mine === seq) error.value = err instanceof ApiRequestError ? err : new ApiRequestError(String(err), 0)
  } finally {
    if (mine === seq) {
      running.value = false
      inflight = null
    }
  }
}
let jupiterRetries = 0
watch([sizeUsd, stopPct, maxLossPct, scenario], () => {
  jupiterRetries = 0
  clearTimeout(timer)
  timer = setTimeout(run, 350)
}, { immediate: true })
onBeforeUnmount(() => {
  clearTimeout(timer)
  inflight?.abort()
})

const gap = computed(() => (result.value ? result.value.realistic.lossPct - result.value.naive.lossPct : 0))
const jup = computed(() => result.value?.jupiterCheck ?? null)
</script>

<template>
  <section class="card">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 class="text-lg font-semibold">Exit simulator</h2>
      <span v-if="running" class="text-xs text-muted">Simulating…</span>
    </div>

    <!-- Inputs -->
    <div class="mt-4 grid gap-4 sm:grid-cols-2">
      <label class="block">
        <span class="flex justify-between text-sm text-muted">Position size <span class="num text-ink">{{ usd(sizeUsd) }}</span></span>
        <input v-model.number="sliderPos" type="range" :min="1" :max="Math.log10(50_000)" step="0.01" class="mt-2 w-full accent-[var(--color-accent)]" aria-label="Position size in USD" />
      </label>
      <label class="block">
        <span class="flex justify-between text-sm text-muted">Stop-loss <span class="num text-ink">−{{ stopPct }}%</span></span>
        <input v-model.number="stopPct" type="range" min="2" max="80" step="1" class="mt-2 w-full accent-[var(--color-accent)]" aria-label="Stop-loss percent below entry" />
      </label>
      <div>
        <span class="text-sm text-muted">Scenario</span>
        <div class="mt-1 flex gap-1 rounded-lg border border-rule p-1" role="radiogroup" aria-label="Scenario">
          <button
            v-for="s in SCENARIOS"
            :key="s"
            role="radio"
            :aria-checked="scenario === s"
            class="flex-1 rounded-md px-2 py-1 text-sm"
            :class="scenario === s ? 'bg-raised font-semibold text-ink' : 'text-muted hover:text-ink'"
            @click="scenario = s"
          >
            {{ scenarioText[s] }}
          </button>
        </div>
      </div>
      <label class="block">
        <span class="flex justify-between text-sm text-muted">Most I can lose <span class="num text-ink">−{{ maxLossPct }}%</span></span>
        <input v-model.number="maxLossPct" type="range" min="5" max="90" step="1" class="mt-2 w-full accent-[var(--color-accent)]" aria-label="Maximum acceptable loss percent" />
      </label>
    </div>

    <p v-if="error" class="mt-4 rounded-lg border border-critical p-3 text-sm" role="alert">{{ error.message }}</p>

    <template v-if="result">
      <!-- Headline: naive vs realistic -->
      <div class="mt-5 grid gap-3 sm:grid-cols-3">
        <div class="rounded-lg border border-rule p-3">
          <p class="flex items-center gap-1.5 text-xs text-muted"><span class="inline-block h-2 w-2 rounded-full bg-series-2"></span>Your stop says</p>
          <p class="num text-3xl font-semibold">{{ loss(result.naive.lossPct) }}</p>
          <p class="num text-xs text-faint">exit at {{ price(result.naive.exitPriceUsd) }}</p>
        </div>
        <div class="rounded-lg border border-series-1 p-3">
          <p class="flex items-center gap-1.5 text-xs text-muted"><span class="inline-block h-2 w-2 rounded-full bg-series-1"></span>Realistic exit</p>
          <p class="num text-3xl font-semibold">{{ loss(result.realistic.lossPct) }}</p>
          <p class="num text-xs text-faint">fills at {{ price(result.realistic.exitPriceUsd) }}</p>
        </div>
        <div class="rounded-lg border border-rule p-3">
          <p class="text-xs text-muted">Max safe size</p>
          <p class="num text-3xl font-semibold">{{ result.maxSafeSizeUsd ? usd(result.maxSafeSizeUsd) : 'None' }}</p>
          <p class="text-xs text-faint">keeps the realistic loss within −{{ result.maxLossPct }}%</p>
        </div>
      </div>
      <p class="mt-3 text-sm">
        <template v-if="result.realistic.sellersAhead > 0">
          <span class="num font-semibold">{{ result.realistic.sellersAhead }}</span> holders are likely to sell
          <span class="num font-semibold">{{ usd(result.realistic.usdAhead, { compact: true }) }}</span> before your stop fills. That costs you
          <span class="num font-semibold">{{ pct(gap, { digits: 1 }) }}</span> more than the stop suggests.
        </template>
        <template v-else>
          No holder is likely to sell ahead of you in this scenario; the extra loss is your own price impact
          (<span class="num font-semibold">{{ pct(gap, { digits: 1 }) }}</span>).
        </template>
        Entry impact: <span class="num">{{ pct(result.entry.impactPct, { digits: 2 }) }}</span>.
      </p>
      <p v-if="result.maxSafeSizeUsd === null" class="mt-2 rounded-lg border border-critical p-3 text-sm">
        <span class="font-semibold">No safe size.</span> Even $10 is expected to lose more than −{{ result.maxLossPct }}% at a −{{ result.stopPct }}% stop in this scenario.
      </p>

      <!-- Scenarios -->
      <div class="mt-4 flex flex-wrap gap-2 text-xs">
        <span v-for="s in result.byScenario" :key="s.scenario" class="chip" :class="s.scenario === scenario ? 'border-muted text-ink' : ''">
          {{ scenarioText[s.scenario] }} <span class="num">{{ loss(s.realisticLossPct) }}</span>
        </span>
      </div>

      <div class="mt-5"><LossCurve :curve="result.curve" :size-usd="result.sizeUsd" :max-loss-pct="result.maxLossPct" /></div>

      <!-- Jupiter cross-check -->
      <p v-if="!jup && result.jupiterPending" class="mt-4 rounded-lg border border-rule p-3 text-sm text-muted">
        <span class="inline-block h-3 w-3 animate-spin rounded-full border-2 border-muted border-t-transparent align-middle"></span>
        <span class="ml-2 align-middle">Checking the entry against a live Jupiter quote…</span>
      </p>
      <div v-if="jup" class="mt-4 rounded-lg border border-rule p-3 text-sm">
        <p class="font-semibold">Jupiter cross-check</p>
        <p class="mt-1 text-muted">
          For the same {{ usd(result.sizeUsd) }} buy, Jupiter quotes <span class="num text-ink">{{ jup.quotedTokens.toLocaleString('en-US', { maximumFractionDigits: 0 }) }}</span>
          {{ symbol }}; our pool model expects <span class="num text-ink">{{ jup.modelTokens.toLocaleString('en-US', { maximumFractionDigits: 0 }) }}</span>
          (<span class="num text-ink">{{ pct(jup.diffPct, { signed: true, digits: 2 }) }}</span>). Live quote from Jupiter Swap v2{{ jup.router ? ` (${jup.router})` : '' }}.
        </p>
      </div>

      <details class="mt-4 text-xs text-muted">
        <summary class="cursor-pointer">Assumptions behind these numbers</summary>
        <ul class="mt-2 list-disc space-y-1 pl-5">
          <li v-for="a in result.assumptions" :key="a">{{ a }}</li>
        </ul>
      </details>
    </template>
  </section>
</template>
