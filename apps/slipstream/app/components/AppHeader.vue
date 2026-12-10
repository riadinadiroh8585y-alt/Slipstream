<script setup lang="ts">
import ConnectWallet from './ConnectWallet.vue'

const links = [
  { to: '/portfolio', label: 'Portfolio' },
  { to: '/accuracy', label: 'Accuracy' },
  { to: '/methodology', label: 'Methodology' },
]
</script>

<template>
  <!-- Phones: logo and wallet on the first row, the links on a second row. -->
  <header class="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b border-rule py-4">
    <NuxtLink to="/" class="order-1 flex items-center gap-2 text-lg font-bold tracking-tight">
      <img src="/favicon.svg" alt="" class="h-6 w-6" />
      Slipstream
    </NuxtLink>
    <nav class="order-3 flex w-full items-center gap-5 text-sm text-muted sm:order-2 sm:ml-auto sm:w-auto">
      <NuxtLink v-for="link in links" :key="link.to" :to="link.to" class="hover:text-ink" active-class="text-ink font-semibold">
        {{ link.label }}
      </NuxtLink>
    </nav>
    <div class="order-2 sm:order-3"><ConnectWallet /></div>
  </header>
</template>
