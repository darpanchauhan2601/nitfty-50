<script setup lang="ts">
definePageMeta({ title: 'Strategies' })
useHead({ title: 'Strategies · Ledger' })
</script>

<template>
  <UiModulePending module="Strategies" phase="UI phase 5" :endpoints="['strategy.list', 'strategy.save', 'setup.list']" />
</template>
