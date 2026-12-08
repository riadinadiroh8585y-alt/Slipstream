<script setup lang="ts">
import type { ApiRequestError } from '~/utils/client.ts'

/** One place for loading / empty / error states, so every view behaves the same. */
defineProps<{ loading: boolean; error: ApiRequestError | null; empty?: boolean; emptyText?: string; loadingText?: string }>()
</script>

<template>
  <div v-if="loading" class="py-12 text-center text-muted">
    <span class="inline-block h-4 w-4 animate-spin rounded-full border-2 border-muted border-t-transparent align-middle"></span>
    <span class="ml-2 align-middle">{{ loadingText ?? 'Loading…' }}</span>
  </div>
  <div v-else-if="error" class="card py-10 text-center">
    <p class="text-lg font-semibold">{{ error.status === 404 ? 'Nothing here.' : "That didn't work." }}</p>
    <p class="mt-2 text-muted">{{ error.message }}</p>
  </div>
  <p v-else-if="empty" class="py-12 text-center text-muted">{{ emptyText ?? 'No data yet.' }}</p>
  <slot v-else />
</template>
