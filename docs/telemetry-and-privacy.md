# Telemetry and privacy

What leaves your devices when you use Doriterm, who receives it, and how to turn each part off. The public versions of
this page are the Privacy Policy (<https://terminal.dori.bot/privacy/>) and the Telemetry & Diagnostics Notice
(<https://terminal.dori.bot/telemetry/>), both served from `apps/landing`. `.github/scripts/check-privacy-docs.ts` fails CI
when a field the code sends is missing here, so every name below in backticks is the exact name on the wire.

Terminal content never leaves your devices in readable form: everything between a client and a host is end-to-end
encrypted (README, Security), and none of the five surfaces below carries a keystroke, a screen, a command, a file, a
path, an environment variable, a host name or a pairing code.

## The five surfaces

| Surface                    | Default                              | Who receives it                                        | Identity                                      |
| -------------------------- | ------------------------------------ | ------------------------------------------------------ | --------------------------------------------- |
| 1. Product analytics       | off until you choose, then your call | `t.omo.dev` (our collector), mirrored to PostHog       | SHA-256 of a random install id                |
| 2. Crash and error reports | off until you choose, then your call | Sentry                                                 | none                                          |
| 3. Relay active counts     | always, anonymous                    | the reference relay only (its own access-checked page) | none (salted sketches, monthly salt)          |
| 4. Push bridge             | only when you turn on notifications  | `push-doriface.omo.dev`, then Apple or Google          | the device's push token, used only to deliver |
| 5. Release download counts | each download                        | `get.doriterm.com` (Cloudflare Analytics Engine)       | none                                          |

Before you make a choice in the first-run dialog, the app sends nothing for 1 or 2 and creates no install id; both
switches in that dialog start off. A build can still remove 1 and 2 entirely (`DEFAULT_TELEMETRY_FEATURE_FLAG` in
`packages/telemetry/src/env.ts`, `VITE_DORITERM_TELEMETRY_ENABLED=0` for the web app).

## 1. Product analytics (OpenTelemetry over HTTP)

Sent only after you turn on **Usage analytics** in the first-run dialog or in Settings > Privacy (`doriface-host
telemetry enable` on a headless host). Clients `POST /v1/logs` (OTLP/HTTP JSON) to `https://t.omo.dev`, our collector,
which validates each record against the closed schema in `packages/telemetry-schema/telemetry-schema.json` and mirrors it
once to PostHog. No client carries a PostHog SDK, key or endpoint (`.github/scripts/check-posthog-sinks.mjs`). A record
with any name or value outside the schema is dropped, never sent.

Identity: a random 32-byte install id is created on first consent and stored only on the device (mode 0600). Only its
SHA-256, `omo.install.hash`, is sent. It is unrelated to the relay's host keys and to the relay counts below.

### Resource attributes (on every record)

| Name                     | Value                                                       |
| ------------------------ | ----------------------------------------------------------- |
| `host.arch`              | `amd64`, `arm64`, `x86`, `arm32` or `other`                 |
| `omo.ci`                 | whether the run is CI or a test                             |
| `omo.install.hash`       | SHA-256 of the install id (64 hex digits)                   |
| `omo.schema.version`     | schema version number                                       |
| `omo.surface`            | `desktop`, `web`, `mobile` or `host`                        |
| `os.type`                | `darwin`, `linux`, `windows`, `ios`, `android` or `other`   |
| `os.version`             | operating system version number, optional                   |
| `service.instance.id`    | random 16-byte id of the running process, new on each start |
| `service.name`           | always `doriterm`                                           |
| `service.version`        | app version                                                 |
| `telemetry.sdk.language` | `nodejs` or `webjs`                                         |
| `telemetry.sdk.name`     | always `opentelemetry`                                      |
| `telemetry.sdk.version`  | SDK version                                                 |

### Events

Every event also carries `log.record.uid` (a random UUID that lets the collector drop a retried copy) and `omo.traffic`
(`product`, `internal` or `test`).

| Event                              | Attributes                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `omo.doriterm_app_started`         | `omo.channel` (release channel), `omo.launch_kind` (`cold`, `warm`, `background`), `omo.paired_hosts_count`                          |
| `omo.doriterm_consent_decided`     | `omo.analytics_enabled`, `omo.crash_reports_enabled`, `omo.consent_source` (dialog, Settings, CLI banner or env opt-out)             |
| `omo.doriterm_daily_active`        | `omo.day_utc` (the UTC date), `omo.mesh_member_count`, `omo.paired_hosts_count`                                                      |
| `omo.doriterm_feature_used`        | `omo.feature`: one of a fixed list of feature names (open a terminal, split, browser pane, dictation and similar)                    |
| `omo.doriterm_host_started`        | `omo.launch_mode` (`bundled`, `standalone`, `service`, `cli`), `omo.mesh_enabled`, `omo.paired_devices_count`                        |
| `omo.doriterm_mesh_action`         | `omo.action` (create, join, approve, leave, revoke), `omo.member_count`, `omo.outcome`                                               |
| `omo.doriterm_pairing_attempted`   | `omo.pairing_method` (QR, link, code, deep link, mesh invite), `omo.outcome`, `omo.error_code` (a close code), `omo.duration_ms`     |
| `omo.doriterm_session_connected`   | `omo.transport` (`relay`, `direct`, `local`), `omo.is_reconnect`, `omo.latency_ms`, `omo.kex` (`x25519`, `hybrid`: the key exchange) |
| `omo.doriterm_session_closed`      | `omo.transport`, `omo.close_category` (normal, host offline, timeout and similar), `omo.duration_s`                                  |
| `omo.doriterm_session_reconnected` | `omo.transport`, `omo.attempt_count`, `omo.outcome`, `omo.recovery_ms`                                                               |
| `omo.doriterm_update_result`       | `omo.channel`, `omo.outcome` (available, downloaded, installed, failed, up to date)                                                  |

Counts are capped at 1000 and durations at their schema maximum. Every text value is chosen from a fixed list.

### Opting out and deleting

- Settings > Privacy > **Usage analytics** off, or **Turn off all**: sending stops and the local queue is deleted at
  once.
- **Delete my telemetry data** (`doriface-host telemetry forget`): calls `POST https://t.omo.dev/v1/forget` with the
  install hash, deletes the local queue and install id, and tells the bundled host to do the same. The collector
  schedules deletion of every record under that hash and answers with its deadline (`deadline_days`).
- Environment: `DORITERM_DISABLE_TELEMETRY=1`, `DO_NOT_TRACK=1` or `OTEL_SDK_DISABLED=true` turn analytics off and lock
  the switch. CI and test runs never send (`isCiOrTestEnv`).

## 2. Crash and error reports (Sentry)

Sent only after you turn on **Crash reports**, and only from production builds. Errors and crashes only: no performance
traces, no session replays, no breadcrumbs from the console or the page. Before a report leaves the device, a scrubber
removes terminal output, commands, environment and vault values, room ids, pairing codes, tokens, home-directory user
names, URL queries and fragments, and request headers; no IP address or user field is attached. A report holds the error
type, its scrubbed message and stack trace, the app version, the operating system and which surface it came from.

Turn it off in Settings > Privacy > **Crash reports**, or with `DORITERM_DISABLE_SENTRY=1`, `DORITERM_DISABLE_TELEMETRY=1`
or `DO_NOT_TRACK=1`.

## 3. Relay active counts

The reference relay (`relay-doriface.omo.dev`) cannot read your sessions. To know how many hosts and clients use it, it
adds each authenticated host id, each host id that gets a client session and the source address of each session without
a relay pass to daily HyperLogLog sketches as an HMAC under a monthly salt, and destroys the salt with the month. As its
only per-host rows it keeps each month's mesh pool pseudonyms (which proven hosts share a pool, not who connected when)
until day 7 of the following month. The daily totals and pool counts, numbers only, are read on the relay's own
access-protected statistics page; they are not sent to our product analytics or to PostHog. Test and internal traffic
(`?traffic=test|internal`) is counted apart. Details: `docs/transport.md`,
Relay passes. This surface needs no consent because it holds nothing that identifies a person or a device.

## 4. Push bridge

When you turn on notifications on a phone, your host encrypts each notice for that phone (RFC 8291, `aes128gcm`) and
sends the ciphertext to `push-doriface.omo.dev`, which forwards it to the phone's push service: `apns` or
`apns-sandbox` (Apple) or `fcm` (Google). The bridge sees the device's push token and an encrypted body it cannot read.
It rate-limits per token under a SHA-256 of the provider and token, and stores nothing.

## 5. Release download counts

`get.doriterm.com` counts each download of an installer or update with exactly these fields and nothing else
(`apps/get/src/datapoint.ts`): `kind`, `route`, `source`, `channel`, `version`, `asset`, `platform`, `country` (two
letters from Cloudflare's request metadata) and `qa` (a CI smoke download). No address, user agent, cookie, header or
install id is written.

## Processors and where data goes

| Recipient                                          | Role                                                           | Location                      |
| -------------------------------------------------- | -------------------------------------------------------------- | ----------------------------- |
| Cloudflare, Inc.                                   | hosting of the collector, relay, push bridge, downloads, sites | global network, United States |
| PostHog, Inc.                                      | product analytics storage and analysis                         | United States                 |
| Functional Software, Inc. (Sentry)                 | crash and error reports                                        | United States                 |
| Apple Inc. (APNs), Google LLC (Firebase Messaging) | delivery of the push notices you turn on                       | United States                 |

Retention, with where each value comes from:

| Data                     | Kept                                          | Source                                                                     |
| ------------------------ | --------------------------------------------- | -------------------------------------------------------------------------- |
| Product analytics events | up to 7 years, or until `/v1/forget`          | PostHog org plan entitlement `product_analytics_data_retention` (US cloud) |
| Crash reports            | 90 days                                       | Sentry org, Team plan, `retentionDays` 90 (US region)                      |
| Relay sketches           | until the month's salt is destroyed           | `docs/transport.md`, Relay passes                                          |
| Mesh pool pseudonyms     | until day 7 of the following month            | `docs/transport.md`, Relay passes                                          |
| Counted downloads        | 3 months                                      | Cloudflare Analytics Engine documented retention (fixed)                   |
| Daily download totals    | no end date (no country, no per-download row) | `downloads_daily` in `apps/get/migrations`, never pruned by `rollup.ts`    |

Privacy contact: hello@sisyphuslabs.ai, or a GitHub issue titled `privacy request`.

## Legal bases and rights

Analytics and crash reports rest on your consent (GDPR Art. 6(1)(a); PIPA Art. 15(1)(1)), which you can withdraw at any
time in Settings with the same effort it took to give. The relay counts, the push bridge and the download counts rest on
legitimate interest in running and protecting the service (GDPR Art. 6(1)(f)) or on delivering what you asked for
(Art. 6(1)(b)). The cross-border transfers above are disclosed under PIPA Art. 28-8. You can ask to access, correct or
delete data and to object; use **Delete my telemetry data** for analytics, or contact us as the Privacy Policy says.
