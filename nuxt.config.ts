// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-01-01',
  devtools: { enabled: true },
  ssr: true,
  modules: ['@pinia/nuxt', '@nuxtjs/tailwindcss', '@vueuse/nuxt'],
  tailwindcss: { cssPath: '~/assets/css/main.css' },
  typescript: { strict: true },
  app: {
    head: {
      title: 'Ledger — Trading Journal',
      htmlAttrs: { class: 'dark' },
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
    },
  },
  runtimeConfig: {
    // Server-only (never sent to the browser). Same environments as int-client-ui/static/js/env.js.
    //   NUXT_FAREYE_ENV   development | staging | uat | gcc | us | au | ca | eu | usaz | sg
    //   NUXT_GATEWAY_URL  optional override, e.g. http://localhost:8080/
    fareyeEnv: 'development',
    gatewayUrl: '',
    // NUXT_SETU_TOKEN  Bearer token for the FarEye gateway (server-only)
    setuToken: '',
    public: {
      appName: 'Ledger',
    },
  },
})
