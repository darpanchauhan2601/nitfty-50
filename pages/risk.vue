<script setup lang="ts">
definePageMeta({ title: 'Risk Management' })
useHead({ title: 'Risk Management · Ledger' })
</script>

<template>
  <UiModulePending module="Risk management" phase="UI phase 5" :endpoints="['risk.get', 'risk.save', 'risk.status']" />
</template>
