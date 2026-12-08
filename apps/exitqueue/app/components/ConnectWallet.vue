<script setup lang="ts">
import { ref } from 'vue'
import { useSession } from '~/composables/useSession.ts'
import { shortAddress, useWallet } from '~/composables/useWallet.ts'

const session = useSession()
const wallet = useWallet()
const menu = ref(false)

async function signOut() {
  menu.value = false
  await wallet.logout()
}
</script>

<template>
  <div class="relative">
    <button v-if="!session.wallet.value" class="btn btn-primary" @click="wallet.requestWallet()">Connect wallet</button>
    <template v-else>
      <button class="btn num" :aria-expanded="menu" @click="menu = !menu">
        <span class="inline-block h-2 w-2 rounded-full bg-good" aria-hidden="true"></span>
        {{ shortAddress(session.wallet.value) }}
      </button>
      <div v-if="menu" class="absolute right-0 z-20 mt-2 w-44 rounded-lg border border-rule bg-raised p-1 shadow-xl">
        <NuxtLink to="/portfolio" class="block rounded px-3 py-2 text-sm text-ink hover:bg-card" @click="menu = false">Paper portfolio</NuxtLink>
        <button class="block w-full rounded px-3 py-2 text-left text-sm text-ink hover:bg-card" @click="signOut">Disconnect</button>
      </div>
    </template>
  </div>
</template>
