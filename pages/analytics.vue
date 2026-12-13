<script setup lang="ts">
definePageMeta({ title: 'Analytics', filters: true })
useHead({ title: 'Analytics · Ledger' })
</script>

<template>
  <UiModulePending module="Advanced analytics" phase="UI phase 4" :endpoints="['analytics.summary', 'analytics.breakdown', 'analytics.psychology']" />
</template>
