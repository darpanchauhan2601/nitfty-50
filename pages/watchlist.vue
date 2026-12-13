<script setup lang="ts">
definePageMeta({ title: 'Watchlist' })
useHead({ title: 'Watchlist · Ledger' })
</script>

<template>
  <UiModulePending module="Watchlist" phase="UI phase 3" :endpoints="['watchlist.list', 'watchlist.item.save', 'watchlist.item.convert']" />
</template>
