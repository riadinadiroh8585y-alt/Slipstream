<script setup lang="ts">

definePageMeta({ title: 'Not found' })
</script>

<template>
  <div class="py-20 text-center">
    <p class="text-3xl font-bold">Not found</p>
    <p class="mt-2 text-muted">That page or token address doesn't exist. Paste a Solana mint address on the home page.</p>
    <NuxtLink to="/" class="btn btn-primary mt-6">Go home</NuxtLink>
  </div>
</template>
