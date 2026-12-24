/** GET /api/scanner/levelmap[?day=YYYY-MM-DD]: every support/resistance of the session with its status today. */
export default defineEventHandler(event => levelMapFor(String(getQuery(event).day ?? '') || undefined))
