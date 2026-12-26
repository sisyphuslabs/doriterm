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
| 2. Crash and error reports | off until you choose, then your call | Sentry                                                 | a random id, only after a separate yes        |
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

| Event                               | Attributes                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `omo.doriterm_app_started`          | `omo.channel` (release channel), `omo.launch_kind` (`cold`, `warm`, `background`), `omo.paired_hosts_count`, `omo.start_state` (configured, fresh, storage cleared), `omo.display_mode` (browser tab, installed app, desktop or native shell)                                                                                                                                                 |
| `omo.doriterm_agent_access_changed` | `omo.enabled` (outside-agent access on or off), `omo.scope` (`read`, `act`), `omo.origin` (`cli`, `settings`)                                                                                                                                                                                                                                                                                 |
| `omo.doriterm_attention_answered`   | `omo.answer_kind` (approve, deny, choice, typed, dismissed: the kind only, never the text), `omo.wait_s` (seconds the agent waited), `omo.remote` (answered from another machine), `omo.entry` (card, terminal, notification, agents list), `omo.outcome`                                                                                                                                     |
| `omo.doriterm_connect_failed`       | `omo.failure` (host offline, device not paired, relay auth, timeout, network and similar), `omo.is_first_connect`, `omo.attempt`, `omo.final`, `omo.manual_retry`                                                                                                                                                                                                                             |
| `omo.doriterm_consent_decided`      | `omo.analytics_enabled`, `omo.crash_reports_enabled`, `omo.consent_source` (dialog, Settings, CLI banner or env opt-out)                                                                                                                                                                                                                                                                      |
| `omo.doriterm_daily_active`         | `omo.day_utc` (the UTC date), `omo.mesh_member_count`, `omo.paired_hosts_count`                                                                                                                                                                                                                                                                                                               |
| `omo.doriterm_feature_used`         | `omo.feature`: one of a fixed list of feature names (open a terminal, split, browser pane, dictation and similar), `omo.entry` (menu, shortcut, palette, key bar, context menu, agent)                                                                                                                                                                                                        |
| `omo.doriterm_host_started`         | `omo.launch_mode` (`bundled`, `standalone`, `service`, `cli`), `omo.mesh_enabled`, `omo.paired_devices_count`, `omo.service_persistent` (survives logout and reboot)                                                                                                                                                                                                                          |
| `omo.doriterm_host_start_result`    | `omo.outcome` (started, or the failure class), `omo.duration_ms`, `omo.attempt`                                                                                                                                                                                                                                                                                                               |
| `omo.doriterm_host_usage_day`       | one row per host per UTC day, counts only: `omo.day_utc`, `omo.uptime_minutes`, `omo.terminals_started_count`, `omo.agent_terminals_max`, `omo.devices_connected_count`, `omo.notices_sent_count`, `omo.notices_failed_count`, `omo.agent_tool_sessions_count`, `omo.agent_tool_calls_count`, `omo.mesh_runs_count`, `omo.uplink_reconnects_count`, `omo.sleep_gaps_count`                    |
| `omo.doriterm_mesh_action`          | `omo.action` (create, join, approve, leave, revoke), `omo.member_count`, `omo.outcome`                                                                                                                                                                                                                                                                                                        |
| `omo.doriterm_notification_step`    | `omo.step` (permission asked, granted, denied, subscribed, subscribe failed, unsubscribed, tapped), `omo.provider` (`webpush`, `apns`, `fcm`, `desktop`)                                                                                                                                                                                                                                      |
| `omo.doriterm_onboarding_step`      | `omo.step` (a fixed list of first-run steps, from the first screen to the first terminal), `omo.elapsed_s`, `omo.offline`                                                                                                                                                                                                                                                                     |
| `omo.doriterm_pairing_attempted`    | `omo.pairing_method` (QR, link, code, deep link, mesh invite), `omo.outcome`, `omo.error_code` (a close code), `omo.duration_ms`, `omo.is_first_pairing`                                                                                                                                                                                                                                      |
| `omo.doriterm_scan_result`          | `omo.outcome` (decoded, not an invite, stopped, timeout, unsupported, decode error, camera failed), `omo.duration_ms`                                                                                                                                                                                                                                                                         |
| `omo.doriterm_session_connected`    | `omo.transport` (`relay`, `direct`, `local`), `omo.is_reconnect`, `omo.latency_ms`, `omo.kex` (`x25519`, `hybrid`: the key exchange), `omo.is_first_session`, `omo.resumed`                                                                                                                                                                                                                   |
| `omo.doriterm_session_closed`       | `omo.transport`, `omo.close_category` (normal, host offline, timeout and similar), `omo.duration_s`                                                                                                                                                                                                                                                                                           |
| `omo.doriterm_session_reconnected`  | `omo.transport`, `omo.attempt_count`, `omo.outcome`, `omo.recovery_ms`, `omo.relay_fallbacks`                                                                                                                                                                                                                                                                                                 |
| `omo.doriterm_update_result`        | `omo.channel`, `omo.outcome` (available, downloaded, installed, failed, up to date, held, below the minimum version), `omo.failure_stage`                                                                                                                                                                                                                                                     |
| `omo.doriterm_usage_day`            | one row per install per UTC day, counts only: `omo.day_utc`, `omo.active_minutes`, `omo.sessions_count`, `omo.machines_reached_count`, `omo.terminals_opened_count`, `omo.agent_terminals_max`, `omo.answers_count`, `omo.remote_answers_count`, `omo.notices_tapped_count`, `omo.splits_count`, `omo.browser_loads_count` (never the address), `omo.key_bar_presses_count` (never which key) |

