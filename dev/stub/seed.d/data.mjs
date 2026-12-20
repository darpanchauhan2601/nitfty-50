/** DEV-ONLY seed: app settings singleton (accounts and capital transactions come from the core seed). */
export default async function seedData({ post }) {
  const now = new Date().toISOString()
  await post({
    action: 'save', type: 'settings',
    data: {
      id: 'settings', defaultAccountId: 'acc-zerodha', defaultRiskPct: '1', currency: 'INR', timezone: 'Asia/Kolkata', theme: 'dark', niftyLotSize: '75',
      chargeTemplate: [
        { kind: 'BROKERAGE', mode: 'FLAT', value: '40' },
        { kind: 'STT', mode: 'PCT_TURNOVER', value: '0.05' },
        { kind: 'EXCHANGE', mode: 'PCT_TURNOVER', value: '0.03503' },
        { kind: 'GST', mode: 'FLAT', value: '9.5' },
      ],
      createdAt: now, updatedAt: now,
    },
  })
}
