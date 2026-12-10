<script setup lang="ts">
import type { TrendingToken } from '@slipstream/shared'
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { api, ApiRequestError } from '~/utils/client.ts'
import Attribution from '~/components/Attribution.vue'
import ExitScoreBadge from '~/components/ExitScoreBadge.vue'
import PageState from '~/components/PageState.vue'
import { useApi } from '~/composables/useApi.ts'
import { pct, price, usd, signClass } from '~/utils/format.ts'
import { parseMintInput } from '~/utils/parseMintInput.ts'

definePageMeta({ title: '' })

const router = useRouter()
const query = ref('')
const searchError = ref('')
const searching = ref(false)
const trending = useApi(() => api<{ items: TrendingToken[] }>('/trending'))

/** Links from GeckoTerminal and DexScreener carry the pool address: the server maps it to the token. */
async function go() {
  const address = parseMintInput(query.value)
  if (!address) {
    searchError.value = 'Paste a Solana token mint address, or a GeckoTerminal, DexScreener or pump.fun link.'
    return
  }
  searchError.value = ''
  searching.value = true
  try {
    const { mint } = await api<{ mint: string }>(`/resolve/${address}`, { timeoutMs: 20_000 })
    await router.push(`/t/${mint}`)
  } catch (err) {
    searchError.value = err instanceof ApiRequestError ? err.message : 'Could not look up that address. Try again.'
  } finally {
    searching.value = false
  }
}

const steps = [
  { n: '1', title: 'See the queue', text: 'Top holders ranked by how likely they are to sell before you: profit, role, and what they sold in the last hour.' },
  { n: '2', title: 'Simulate your exit', text: 'Your stop fills after them, through real pool depth. See the realistic loss and the largest safe size.' },
  { n: '3', title: 'Trade with a plan', text: 'A stop solved for your real loss limit, take-profit tranches sized to the pools, and a guard that tightens when insiders sell.' },
]
</script>

<template>
  <div>
    <section class="py-8 text-center">
      <h1 class="text-4xl font-bold tracking-tight sm:text-5xl">Know your exit before you enter.</h1>
      <p class="mx-auto mt-3 max-w-2xl text-muted">
        On thin Solana pools a −20% stop rarely fills at −20%. Slipstream simulates who sells before you, how deep the
        pools really are, and what you'd actually get out.
      </p>
      <form class="mx-auto mt-6 flex max-w-2xl gap-2" @submit.prevent="go">
        <input v-model="query" class="input num" placeholder="Token mint address or GeckoTerminal / DexScreener / pump.fun link" aria-label="Token address or link" />
        <button class="btn btn-primary shrink-0" type="submit" :disabled="searching">{{ searching ? 'Looking up…' : 'Analyse' }}</button>
      </form>
      <p v-if="searchError" class="mt-2 text-sm text-critical-ink" role="alert">{{ searchError }}</p>
    </section>

    <section class="grid gap-3 sm:grid-cols-3">
      <div v-for="s in steps" :key="s.n" class="card">
        <p class="num text-xs text-faint">STEP {{ s.n }}</p>
        <p class="mt-1 font-semibold">{{ s.title }}</p>
        <p class="mt-1 text-sm text-muted">{{ s.text }}</p>
      </div>
    </section>

    <section class="mt-8">
      <div class="flex items-baseline justify-between">
        <h2 class="text-lg font-semibold">Trending on Solana</h2>
        <p class="text-xs text-faint">Pick one to see its exit queue</p>
      </div>
      <PageState :loading="trending.loading.value" :error="trending.error.value" :empty="!trending.data.value?.items.length" empty-text="No trending pools right now.">
        <div class="card mt-3 overflow-x-auto p-0">
          <table class="w-full text-sm">
            <thead class="text-left text-xs text-faint">
              <tr>
                <th class="px-4 py-2 font-normal">Token</th>
                <th class="px-4 py-2 text-right font-normal">Price</th>
                <th class="px-4 py-2 text-right font-normal">24h</th>
                <th class="px-4 py-2 text-right font-normal">Liquidity</th>
                <th class="px-4 py-2 text-right font-normal" title="Average-price impact of a $1,000 buy in the trending pool, fees included">$1K buy impact</th>
                <th class="px-4 py-2 font-normal">Exit Score</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="t in trending.data.value!.items" :key="t.pool" class="cursor-pointer border-t border-rule hover:bg-raised" @click="router.push(`/t/${t.mint}`)">
                <td class="px-4 py-2.5">
                  <NuxtLink :to="`/t/${t.mint}`" class="font-semibold hover:underline" @click.stop>{{ t.symbol }}</NuxtLink>
                  <span class="ml-2 text-xs text-faint">{{ t.name }} · {{ t.dex }}</span>
                </td>
                <td class="num px-4 py-2.5 text-right">{{ price(t.priceUsd) }}</td>
                <td class="num px-4 py-2.5 text-right" :class="signClass(t.priceChange24hPct)">{{ pct(t.priceChange24hPct, { signed: true }) }}</td>
                <td class="num px-4 py-2.5 text-right">{{ usd(t.liquidityUsd, { compact: true }) }}</td>
                <td class="num px-4 py-2.5 text-right">{{ pct(t.buyImpact1kPct, { digits: 2 }) }}</td>
                <td class="px-4 py-2.5">
                  <ExitScoreBadge v-if="t.exitScore !== null" :score="t.exitScore" />
                  <span v-else class="text-xs text-faint">Open to score</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <Attribution compact />
      </PageState>
    </section>
  </div>
</template>
