<script setup lang="ts">
definePageMeta({ title: 'Settings' })
useHead({ title: 'Settings · Ledger' })
</script>

<template>
  <UiModulePending module="Settings & accounts" phase="UI phase 1" :endpoints="['settings.get', 'account.list', 'account.txn.list']" />
</template>
