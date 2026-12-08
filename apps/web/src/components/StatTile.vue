<script setup lang="ts">
defineProps<{ label: string; value: string; note?: string }>()
</script>

<template>
  <div class="rounded-lg border border-rule bg-card px-3 py-2">
    <p class="text-xs text-muted">{{ label }}</p>
    <p class="text-xl font-semibold">{{ value }}</p>
    <p v-if="note" class="text-xs text-faint">{{ note }}</p>
  </div>
</template>
