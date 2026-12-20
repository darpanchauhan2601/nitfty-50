<script setup lang="ts">
/** Signed, colored ₹ amount with tabular figures. */
defineProps<{ value: string | number | null | undefined; compact?: boolean }>()
</script>

<template>
  <span class="num whitespace-nowrap font-medium" :class="pnlClass(value)">{{ money(value, { sign: true, compact }) }}</span>
</template>
