import { aiKeyState } from '../utils/aiKey'

/** Whether the AI coach can run, through which provider/model, and why not. Never returns the key. */
export default defineEventHandler((event) => {
  const s = aiKeyState(event)
  return { enabled: !!s.creds, provider: s.creds?.provider ?? null, model: s.creds?.model ?? null, reason: s.reason }
})
