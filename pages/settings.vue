<script setup lang="ts">
definePageMeta({ title: 'Settings' })
useHead({ title: 'Settings · Ledger' })

const route = useRoute()
const router = useRouter()
const tabs = [
  { v: 'accounts', l: 'Accounts & capital' },
  { v: 'preferences', l: 'Preferences' },
  { v: 'backup', l: 'Backup & restore' },
] as const
type Tab = typeof tabs[number]['v']
const tab = computed<Tab>({
  get: () => (route.query.tab === 'preferences' || route.query.tab === 'backup' ? route.query.tab : 'accounts'),
  set: v => router.replace({ query: { ...route.query, tab: v } }),
})
const selectedAccount = ref<string | null>(null)
</script>

<template>
  <div class="space-y-5">
    <div class="flex gap-1 border-b border-line" role="tablist" aria-label="Settings sections">
      <button
        v-for="t in tabs" :key="t.v"
        role="tab" :aria-selected="tab === t.v"
        class="-mb-px border-b-2 px-3.5 py-2.5 text-[13px] font-medium transition duration-150"
        :class="tab === t.v ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink'"
        @click="tab = t.v"
      >{{ t.l }}</button>
    </div>

    <div v-if="tab === 'accounts'" class="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <SettingsAccountsPanel v-model:selected="selectedAccount" />
      <SettingsTransactionsPanel :account-id="selectedAccount" />
    </div>
    <SettingsPreferencesPanel v-else-if="tab === 'preferences'" />
    <SettingsBackupPanel v-else />
  </div>
</template>
