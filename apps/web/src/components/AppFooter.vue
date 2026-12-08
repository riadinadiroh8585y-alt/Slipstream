<script setup lang="ts">
import Attribution from './Attribution.vue'
</script>

<template>
  <footer class="flex flex-wrap items-center justify-between gap-2 border-t border-rule py-6">
    <Attribution />
    <p class="text-xs text-faint">
      Simulations, not predictions. Not financial advice. Paper trading by default.
      <RouterLink to="/methodology" class="underline hover:text-muted">How the numbers are made</RouterLink>
    </p>
  </footer>
</template>