Counts are capped at 1000, except three daily totals capped at 100,000: `omo.agent_tool_calls_count`,
`omo.mesh_runs_count` and `omo.key_bar_presses_count`. Durations are capped at their schema maximum. Every text value is
chosen from a fixed list.

What these numbers can and cannot say:

- Nothing is recorded before you turn on usage analytics, and nothing from before that moment is replayed afterwards.
  First-run steps you passed before turning it on are never sent, so first-run rates describe only installs that turned
  analytics on, counted from that moment, never all installs.
- `omo.doriterm_usage_day` and `omo.doriterm_host_usage_day` count only from the moment analytics is on, and their
  counters are deleted when it is turned off. A day's summary is sent when the UTC day ends while the app or host is
  running, or at the next start for a day that ended while it was closed; each day is sent at most once.
- `omo.start_state` is `storage_cleared` only when a second, independent local marker shows that the pairing store was
  wiped; when the app cannot tell a fresh install from cleared storage, the attribute is left out. No identifier is
  added to tell them apart.

### Opting out and deleting

- Settings > Privacy > **Usage analytics** off, or **Turn off all**: sending stops and the local queue is deleted at
  once.
- **Delete my telemetry data** (`doriface-host telemetry forget`): calls `POST https://t.omo.dev/v1/forget` with the
  install hash, deletes the local queue, install id and crash report id, and tells the bundled host to do the same. The collector
  schedules deletion of every record under that hash and answers with its deadline (`deadline_days`).
- Environment: `DORITERM_DISABLE_TELEMETRY=1`, `DO_NOT_TRACK=1` or `OTEL_SDK_DISABLED=true` turn analytics off and lock
  the switch. CI and test runs never send (`isCiOrTestEnv`).

## 2. Crash and error reports (Sentry)

Sent only after you turn on **Crash reports**, and only from production builds. Errors and crashes only: no performance
traces, no session replays, no breadcrumbs from the console or the page. Before a report leaves the device, a scrubber
removes terminal output, commands, environment and vault values, room ids, pairing codes, tokens, home-directory user
names, URL queries and fragments, and request headers; no IP address, name or e-mail is attached. A report holds the error
type, its scrubbed message and stack trace, the app version, the operating system and which surface it came from.

A report also carries one random 32-byte id as `user.id`, only after a separate yes: an existing install with crash
reports on is asked once, turning **Crash reports** on is a yes, and a headless host records it with `doriface-host
telemetry enable --crash-id` (its `doriface-host telemetry status` shows whether the id is allowed). Until you say yes,
reports go out without an id. The id is made with the first report, comes from nothing about you or your device, and is
not the install id of usage analytics, so the two cannot be joined. It is per app part (the window, the main process,
the host), not per person or per device. Turning **Crash reports** off or **Delete my telemetry data** deletes it; a
desktop reinstall keeps the app data folder, so it does not reset the id, and those two are the ways to reset it.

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
