<script setup lang="ts">
definePageMeta({ title: 'Reports', filters: true })
useHead({ title: 'Reports · Ledger' })
</script>

<template>
  <UiModulePending module="Reports & exports" phase="UI phase 6" :endpoints="['report.get']" />
</template>
