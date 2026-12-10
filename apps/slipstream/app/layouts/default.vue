<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AppFooter from '~/components/AppFooter.vue'
import AppHeader from '~/components/AppHeader.vue'
import { useSession } from '~/composables/useSession.ts'
import { useWallet } from '~/composables/useWallet.ts'

const route = useRoute()
const session = useSession()
const wallet = useWallet()

/**
 * Plans and the paper portfolio belong to a wallet (`definePageMeta({ walletOnly: true })`).
 * Until one is connected the page is not mounted at all, so it makes no requests; the navigation
 * itself never waits on the wallet dialog (a direct visit or reload renders right away).
 */
const sessionKnown = computed(() => session.state.loaded || session.state.offline)
const gated = computed(() => route.meta.walletOnly === true && !session.wallet.value)
const back = computed(() => (typeof route.params.mint === 'string' ? `/t/${route.params.mint}` : '/'))
</script>

<template>
  <div class="mx-auto flex min-h-screen max-w-6xl flex-col px-4">
    <AppHeader />
    <main class="flex-1 py-6">
      <template v-if="gated">
        <div v-if="!sessionKnown" class="py-12 text-center text-muted">
          <span class="inline-block h-4 w-4 animate-spin rounded-full border-2 border-muted border-t-transparent align-middle"></span>
          <span class="ml-2 align-middle">Loading…</span>
        </div>
        <div v-else class="card mx-auto max-w-lg py-10 text-center">
          <h1 class="text-xl font-bold">Connect a wallet to continue</h1>
          <p class="mt-2 text-sm text-muted">
            Plans and the paper portfolio belong to a wallet. Connecting asks your wallet to sign a short message that proves
            the address is yours; it never moves funds. Paper trading uses simulated money.
          </p>
          <div class="mt-6 flex justify-center gap-3">
            <button class="btn btn-primary" @click="wallet.requestWallet()">Connect wallet</button>
            <NuxtLink :to="back" class="btn">Back</NuxtLink>
          </div>
        </div>
      </template>
      <slot v-else />
    </main>
    <AppFooter />
  </div>
</template>
