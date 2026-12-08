<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import AppFooter from './components/AppFooter.vue'
import AppHeader from './components/AppHeader.vue'
import WalletPicker from './components/WalletPicker.vue'
import { useSession } from './lib/useSession.ts'

const route = useRoute()
const bare = computed(() => route.meta.bare === true)
useSession()
</script>

<template>
  <RouterView v-if="bare" />
  <div v-else class="mx-auto flex min-h-screen max-w-6xl flex-col px-4">
    <AppHeader />
    <main class="flex-1 py-6"><RouterView :key="route.fullPath" /></main>
    <AppFooter />
  </div>
  <WalletPicker />
</template>
