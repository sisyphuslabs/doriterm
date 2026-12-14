#!/usr/bin/env bash
# Packages the builds .github/workflows/perf-windows.yml measures, unpacked (electron-builder --dir), and names them in
# GITHUB_ENV as LABEL_A/APP_A and LABEL_B/APP_B. Build A is REF_A (default: this checkout) packaged with ELECTRON_A
# (default: the Electron it pins). With REF_B or ELECTRON_B set, build B is REF_B (default: A's source) packaged with
# ELECTRON_B, and the labels are base and cand; otherwise B is a copy of A in its own folder and the labels are a1 and
# a2, an A/A run. Needs OS (win, linux) and ARCH (x64, arm64).
set -euo pipefail

root=$(pwd)
built=""

source_of() {
  local name=$1 ref=$2
  if [ -z "$ref" ]; then
    echo "$root"
    return
  fi
  local src="$RUNNER_TEMP/src-$name"
  git worktree add --detach "$src" "$ref" >&2
  (cd "$src" && bun install --frozen-lockfile >&2)
  echo "$src"
}

package() {
  local name=$1 src=$2 electron=$3
  cd "$src/apps/desktop"
  if [ "$built" != "$src" ]; then
    bun run build:web
    bun run build
    bun run build:host "$OS-$ARCH"
    built=$src
  fi
  rm -rf dist/release
  local pin=()
  [ -z "$electron" ] || pin=("-c.electronVersion=$electron")
  bun x electron-builder "--$OS" --dir "--$ARCH" --publish never "${pin[@]}"
  local unpacked
  unpacked=$(find dist/release -maxdepth 1 -type d -name '*unpacked' | head -1)
  rm -rf "$RUNNER_TEMP/app-$name"
  cp -r "$unpacked" "$RUNNER_TEMP/app-$name"
  cd "$root"
}

exe_of() {
  local dir="$RUNNER_TEMP/app-$1"
  local exe="$dir/Doriterm"
  [ "$OS" != win ] || exe="$dir/Doriterm.exe"
  [ -f "$exe" ] || { echo "::error::no app executable in $dir" >&2; ls "$dir" >&2; exit 1; }
  if [ "$OS" = win ]; then cygpath -w "$exe"; else echo "$exe"; fi
}

src_a=$(source_of a "${REF_A:-}")
package a "$src_a" "${ELECTRON_A:-}"
if [ -n "${REF_B:-}" ] || [ -n "${ELECTRON_B:-}" ]; then
  src_b=$src_a
  [ -z "${REF_B:-}" ] || src_b=$(source_of b "$REF_B")
  package b "$src_b" "${ELECTRON_B:-${ELECTRON_A:-}}"
  labels=(base cand)
else
  rm -rf "$RUNNER_TEMP/app-b"
  cp -r "$RUNNER_TEMP/app-a" "$RUNNER_TEMP/app-b"
  labels=(a1 a2)
fi

{
  echo "LABEL_A=${labels[0]}"
  echo "APP_A=$(exe_of a)"
  echo "LABEL_B=${labels[1]}"
  echo "APP_B=$(exe_of b)"
  echo "BUILD_A=$(git -C "$src_a" rev-parse HEAD) electron ${ELECTRON_A:-pinned}"
  echo "BUILD_B=$(git -C "${src_b:-$src_a}" rev-parse HEAD) electron ${ELECTRON_B:-${ELECTRON_A:-pinned}}"
} >> "$GITHUB_ENV"
