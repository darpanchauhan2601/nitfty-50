/**
 * Opt-in (NUXT_SETU_IPV4=true): resolve hostnames over IPv4 only.
 * Some networks answer IPv6 (AAAA) lookups very slowly (~15 s), longer than Node's 10 s connect timeout, so every
 * Setu call fails with "fetch failed" even though curl works. Forcing IPv4 lookups avoids that.
 */
import dns from 'node:dns'

export default defineNitroPlugin(() => {
  if (!['1', 'true', 'yes'].includes(String(process.env.NUXT_SETU_IPV4 ?? useRuntimeConfig().setuIpv4 ?? '').toLowerCase())) return
  const orig = dns.lookup as any
  ;(dns as any).lookup = function (host: string, opts: any, cb?: any) {
    if (typeof opts === 'function') { cb = opts; opts = {} } else if (typeof opts === 'number') opts = { family: opts }
    return orig.call(this, host, { ...opts, family: 4 }, cb)
  }
})
