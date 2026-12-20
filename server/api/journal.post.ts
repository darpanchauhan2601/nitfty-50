import { ACTIONS, RECORD_TYPES, type JournalRequest } from '../../shared/records'

/**
 * Browser → POST /api/journal → Setu get-data (list) or save-data (everything else). See shared/records.ts.
 * Only known actions and record types pass, and the body size is capped. The Bearer token is added on the server.
 */
const MAX_BYTES = 12 * 1024 * 1024 // a base64 screenshot upload is the largest payload

export default defineEventHandler(async (event) => {
  const len = Number(getRequestHeader(event, 'content-length') ?? 0)
  if (len > MAX_BYTES) throw createError({ statusCode: 413, statusMessage: 'Payload too large' })
  const body = await readBody<JournalRequest>(event)
  if (!body || !(ACTIONS as readonly string[]).includes(body.action)) {
    throw createError({ statusCode: 400, statusMessage: 'Unknown action' })
  }
  if (body.action === 'upload' ? body.type !== 'file' : !(RECORD_TYPES as readonly string[]).includes(body.type)) {
    throw createError({ statusCode: 400, statusMessage: 'Unknown record type' })
  }
  return callJournalApi(event, body)
})
