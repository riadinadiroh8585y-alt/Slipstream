<script setup lang="ts">
import { PLAN_MIN_SIZE_USD, type PlanDraft, type PlanMode, type TokenHeader, type TpLevel } from '@slipstream/shared'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, ApiRequestError } from '~/utils/client.ts'
import Attribution from '~/components/Attribution.vue'
import ExitScoreBadge from '~/components/ExitScoreBadge.vue'
import LiveWarning from '~/components/LiveWarning.vue'
import OrdersTable from '~/components/OrdersTable.vue'
import PageState from '~/components/PageState.vue'
import { loss, price, usd } from '~/utils/format.ts'
import { useApi } from '~/composables/useApi.ts'
import { useSession } from '~/composables/useSession.ts'
import { signAndSubmit, type ActionResult } from '~/utils/swap.ts'

definePageMeta({ title: 'Build a plan', walletOnly: true })

const route = useRoute()
const router = useRouter()
const session = useSession()
const mint = computed(() => String(route.params.mint))
const header = useApi(() => api<TokenHeader>(`/tokens/${mint.value}`, { timeoutMs: 45_000 }))
const cfg = computed(() => session.config.value)

const sizeUsd = ref(250)
const maxLossPct = ref(30)
const tp = ref<TpLevel[]>([
  { multiple: 2, sellPct: 50 },
  { multiple: 4, sellPct: 30 },
])
const mode = ref<PlanMode>('paper')
const liveConfirmed = ref(false)

const draft = ref<PlanDraft | null>(null)
const busy = ref<'' | 'draft' | 'activate'>('')
const error = ref('')
const liveAllowed = computed(() => cfg.value?.liveTradingEnabled === true)
const tpTotal = computed(() => tp.value.reduce((s, l) => s + l.sellPct, 0))
const minSize = computed(() => PLAN_MIN_SIZE_USD[mode.value])
const maxSize = computed(() => (mode.value === 'live' ? (cfg.value?.liveMaxSizeUsd ?? 0) : 50_000))
const sizeOk = computed(() => sizeUsd.value >= minSize.value && sizeUsd.value <= maxSize.value)
const sizeHint = computed(() => {
  if (sizeOk.value) return ''
  const range = `${usd(minSize.value)}–${usd(maxSize.value)}`
  return mode.value === 'live' ? `Live plans: ${range} on this server.` : `Paper plans: ${range}.`
})
const canDraft = computed(() => sizeOk.value && tpTotal.value <= 100 && (mode.value === 'paper' || liveConfirmed.value))

// Keep the size valid when the mode changes: the paper default ($250) is far above the live cap.
watch(mode, () => {
  sizeUsd.value = Math.min(Math.max(sizeUsd.value, minSize.value), maxSize.value)
  draft.value = null
})

function addLevel() {
  const lastMultiple = tp.value.at(-1)?.multiple ?? 1.5
  tp.value.push({ multiple: Math.round(lastMultiple * 2 * 10) / 10, sellPct: Math.max(1, Math.min(25, 100 - tpTotal.value)) })
}

const message = (err: unknown) => (err instanceof ApiRequestError ? err.message : err instanceof Error ? err.message : String(err))

async function makeDraft() {
  busy.value = 'draft'
  error.value = ''
  try {
    draft.value = await api<PlanDraft>('/plans', {
      method: 'POST',
      body: { mint: mint.value, sizeUsd: sizeUsd.value, maxLossPct: maxLossPct.value, tp: tp.value, mode: mode.value },
      timeoutMs: 60_000,
    })
  } catch (err) {
    error.value = message(err)
  } finally {
    busy.value = ''
  }
}

