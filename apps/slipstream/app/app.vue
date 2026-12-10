<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import WalletPicker from '~/components/WalletPicker.vue'
import { useSession } from '~/composables/useSession.ts'

const route = useRoute()
useSession()
useHead({
  title: computed(() => (typeof route.meta.title === 'string' ? route.meta.title : '')),
  titleTemplate: (title?: string) => (title ? `${title} · Slipstream` : 'Slipstream: know your exit before you enter'),
})
</script>

<template>
  <NuxtLayout>
    <NuxtPage :page-key="(r) => r.fullPath" />
  </NuxtLayout>
  <WalletPicker />
</template>
