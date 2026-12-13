<script setup lang="ts">
definePageMeta({ title: 'Add Trade' })
useHead({ title: 'Add Trade · Ledger' })
</script>

<template>
  <UiModulePending module="Trade entry" phase="UI phase 2" :endpoints="['trade.save', 'execution.save']" />
</template>
