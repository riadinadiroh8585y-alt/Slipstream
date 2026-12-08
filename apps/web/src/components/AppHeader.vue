<script setup lang="ts">
import ConnectWallet from './ConnectWallet.vue'

const links = [
  { to: '/portfolio', label: 'Portfolio' },
  { to: '/accuracy', label: 'Accuracy' },
  { to: '/methodology', label: 'Methodology' },
]
</script>

<template>
  <header class="flex flex-wrap items-center justify-between gap-4 border-b border-rule py-4">
    <RouterLink to="/" class="flex items-center gap-2 text-lg font-bold tracking-tight">
      <img src="/favicon.svg" alt="" class="h-6 w-6" />
      ExitQueue
    </RouterLink>
    <nav class="flex flex-wrap items-center gap-5 text-sm text-muted">
      <RouterLink v-for="link in links" :key="link.to" :to="link.to" class="hover:text-ink" active-class="text-ink font-semibold">
        {{ link.label }}
      </RouterLink>
      <ConnectWallet />
    </nav>
  </header>
</template>
