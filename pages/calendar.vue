<script setup lang="ts">
definePageMeta({ title: 'Calendar', filters: true })
useHead({ title: 'Calendar · Ledger' })
</script>

<template>
  <UiModulePending module="Calendar" phase="UI phase 6" :endpoints="['analytics.calendar', 'trade.list']" />
</template>
