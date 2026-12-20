import { defineStore } from 'pinia'
import type { DateRange } from '~/types/domain'
import { istToday, istShift, istStartOf } from '~/utils/format'

export type RangePreset = 'today' | 'week' | 'month' | '30d' | '90d' | 'ytd' | 'all' | 'custom'

/** Global filters shared by Dashboard, Analytics, Calendar and Reports. Dates are YYYY-MM-DD in IST. */
export const useFiltersStore = defineStore('filters', {
  state: () => ({
    preset: '30d' as RangePreset,
    range: { from: istShift(istToday(), -29), to: istToday() } as DateRange,
    accountId: null as string | null, // null = all accounts
  }),
  getters: {
    /** Filter params understood by every analytics operation (services/local/analytics.ts). */
    query: (s): Record<string, string> => {
      const q: Record<string, string> = {}
      if (s.range.from) q.from = s.range.from
      if (s.range.to) q.to = s.range.to
      if (s.accountId) q.accountId = s.accountId
      return q
    },
  },
  actions: {
    setPreset(p: RangePreset) {
      this.preset = p
      const today = istToday()
      const map: Record<Exclude<RangePreset, 'custom'>, DateRange> = {
        today: { from: today, to: today },
        week: { from: istStartOf(today, 'week'), to: today },
        month: { from: istStartOf(today, 'month'), to: today },
        '30d': { from: istShift(today, -29), to: today },
        '90d': { from: istShift(today, -89), to: today },
        ytd: { from: istStartOf(today, 'year'), to: today },
        all: { from: null, to: null },
      }
      if (p !== 'custom') this.range = map[p]
    },
    setCustom(from: string | null, to: string | null) { this.preset = 'custom'; this.range = { from, to } },
  },
})
