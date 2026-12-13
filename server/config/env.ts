/**
 * FarEye environment map. Same structure and URLs as int-client-ui/static/js/env.js.
 *   full URL = gatewayUrl + endpoint   e.g. https://api-staging.fareyeconnect.com/setu/trading-journal/v1/trade-list
 * Requests carry `Authorization: Bearer <token>`, exactly like int-client-ui's store actions.
 *
 * Difference from int-client-ui: this file lives on the Nuxt server (Nitro), not in window.FarEyeEnv,
 * and the token sits in an httpOnly cookie instead of the URL or localStorage. The browser only
 * calls /api/setu/<endpoint-key> and never sees gateway URLs or tokens.
 *
 * Pick the environment with NUXT_FAREYE_ENV (default: development).
 */
export const FAREYE_ENV = {
  development: { gatewayUrl: 'https://api-staging.fareyeconnect.com/' },
  staging: { gatewayUrl: 'https://api-staging.fareyeconnect.com/' },
  uat: { gatewayUrl: 'https://api-uat.fareyeconnect.com/' },
  gcc: { gatewayUrl: 'https://api-gcc.fareyeconnect.com/' },
  us: { gatewayUrl: 'https://api-us.fareyeconnect.com/' },
  au: { gatewayUrl: 'https://api-au.fareyeconnect.com/' },
  ca: { gatewayUrl: 'https://api-ca.fareyeconnect.com/' },
  eu: { gatewayUrl: 'https://api-eu.fareyeconnect.com/' },
  usaz: { gatewayUrl: 'https://api-usaz.fareyeconnect.com/' },
  sg: { gatewayUrl: 'https://api-sg.fareyeconnect.com/' },
} as const
export type FareyeEnvName = keyof typeof FAREYE_ENV

export { ENDPOINTS, type EndpointKey } from '../../shared/endpoints'

