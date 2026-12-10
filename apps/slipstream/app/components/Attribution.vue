<script setup lang="ts">
import { ATTRIBUTION } from '@slipstream/core'

/** Source credit placed right below each data set (CoinGecko attribution guide). */
defineProps<{ compact?: boolean }>()
</script>

<template>
  <p class="text-xs text-faint" :class="compact ? 'mt-3' : ''">
    <a :href="ATTRIBUTION.url" target="_blank" rel="noopener" class="underline hover:text-muted">{{ ATTRIBUTION.text }}</a>
    ·
    <a :href="ATTRIBUTION.onchainUrl" target="_blank" rel="noopener" class="underline hover:text-muted">{{ ATTRIBUTION.onchainText }}</a>
  </p>
</template>
