#!/usr/bin/env bash
# Fails unless every Windows PE file a Doriterm installer carries is Authenticode-signed (#2720): the installer itself,
# the NSIS plugin DLLs it runs from a temporary folder while installing, the uninstaller, and every exe and dll of the
# app inside it (Doriterm.exe, Electron's DLLs, elevate.exe, doriface-host.exe). Smart App Control on Windows 11 refuses
# to start or load an unsigned file, so one unsigned file is enough to block the install or the launch.
#
# Usage: windows-signatures.sh <Doriterm-<version>-<arch>-setup.exe>
#
# Runs on Linux with osslsigncode and 7z. Each file must carry a signature whose embedded digest matches the file and a
# timestamp countersignature, so it stays valid after the certificate expires. osslsigncode cannot check the chain to
# Microsoft's trusted roots, which are not in the Linux CA bundle; the Windows smoke checks that with
# Get-AuthenticodeSignature on the installed files.
set -euo pipefail

setup="${1:?usage: windows-signatures.sh <setup.exe>}"
[ -f "$setup" ] || { echo "::error title=Authenticode::$setup does not exist"; exit 1; }
for tool in osslsigncode 7z; do
  command -v "$tool" >/dev/null || { echo "::error title=Authenticode::$tool is not installed"; exit 1; }
done

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$setup" "$work/setup.exe"
7z x -y -o"$work/installer" "$setup" >/dev/null
# electron-builder packs the app as app-64.7z (x64) or app-arm64.7z inside the NSIS installer.
packs=("$work"/installer/'$PLUGINSDIR'/app-*.7z)
[ -f "${packs[0]}" ] || { echo "::error title=Authenticode::no app-*.7z inside $setup"; exit 1; }
for pack in "${packs[@]}"; do 7z x -y -o"$work/app" "$pack" >/dev/null; done

# A PE file starts with MZ; look at every file rather than trusting extensions.
mapfile -d '' files < <(find "$work/setup.exe" "$work/installer" "$work/app" -type f -print0)
checked=0
unsigned=()
for file in "${files[@]}"; do
  [ "$(head -c 2 "$file" | tr -d '\0')" = MZ ] || continue
  checked=$((checked + 1))
  name=${file#"$work"/}
  report=$(osslsigncode verify -in "$file" 2>&1 || true)
  current=$(sed -n 's/^Current message digest *: *\([0-9A-F]*\).*/\1/p' <<<"$report" | head -1)
  calculated=$(sed -n 's/^Calculated message digest *: *\([0-9A-F]*\).*/\1/p' <<<"$report" | head -1)
  if grep -q 'No signature found' <<<"$report" || [ -z "$current" ]; then
    unsigned+=("$name (no signature)")
  elif [ "$current" != "$calculated" ]; then
    unsigned+=("$name (signature does not match the file)")
  elif ! grep -q 'Timestamp time:' <<<"$report"; then
    unsigned+=("$name (signature has no timestamp)")
  else
    echo "signed: $name"
  fi
done

[ "$checked" -gt 0 ] || { echo "::error title=Authenticode::found no PE file in $setup"; exit 1; }
if [ "${#unsigned[@]}" -gt 0 ]; then
  printf 'unsigned: %s\n' "${unsigned[@]}"
  echo "::error title=Authenticode::${#unsigned[@]} of $checked PE files in $(basename "$setup") are not Authenticode-signed; Smart App Control blocks them (#2720)"
  exit 1
fi
echo "All $checked PE files in $(basename "$setup") are Authenticode-signed and timestamped."
