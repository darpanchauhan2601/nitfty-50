# Progress

| Phase | Status |
|---|---|
| 1. Repository inspection & architecture docs | ✅ Done (2026-12-13), awaiting approval |
| 2. Database schema & migrations | ⏳ Pending |
| 3. Setu services & backend APIs | ⏳ |
| 4. Auth & account management | ⏳ (blocked on auth decision below) |
| 5. Trade management & executions | ⏳ |
| 6. Journal & psychology | ⏳ |
| 7. Dashboard & analytics | ⏳ |
| 8. Risk & strategies | ⏳ |
| 9. Calendar, reports, exports | ⏳ |
| 10. Import & attachments | ⏳ |
| 11. Testing, performance, security audit | ⏳ |

## Phase 1 — done
- Inspected `int-setu-2` (Setu runtime) and `int-ui-2` / `int-client-ui2` (Nuxt 2 UIs). Findings are in `ARCHITECTURE.md` §2–3.
- Scaffolded the Nuxt 3 project: Nuxt 3, Vue 3, TS strict, Tailwind, Pinia, ECharts, Vitest. `nuxt build` passes.

## Known limitations / corrections to the original brief
1. `_response` is not a script global. It exists only inside RestCall response handlers.
2. `fd.execute(query, [])` is not a query API. Its first argument is a saved connection id, and it appears broken. Use `fd.executeQuery(sql, [params])` instead.
3. Placeholders are `$1, $2` (not `?`).
4. No multi-call transactions. Atomic writes use one CTE statement or a PL/pgSQL function.
5. Setu has no end-user auth and no password-hashing helper. Identity comes from FarEye gateway headers.
6. There are no existing `fd`/`fu` example scripts or tests in the repos. Every helper used will be smoke-tested in a real Setu environment before being relied on.
7. Each `fd` call opens a new connection through pgbouncer and sets `search_path` per call. Keep the number of queries per request low (use aggregate SQL for analytics).

## Open decisions (need the user)
- **Auth model** (Phase 4): FarEye gateway login vs. app-managed users. See the Phase 1 summary.
- **Setu access for testing**: which environment, org, and credentials to deploy services and run migrations against.
