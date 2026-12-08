<script setup lang="ts">
import type { Wallet } from '@wallet-standard/base'
import { computed, ref } from 'vue'
import { isApiError } from '~/utils/client.ts'
import { useWallet, WalletError, type LoginStep } from '~/composables/useWallet.ts'

/** The app-wide wallet dialog: pick a Wallet Standard wallet, then sign the login message. */
const wallet = useWallet()
const busy = ref<string | null>(null)
const step = ref<LoginStep | null>(null)
const error = ref('')

const open = computed(() => wallet.picker.open)
const stepText: Record<LoginStep, string> = {
  preparing: 'Preparing the sign-in message…',
  approve: 'Approve the sign-in message in your wallet. It costs nothing and sends no transaction.',
  completing: 'Signing you in…',
}

const messages: Record<string, string> = {
  unavailable: 'That wallet is no longer available. Reload the page and try again.',
  no_account: 'The wallet has no Solana account that can sign messages.',
  changed: 'The wallet account changed while signing. Try again.',
  bad_signature: 'The wallet returned an invalid signature.',
  identity_mismatch: 'The signed-in wallet does not match the one you picked.',
}

async function pick(w: Wallet) {
  busy.value = w.name
  error.value = ''
  try {
    const [account] = await wallet.connect(w)
    await wallet.login(w, account!, (s) => (step.value = s))
    wallet.closePicker(true)
  } catch (err) {
    error.value =
      err instanceof WalletError
        ? (messages[err.code] ?? 'The wallet could not sign in.')
        : isApiError(err)
          ? err.message
          : err instanceof Error && /reject|denied|cancel/i.test(err.message)
            ? 'You declined the request in your wallet.'
            : 'The wallet could not sign in.'
  } finally {
    busy.value = null
    step.value = null
  }
}
</script>

<template>
  <div v-if="open" class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" @click.self="wallet.closePicker(false)">
    <div class="w-full max-w-sm rounded-xl border border-rule bg-card p-5 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="wallet-title">
      <div class="flex items-start justify-between">
        <h2 id="wallet-title" class="text-lg font-semibold">Connect a Solana wallet</h2>
        <button class="text-muted hover:text-ink" aria-label="Close" @click="wallet.closePicker(false)">✕</button>
      </div>
      <p class="mt-1 text-sm text-muted">
        Your wallet signs a one-time message to prove it's yours. Paper trading never moves funds. Live swaps
        are signed in your wallet, never by us.
      </p>
      <ul class="mt-4 space-y-2">
        <li v-for="w in wallet.wallets.value" :key="w.name">
          <button class="btn w-full justify-start" :disabled="busy !== null" @click="pick(w)">
            <img :src="w.icon" alt="" class="h-6 w-6 rounded" />
            <span class="flex-1 text-left">{{ w.name }}</span>
            <span v-if="busy === w.name" class="text-xs text-muted">Waiting…</span>
          </button>
        </li>
      </ul>
      <p v-if="!wallet.wallets.value.length" class="mt-4 rounded-lg border border-rule p-3 text-sm text-muted">
        No Solana wallet found in this browser. Install
        <a href="https://phantom.com" target="_blank" rel="noopener" class="underline">Phantom</a>,
        <a href="https://solflare.com" target="_blank" rel="noopener" class="underline">Solflare</a> or
        <a href="https://backpack.app" target="_blank" rel="noopener" class="underline">Backpack</a>, then reload.
      </p>
      <p v-if="step" class="mt-4 text-sm text-accent">{{ stepText[step] }}</p>
      <p v-if="error" class="mt-4 text-sm text-critical-ink" role="alert">{{ error }}</p>
    </div>
  </div>
</template>
