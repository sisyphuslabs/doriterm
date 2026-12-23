#!/usr/bin/env bash
# Makes a certificate for this run of the proof (#5093) in a keychain of its own, and signs one small file with it.
set -euo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "only on a GitHub runner: it changes the keychain list" >&2; exit 1; }
work=$RUNNER_TEMP/certificate
chain=$RUNNER_TEMP/proof.keychain-db
pass=$(openssl rand -hex 16)
echo "::add-mask::$pass"
mkdir -m 700 "$work"
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Doriterm proof" \
  -addext "keyUsage=critical,digitalSignature" -addext "extendedKeyUsage=critical,codeSigning" \
  -keyout "$work/key.pem" -out "$work/cert.pem"
security create-keychain -p "$pass" "$chain"
security set-keychain-settings -t 7200 -u "$chain"
security unlock-keychain -p "$pass" "$chain"
security list-keychains -d user -s "$chain" $(security list-keychains -d user | tr -d '"')
security import "$work/cert.pem" -k "$chain" -T /usr/bin/codesign
security import "$work/key.pem" -k "$chain" -T /usr/bin/codesign
rm "$work/key.pem"
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pass" "$chain" > /dev/null

small() {
  security find-identity -v -p codesigning
  cp /bin/echo "$work/small"
  codesign --force --keychain "$chain" --sign "Doriterm proof" "$work/small" &&
    codesign --verify --strict --verbose=2 "$work/small"
}
if small; then
  echo "SIGNING: works without trust"
else
  # Nobody trusts a certificate made here, and codesign may refuse it for that.
  sudo security add-trusted-cert -d -r trustRoot -p codeSign -k "$chain" "$work/cert.pem"
  small
  echo "SIGNING: works once the certificate is trusted on this runner"
fi
