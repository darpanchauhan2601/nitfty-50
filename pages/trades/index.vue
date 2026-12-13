<script setup lang="ts">
definePageMeta({ title: 'Trades' })
useHead({ title: 'Trades · Ledger' })
</script>

<template>
  <UiModulePending module="Trade list" phase="UI phase 2" :endpoints="['trade.list', 'trade.delete']" />
</template>
