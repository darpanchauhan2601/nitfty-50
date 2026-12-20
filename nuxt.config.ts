// https://nuxt.com/docs/api/configuration/nuxt-config
import { THEMES, hexToRgbVar } from './utils/themes'
import { FONT_SETS, fontStacks } from './utils/fonts'

/** Applies the saved theme + font before the app boots, so a non-default theme doesn't flash Ledger Dark / Fira first. */
const themeBoot = `(function(){try{var T=${JSON.stringify(Object.fromEntries(THEMES.map(t => [t.id, { m: t.mode, f: t.font, v: Object.fromEntries(Object.entries(t.tokens).map(([k, v]) => [k, hexToRgbVar(v)])) }])))};`
  + `var F=${JSON.stringify(Object.fromEntries(FONT_SETS.map(f => [f.id, fontStacks(f)])))};`
  + `var id=localStorage.getItem('tj-theme');id=id==='dark'?'ledger-dark':id==='light'?'ledger-light':id;var t=T[id];var e=document.documentElement;var fo=F[localStorage.getItem('tj-font')]||(t&&F[t.f]);if(fo){e.style.setProperty('--font-sans',fo.sans);e.style.setProperty('--font-heading',fo.heading);e.style.setProperty('--font-mono',fo.mono)}if(!t)return;`
  + `e.classList.toggle('dark',t.m==='dark');e.dataset.theme=id;e.style.colorScheme=t.m;for(var k in t.v)e.style.setProperty('--'+k,t.v[k])}catch(_){}})()`
export default defineNuxtConfig({
  compatibilityDate: '2025-01-01',
  devtools: { enabled: true },
  // SPA like int-client-ui: all data is loaded and computed in the browser from the one API.
  ssr: false,
  modules: ['@pinia/nuxt', '@nuxtjs/tailwindcss', '@vueuse/nuxt'],
  tailwindcss: { cssPath: '~/assets/css/main.css' },
  typescript: { strict: true },
  app: {
    head: {
      title: 'Ledger — Trading Journal',
      htmlAttrs: { class: 'dark' },
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
      script: [{ innerHTML: themeBoot, tagPosition: 'head' }],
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
    // NUXT_SETU_ORG_ID  org id for public Setu services (setu/public/<orgId>/...). When set, no token is needed.
    setuOrgId: '',
    // NUXT_SETU_IPV4=true  resolve the gateway over IPv4 only (fixes slow IPv6 DNS → "fetch failed")
    setuIpv4: '',
    // NUXT_ANTHROPIC_API_KEY  key for the AI coach (server-only). Falls back to ANTHROPIC_API_KEY only if that is an Anthropic key. Empty = AI off.
    // NUXT_AI_PROVIDER  anthropic (default) | openrouter. NUXT_AI_API_KEY / NUXT_AI_MODEL optional overrides.
    aiProvider: '',
    aiApiKey: '',
    aiModel: '',
    anthropicApiKey: '',
    // NUXT_ANTHROPIC_BASE_URL  optional override (default https://api.anthropic.com). The shell's ANTHROPIC_BASE_URL is ignored.
    anthropicBaseUrl: '',
    aiImageHosts: '',     // NUXT_AI_IMAGE_HOSTS: hosts the AI route may download chart images from (default amazonaws.com)
    aiBaseUrl: '',        // NUXT_AI_BASE_URL: override the provider URL (tests / proxy only)
    public: {
      appName: 'Ledger',
    },
  },
})
