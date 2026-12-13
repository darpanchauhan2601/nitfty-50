<script setup lang="ts">
definePageMeta({ title: 'Import Data' })
useHead({ title: 'Import Data · Ledger' })
</script>

<template>
  <UiModulePending module="CSV/Excel import" phase="UI phase 7" :endpoints="['import.preview', 'import.commit', 'import.list']" />
</template>
