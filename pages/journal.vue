<script setup lang="ts">
definePageMeta({ title: 'Trading Journal' })
useHead({ title: 'Trading Journal · Ledger' })
</script>

<template>
  <UiModulePending module="Trading journal" phase="UI phase 3" :endpoints="['journal.list', 'journal.save', 'dailynote.save']" />
</template>
