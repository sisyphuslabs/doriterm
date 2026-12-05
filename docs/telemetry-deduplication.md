# Telemetry Deduplication: Relay Daily HLL vs. Client OTLP

DoriTerm collects product analytics through two intentionally separate, non-overlapping pipelines.
Every schema change and dashboard query must preserve the invariants below so infrastructure counts
and consented client events are never double-counted.

## The Two Surfaces

| Dimension                | Reference Relay Daily HLL                                                                 | Client OTLP Product Analytics                                                                                             |
| ------------------------ | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Source                   | Reference relay (`Counts` Durable Object)                                                 | DoriTerm clients (`desktop`, `web`, `mobile`, `host`)                                                                     |
| Transport                | Daily batch summary sent by the relay                                                     | OTLP/HTTP `POST /v1/logs` to `t.omo.dev`, mirrored once to PostHog by the collector                                       |
| Consent model            | Anonymous infrastructure aggregate (no install ID, no per-user rows)                      | Consent-gated per-install product analytics (zero sends before choice; opt-out and `/v1/forget` supported)                |
| PostHog event name       | `relay_daily_counts`                                                                      | `doriterm_*` (wire `omo.doriterm_*`, single-path relay without `collector_` prefix)                                       |
| PostHog `distinct_id`    | Fixed literal `"doriterm-relay"`                                                          | Per-install 64-char lowercase hex SHA-256 (`omo.install.hash`)                                                            |
| Idempotency key (`uuid`) | Deterministic per UTC day (`d0c5e7a1-2e1a-5c00-8000-<YYYYMMDD>0000`)                      | Per-record UUIDv4 (`log.record.uid` / `event_id`)                                                                         |
| Traffic separation       | Relay cohort query (`?traffic=test\|internal` / `cohort`) split into separate HLL buckets | Required event attribute `omo.traffic` (`product \| internal \| test`) plus Resource `omo.ci` (boolean) and `omo.surface` |

## Non-Duplication Invariants

1. **Disjoint event namespace.**
   - Every client OTLP event is named `omo.doriterm_*` on the wire and `doriterm_*` in PostHog.
   - Client schemas must never declare `relay_daily_counts` or any `relay_*` event.
   - Enforced in code by `assertDisjointFromRelay()` in `packages/telemetry-schema/src/index.ts`.

2. **Disjoint identity space.**
   - Client OTLP events require `omo.install.hash` matching `^[0-9a-f]{64}$`.
   - The relay aggregate uses the fixed non-hex identity `"doriterm-relay"`.
   - Consequently, `count(distinct distinct_id)` over `doriterm_*` events can never include `"doriterm-relay"`.

3. **Single PostHog egress and UUID idempotency.**
   - Clients never import a PostHog SDK, key, or capture endpoint (`.github/scripts/check-posthog-sinks.mjs` enforces an empty allowlist).
   - The collector mirrors `doriterm` schema v1+ single-path (`SINGLE_PATH_SCHEMA["doriterm"] = 1`), emitting bare `doriterm_*` names with `uuid = log.record.uid` so retries deduplicate cleanly and no `collector_*` duplicate is ever written.

4. **Strict traffic and CI isolation.**
   - Production product dashboards querying client OTLP events must filter:
     `product_name = 'doriterm' AND ci = false AND traffic = 'product'`.
   - Automated tests, CI runs, and internal operator machines must set `omo.ci = true` and/or `omo.traffic = 'test' | 'internal'`.

5. **Separate dashboard panels (never sum across surfaces).**
   - `relay_daily_counts` measures **total relay-connected device and mesh pool volume** (unconsented anonymous HLL sketches).
   - `doriterm_daily_active` and funnel events (`doriterm_pairing_attempted`, `doriterm_session_*`, `doriterm_mesh_action`) measure **consented per-install product behavior**.
   - Dashboards must display relay HLL totals and consented client OTLP counts in separate panels and never sum them together.
