<script setup lang="ts">
definePageMeta({ title: 'Dashboard', filters: true })
useHead({ title: 'Dashboard · Ledger' })
</script>

<template>
  <UiModulePending module="Dashboard" phase="UI phase 4" :endpoints="['analytics.summary', 'analytics.equity', 'analytics.daily', 'analytics.monthly']" />
</template>