async function activate() {
  if (!draft.value) return
  busy.value = 'activate'
  error.value = ''
  const id = draft.value.plan.id
  try {
    const res = await api<ActionResult>(`/plans/${id}/activate`, { method: 'POST', timeoutMs: 60_000 })
    if (res.toSign) {
      const out = await signAndSubmit(id, res.toSign)
      if (out.status !== 'Success') throw new Error(out.error ?? 'The swap failed. Nothing was bought.')
    }
    await router.push(`/plans/${id}`)
  } catch (err) {
    error.value = message(err)
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <PageState :loading="header.loading.value" :error="header.error.value">
    <div v-if="header.data.value" class="mx-auto max-w-3xl">
      <NuxtLink :to="`/t/${mint}`" class="text-sm text-muted hover:text-ink">← {{ header.data.value.symbol }} exit analysis</NuxtLink>
      <h1 class="mt-2 text-2xl font-bold">Exit plan for {{ header.data.value.symbol }}</h1>
      <p class="mt-1 text-sm text-muted">
        Set the most you're willing to lose. Slipstream solves the stop so the <em>realistic</em> fill, after the sellers ahead of you, lands there.
      </p>

      <section class="card mt-5 space-y-5">
        <!-- Mode -->
        <div>
          <span class="text-sm text-muted">Mode</span>
          <div class="mt-1 flex gap-1 rounded-lg border border-rule p-1" role="radiogroup" aria-label="Trading mode">
            <button role="radio" :aria-checked="mode === 'paper'" class="flex-1 rounded-md px-3 py-1.5 text-sm" :class="mode === 'paper' ? 'bg-raised font-semibold' : 'text-muted'" @click="mode = 'paper'">
              Paper (simulated ${{ (cfg?.paperStartingCashUsd ?? 10000).toLocaleString('en-US') }} account)
            </button>
            <button role="radio" :aria-checked="mode === 'live'" :disabled="!liveAllowed" class="flex-1 rounded-md px-3 py-1.5 text-sm disabled:opacity-40" :class="mode === 'live' ? 'bg-raised font-semibold' : 'text-muted'" @click="mode = 'live'">
              Live (Jupiter, your wallet){{ liveAllowed ? '' : ' · off on this server' }}
            </button>
          </div>
        </div>
        <LiveWarning v-if="mode === 'live'" v-model="liveConfirmed" :max-size-usd="cfg?.liveMaxSizeUsd ?? 25" />

        <div class="grid gap-4 sm:grid-cols-2">
          <label class="block">
            <span class="text-sm text-muted">Position size (USD)</span>
            <input v-model.number="sizeUsd" type="number" :min="minSize" :max="maxSize" :step="mode === 'live' ? 0.5 : 10" class="input num mt-1" />
            <span v-if="sizeHint" class="mt-1 block text-xs text-critical-ink" role="alert">{{ sizeHint }}</span>
          </label>
          <label class="block">
            <span class="flex justify-between text-sm text-muted">Most I can lose <span class="num text-ink">−{{ maxLossPct }}%</span></span>
            <input v-model.number="maxLossPct" type="range" min="5" max="90" class="mt-3 w-full accent-[var(--color-accent)]" />
          </label>
        </div>

        <!-- TP ladder -->
        <div>
          <div class="flex items-baseline justify-between">
            <span class="text-sm text-muted">Take-profit ladder <span class="text-faint">(% of the position sold at each level)</span></span>
            <button class="text-xs underline" :disabled="tp.length >= 4" @click="addLevel">Add level</button>
          </div>
          <div v-for="(level, i) in tp" :key="i" class="mt-2 flex items-center gap-2 text-sm">
            <span class="w-10 shrink-0 text-faint sm:w-14">TP {{ i + 1 }}</span>
            <input v-model.number="level.multiple" type="number" min="1.05" step="0.1" class="input num w-20 min-w-0 sm:w-24" aria-label="Price multiple" />
            <span class="shrink-0 whitespace-nowrap text-muted">×<span class="hidden sm:inline"> entry,</span> sell</span>
            <input v-model.number="level.sellPct" type="number" min="1" max="100" class="input num w-16 min-w-0 sm:w-20" aria-label="Percent to sell" />
            <span class="text-muted">%</span>
            <button class="ml-auto text-muted hover:text-ink" aria-label="Remove level" @click="tp.splice(i, 1)">✕</button>
          </div>
          <p v-if="tpTotal > 100" class="mt-2 text-sm text-critical-ink">The levels sell {{ tpTotal }}% in total; keep it at 100% or less.</p>
        </div>

        <button class="btn btn-primary w-full" :disabled="!canDraft || busy !== ''" @click="makeDraft">
          {{ busy === 'draft' ? 'Solving the stop…' : draft ? 'Recalculate plan' : 'Calculate plan' }}
        </button>
      </section>

      <p v-if="error" class="mt-4 rounded-lg border border-critical p-3 text-sm" role="alert">{{ error }}</p>

      <section v-if="draft" class="card mt-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 class="text-lg font-semibold">Your plan</h2>
            <p class="mt-1 text-sm text-muted">{{ usd(draft.plan.sizeUsd) }} of {{ draft.plan.symbol }}, {{ draft.plan.mode }} mode</p>
          </div>
          <ExitScoreBadge :score="draft.plan.sim?.exitScore" />
        </div>
        <div class="mt-4 grid gap-3 sm:grid-cols-3">
          <div class="rounded-lg border border-rule p-3">
            <p class="text-xs text-muted">Stop trigger</p>
            <p class="num text-2xl font-semibold">−{{ draft.slTriggerPct.toFixed(1) }}%</p>
            <p class="num text-xs text-faint">at {{ price(draft.plan.slTriggerPriceUsd) }}</p>
          </div>
          <div class="rounded-lg border border-rule p-3">
            <p class="text-xs text-muted">Expected realistic fill</p>
            <p class="num text-2xl font-semibold">{{ loss(draft.plan.sim?.realistic.lossPct) }}</p>
            <p class="text-xs text-faint">your limit −{{ draft.plan.maxLossPct }}%</p>
          </div>
          <div class="rounded-lg border border-rule p-3">
            <p class="text-xs text-muted">Max safe size</p>
            <p class="num text-2xl font-semibold">{{ draft.plan.sim?.maxSafeSizeUsd ? usd(draft.plan.sim.maxSafeSizeUsd) : 'None' }}</p>
          </div>
        </div>
        <p class="mt-3 text-sm" :class="draft.slNote.startsWith('No stop') ? 'rounded-lg border border-warning p-3' : 'text-muted'">{{ draft.slNote }}</p>
        <div class="mt-4"><OrdersTable :orders="draft.plan.orders" /></div>
        <p class="mt-2 text-xs text-faint">Take-profits are split into tranches that each move the price at most 2%, so you don't crash the price you're selling into.</p>
        <button class="btn btn-primary mt-4 w-full" :disabled="busy !== '' || (draft.plan.mode === 'live' && !liveConfirmed)" @click="activate">
          {{
            busy === 'activate'
              ? draft.plan.mode === 'live'
                ? 'Approve the swap in your wallet…'
                : 'Buying on paper…'
              : draft.plan.mode === 'live'
                ? `Buy ${usd(draft.plan.sizeUsd)} with your wallet`
                : `Start paper trade (${usd(draft.plan.sizeUsd)})`
          }}
        </button>
        <Attribution compact />
      </section>
    </div>
  </PageState>
</template>
