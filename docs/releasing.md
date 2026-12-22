# Releasing and the download host

Doriterm publishes every release on GitHub Releases and serves it from `get.doriterm.com` (#1969). GitHub Releases
stays the source of truth: the mirror copies a published release into a private R2 bucket, and the Worker in
`apps/get` answers from that bucket, falling back to GitHub for any file that is not there.

## What a tag does

Tag a dev commit only once CI and From zero have both passed on that very commit, the version bump's merge itself.
`release.yml` refuses any other tag before it builds (`.github/scripts/release-gate.ts`, which also runs by hand with a
commit sha). If a tag came too early, re-run its failed `Version` job when both are green.

`release.yml` builds a `vX.Y.Z` tag into a draft, smoke-tests each platform's files on Linux, macOS and Windows as soon
as they are built (the draft's `SHA256SUMS.txt` must then list the very bytes the smokes tested, #3846), signs the draft's
`SHA256SUMS.txt` (the `Sign the draft's checksums` job, in the `release-mirror-staging` environment, which attaches
`SHA256SUMS.txt.sig` and `SHA256SUMS.txt.mldsa65.sig` to the draft), publishes it, and then runs the
`Mirror to get.doriterm.com` job. Publish waits for the sign job and refuses a draft without both signatures, so no
release is ever public unsigned (#2297); install.sh refuses a release from v0.1.18 on that has no Ed25519 signature, and
one from its `MLDSA65_SINCE` on that has no ML-DSA-65 signature. That is the first release signed with both keys, set in
that release's own commit; no release is made while it is empty (`.github/scripts/first-dual-signed.ts`). If the sign job fails, re-run it; the draft stays a draft.

The mirror job:

1. Download every file of the release and check each against `SHA256SUMS.txt` and GitHub's own digest.
2. Sign `SHA256SUMS.txt` with the release keys (Ed25519 and ML-DSA-65), refusing keys the shipped builds do not trust
   (`RELEASE_PUBLIC_KEYS` in `packages/crypto/src/release-keys.ts`). Both signatures are deterministic, so these are the
   ones the sign job attached; a production run attaches one only to a release published before that job made it.
3. Upload each file to `releases/v<version>/` with its SHA-256 as the signed payload hash. An object is created once; a
   re-run accepts the identical object and refuses a different one.
4. Read every object back and hash it again.
5. Write `releases/v<version>/.complete`, the hash and size of every file.
6. Move `channels/<channel>.json` with `If-Match`, only over the pointer read before and never to a version older than
   the one it offers (a backport needs `release-channel.yml`).
7. Write the channel's host manifest and its two signatures, then wait until `/dl/host-linux-x64` names the new version.

A tag with a prerelease suffix (`v0.2.0-rc.1`) goes to the `beta` channel, any other to `stable`; beta also offers
stable when stable is newer. The repository variable `RELEASE_ROLLOUT_PERCENT` sets the first rollout (default 100) and
`RELEASE_MINIMUM_VERSION` the lowest version that can update itself to this one.

A failure anywhere leaves the previous pointer in place: get.doriterm.com keeps offering the previous version,
`/v/<new version>/` redirects to GitHub, and the GitHub release stays published. Re-run the job once the cause is fixed.

A manual dispatch of `release.yml` from `dev` builds a draft and mirrors it into the staging bucket behind
`staging.get.doriterm.com`, so the whole path can be tried without publishing anything (from another branch it builds
the draft and skips the mirror, since the staging environment holds the real signing key). Builds are not byte for byte
reproducible and a mirrored file is never replaced, so a second dispatch of the same version fails against the staging
bucket: try again with a new prerelease version, or empty that version's folder in the staging bucket first.

## Two signatures

Every signed file (`SHA256SUMS.txt`, each channel's host manifest, each herdr-core manifest) has two detached signatures
over the same bytes (#3404): `<file>.sig` is Ed25519 and `<file>.mldsa65.sig` is ML-DSA-65 (FIPS 204, empty context),
each base64 of the raw signature. A client from that release on, install.sh and the `apps/get` Worker accept a file only when
both verify; either one failing refuses it. A client from before that reads `<file>.sig` alone, which is unchanged.

A verifier that wants both signatures refuses a file that has one, so every file it reads is signed again first:
`core-mirror.yml` for the version `core/latest` names and for every version still pinned (staging, then production), and
`release-channel.yml` with `resign` for each channel on both targets. `release.yml` refuses to publish while the
herdr-core version `core/latest` names lacks either signature. The production Worker (`deploy-get.yml`) deploys after
that, before the next tag.

## When InstaBox starts no Mac

The macOS build and the arm64 smoke run on InstaBox. Before tagging, set the repository variable
`DORITERM_RELEASE_MAC_RUNNERS` to `blacksmith` to run both on Blacksmith; delete it afterwards. A manual dispatch can choose
with its `mac_runners` input instead. The signing jobs stay on GitHub's runners either way: they hold the keys.

## The Homebrew cask

On a stable tag, the `Update the Homebrew cask` job moves `Casks/doriterm.rb` in
[code-yeongyu/homebrew-tap](https://github.com/code-yeongyu/homebrew-tap) to the release Publish just made public: its
version and the sha256 of `Doriterm-<version>-arm64.dmg` and `Doriterm-<version>-x64.dmg` (#3360). Each sha256 is the
release's `SHA256SUMS.txt` entry, checked against GitHub's own digest of that asset
(`.github/scripts/homebrew-cask.ts`). A prerelease leaves the cask alone, and so does a run for a release older than the
one the cask already names. Until the repository variable `HOMEBREW_TAP_APP_ID` is set, the whole job is skipped and
Publish warns `Homebrew cask: NOT updated` (#4653): a skipped job is not an update. Once it is set, the job ends by
reading the cask back from the tap and fails when that is not this release (or a newer one). Every error fails the
release run with the reason and leaves the cask at the release before: `brew` keeps offering that one until the job is
re-run. The job mints a short-lived GitHub App installation token from
the repository variable `HOMEBREW_TAP_APP_ID` and secret `HOMEBREW_TAP_APP_PRIVATE_KEY` (below).

## Mirroring a release by hand

Both mirrors run the one job in `release-mirror.yml`. Run it by hand (Actions, Run workflow, on `dev`) with a tag and a
target (`staging` or `production`) to mirror a release that is already published, such as one published before the
mirror existed, or to finish a mirror whose run failed. It refuses a tag that is not a published release; a re-run
accepts the objects an earlier run left and moves the channel only forward. Mirror to `staging` first and read
`https://staging.get.doriterm.com/desktop/<channel>/latest-mac.yml` back before `production`.

## Moving a channel

`release-channel.yml` (Actions, Run workflow, on `dev`) takes a target (`staging` or `production`), a channel and one of:

| Operation                     | Effect                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `head`                        | Prints the pointer.                                                                               |
| `promote <version> <percent>` | Sets the rollout of the version the channel offers; 0 pauses it.                                  |
| `rollback <version>`          | Points the channel at the version before, only while it still offers `<version>`.                 |
| `yank <version>`              | No feed, manifest or `/dl` link names the version again; `/v/<version>/` keeps serving its files. |

Within a minute of a rollback or a yank the desktop feeds, the host manifest and every `/dl` link name the version
before, so no further install receives the bad one. Installs that already updated stay on it: neither the desktop app nor
the host downgrades, so the remedy for them is the next release.

## Vouching for a herdr-core release

herdr's release server publishes no signature, so Doriterm signs the herdr-core releases it trusts, and a host installs a
herdr-core only through a manifest signed with the release key (#2945). `core-mirror.yml` (Actions, Run workflow, on
`dev`) takes a herdr-core version and a target. Read that version's release notes, then land a reviewed pull request that
adds the version's sha256 for every target to `.github/core-pins.json` (from herdr's manifest, checked against the
archives you downloaded); a version with no pins is never mirrored. Then dispatch it, to staging first:

1. It downloads herdr's `core/<version>/manifest.json` and every archive it names (each must sit under that release's
   own directory).
2. It checks the macOS archives' `herdr-core` against herdr's codesign requirement, and their `Herdr Core.app` too in
   releases that ship one (herdr bundles the core since 0.1.22; 0.1.17 ships the bare binary only). Nothing downloaded
   is ever run.
3. It checks every archive against herdr's sha256 and the sha256 pinned in `.github/core-pins.json`. A production run also
   requires each archive to be the one named in the manifest staging signed for that version, so production mirrors
   only what staging did.
4. It uploads them to `core/v<version>/`, created once.
5. It writes and signs `core/v<version>/manifest.json`, whose URLs name the origin.
6. It moves `core/latest` forward only.

The origin serves `/core/latest.json` (byte for byte the manifest `core/latest` names), and `/core/<version>/manifest.json`, its `.sig` and the archives, at the same paths herdr's server uses. `latest.json` has no signature of its own. A host checks it against `/core/<version>/manifest.json.sig` of the version it names, so a cached `latest.json` never meets another version's signature. A version's manifest and archives never change and are cached as immutable. Its signature is cached for a minute, because a key rotation re-signs it. Each target must be exactly herdr's archive name (`herdr-core-<target>.tar.gz`, `.zip` for Windows). The codesign step checks both macOS archives by those names. A manifest naming any other file is refused before anything is uploaded.

An older version can be mirrored for pinned installs (`HC_VERSION`) and leaves `core/latest` alone. A new herdr-core
reaches hosts only after this run; raising the host's herdr-core floor is mirror first, then the pull request. Mirror to
`staging` first and read `https://staging.get.doriterm.com/core/latest.json` back before `production`; a `production`
run refuses a version whose `https://staging.get.doriterm.com/core/<version>/manifest.json` is not served.

## Staged rollout

The pointer's `rollout` is the percentage of installs offered the version. The desktop app reads it as
`stagingPercentage` in its feed, and electron-updater compares it with a random id it keeps in its own data folder; the
host compares it with the id in `<state dir>/updater-id`. Neither id ever leaves the machine.

## Secrets

The `release-mirror` and `release-mirror-staging` environments (used by `release-mirror.yml`, `release-channel.yml` and
`core-mirror.yml`) hold `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`
(an R2 token scoped to the one bucket), `CLOUDFLARE_ACCOUNT_ID`, `RELEASE_SIGNING_KEY` (base64 of the 32-byte
Ed25519 seed) and `RELEASE_SIGNING_KEY_MLDSA65` (base64 of the 32-byte ML-DSA-65 seed). Both environments hold the real
signing keys (the mirror refuses a key the builds do not trust), so both
must allow deployments from `dev` and release tags only, in the environment's deployment branch rules; `release.yml`'s
sign job runs on a tag push in `release-mirror-staging` and reads only the two signing keys. Rotating a
release key, either algorithm's: ship a release whose `RELEASE_PUBLIC_KEYS` lists the old and the new key (and
install.sh's `RELEASE_KEYS` or `RELEASE_MLDSA65_KEYS` with them: `apps/host/install/install-signature.test.ts` fails
while the lists differ), signed
with the old one. Then, with the new key in the environments, re-run `core-mirror.yml` for the version
`core/latest` names and for every version still pinned. Each re-run replaces only `core/v<version>/manifest.json.sig` and
`manifest.json.mldsa65.sig` with the current keys' signatures over the same manifest; a manifest or an archive is never replaced. Only then sign the
next release, the first whose builds trust the new key alone, with the new key only.

`HOMEBREW_TAP_APP_ID` (repository variable) and `HOMEBREW_TAP_APP_PRIVATE_KEY` (repository secret) identify a GitHub App
installed only on `code-yeongyu/homebrew-tap` with Contents read and write. Only `release.yml`'s homebrew job reads
them, minting a short-lived installation token scoped to `code-yeongyu/homebrew-tap` (`permission-contents: write`) that
is revoked when the job finishes.

## Download counts

`https://get.doriterm.com/stats/downloads` reports the downloads and update checks counted by the Worker, rolled up
hourly. Each count records what was fetched, through which route, from where it was served, the channel, version,
platform and country; never an address, a user agent, a cookie or an install id.
