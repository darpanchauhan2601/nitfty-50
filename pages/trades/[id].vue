<script setup lang="ts">
definePageMeta({ title: 'Trade' })
useHead({ title: 'Trade · Ledger' })
</script>

<template>
  <UiModulePending module="Trade detail" phase="UI phase 2" :endpoints="['trade.get', 'execution.save', 'trade.ltp']" />
</template>
