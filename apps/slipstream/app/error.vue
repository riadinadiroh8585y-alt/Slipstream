<script setup lang="ts">
import type { NuxtError } from '#app'
import AppFooter from '~/components/AppFooter.vue'
import AppHeader from '~/components/AppHeader.vue'

const props = defineProps<{ error: NuxtError }>()
useHead({ title: props.error.statusCode === 404 ? 'Not found · Slipstream' : 'Error · Slipstream' })
</script>

<template>
  <div class="mx-auto flex min-h-screen max-w-6xl flex-col px-4">
    <AppHeader />
    <main class="flex-1 py-20 text-center">
      <p class="text-3xl font-bold">{{ error.statusCode === 404 ? 'Not found' : 'Something went wrong' }}</p>
      <p class="mt-2 text-muted">
        {{ error.statusCode === 404 ? "That page or token address doesn't exist. Paste a Solana mint address on the home page." : error.message }}
      </p>
      <button class="btn btn-primary mt-6" @click="clearError({ redirect: '/' })">Go home</button>
    </main>
    <AppFooter />
  </div>
</template>
