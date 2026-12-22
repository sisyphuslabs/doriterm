#!/bin/sh
# Doriterm host installer for Linux and macOS (#668).
#
#   curl -fsSL https://get.doriterm.com | sh
#
# One step: downloads doriface-host for this OS and CPU from get.doriterm.com (GitHub Releases when that fails), checks
# it against the release's SHA256SUMS.txt, whose Ed25519 (#1969) and ML-DSA-65 (#3404) signatures it checks before any downloaded byte runs, installs
# herdr-core when no `hc` is found, registers the host as a user service (systemd --user on Linux, a LaunchAgent on
# macOS) so it starts at login and restarts if it stops, turns lingering on for the user on Linux so that it also
# starts at boot, then waits for it and prints a pairing QR code, link and code.
# Running it again upgrades the host in place and restarts the service; `--uninstall` removes the service and the
# binary and keeps the host's keys and paired devices. The service updates itself from the signed stable manifest
# (`--channel beta` for prereleases, `--no-auto-update` to leave updates to you).
set -eu

REPO_RELEASES="${DORIFACE_GITHUB_RELEASES:-https://github.com/sisyphuslabs/doriterm/releases}"
GET_ORIGIN="${DORIFACE_GET_ORIGIN:-https://get.doriterm.com}"
# The Ed25519 and ML-DSA-65 keys a release is signed with, base64 of the raw public-key bytes (32 and 1952): exactly
# RELEASE_PUBLIC_KEYS in packages/crypto/src/release-keys.ts, which install-signature.test.ts checks, so a key rotation
# reaches this script too.
RELEASE_KEYS="gyHmvVxtAxI8+BK2tzpS9fotce5Tx9/KUiAVgEWp7LY="
RELEASE_MLDSA65_KEYS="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"
# The first release signed with both keys, as X.Y.Z. That release's own commit sets it, and no release is made without it
# (.github/scripts/first-dual-signed.ts); while it is empty, no release is known to carry the second signature.
MLDSA65_SINCE=""
# The release workflow stamps its tag here, so a published install.sh installs the release it came with.
release="__DORIFACE_RELEASE__"
SERVICE_LABEL="dev.omo.doriface-host"

usage() {
  cat <<'EOF'
usage: install.sh [options]

  --version <vX.Y.Z>    the release to install (default: the one this script came with, else the latest)
  --web-origin <url>    the web app the pairing QR code and link open (default: the Doriterm desktop app's link)
  --join <link>         join the mesh of the host that made this link (the app's Connect a device command for a computer), instead
                        of printing a pairing; DORIFACE_JOIN=<link> does the same and keeps the link off this
                        script's command line, where other local users can read it
  --bin-dir <dir>       where doriface-host goes (default ~/.local/bin)
  --state-dir <dir>     the host's keys and paired devices (default: the one the installed service uses, else
                        ~/.local/state/doriface-host); DORIFACE_HOST_STATE_DIR=<dir> does the same
  --from <url>          the release's download base, file:// included (default: get.doriterm.com, then GitHub)
  --channel <name>      stable (default) or beta: the channel the service updates itself from
  --no-auto-update      the service never updates itself; run this script again to upgrade
  --no-service          install only; start doriface-host yourself
  --no-pair             skip printing the pairing QR code
  --uninstall           stop and remove the service and the binary; keys and paired devices stay
  -h, --help            show this help
EOF
}

say() { printf 'Doriterm: %s\n' "$*"; }
fail() {
  printf 'Doriterm: %s\n' "$*" >&2
  exit 1
}

version=""
web_origin=""
bin_dir="${HOME}/.local/bin"
from="${DORIFACE_RELEASE_BASE:-}"
service=1
pair=1
uninstall=0
join="${DORIFACE_JOIN:-}"
state_dir="${DORIFACE_HOST_STATE_DIR:-}"
auto_update=stable

while [ $# -gt 0 ]; do
  case "$1" in
    --version) [ $# -ge 2 ] || fail "--version wants a value"; version="$2"; shift 2 ;;
    --web-origin) [ $# -ge 2 ] || fail "--web-origin wants a URL"; web_origin="$2"; shift 2 ;;
    --bin-dir) [ $# -ge 2 ] || fail "--bin-dir wants a directory"; bin_dir="$2"; shift 2 ;;
    --state-dir) [ $# -ge 2 ] || fail "--state-dir wants a directory"; state_dir="$2"; shift 2 ;;
    --from) [ $# -ge 2 ] || fail "--from wants a URL"; from="$2"; shift 2 ;;
    --join) [ $# -ge 2 ] || fail "--join wants a mesh link"; join="$2"; shift 2 ;;
    --channel)
      [ $# -ge 2 ] || fail "--channel wants stable or beta"
      case "$2" in stable | beta) auto_update="$2" ;; *) fail "--channel wants stable or beta, not $2" ;; esac
      shift 2
      ;;
    --no-auto-update) auto_update=off; shift ;;
    --no-service) service=0; shift ;;
    --no-pair) pair=0; shift ;;
    --uninstall) uninstall=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; fail "unknown option $1" ;;
  esac
done

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=mac ;;
  *) fail "this installer covers Linux and macOS; on Windows, install the desktop app (it carries the host), open the invite there and choose Join this computer" ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) fail "no doriface-host build for CPU $(uname -m)" ;;
esac
# A service starts in its own working directory, so a relative path from this shell is resolved here, once (#834).
absolute() { case "$1" in /*) printf '%s' "$1" ;; *) printf '%s/%s' "$(pwd)" "$1" ;; esac; }
bin_dir="$(absolute "$bin_dir")"
asset="doriface-host-${os}-${arch}"
host_bin="${bin_dir}/doriface-host"
unit_dir="${XDG_CONFIG_HOME:-${HOME}/.config}/systemd/user"
unit="${unit_dir}/doriface-host.service"
plist="${HOME}/Library/LaunchAgents/${SERVICE_LABEL}.plist"

have() { command -v "$1" >/dev/null 2>&1; }

# The --state-dir the installed service runs with, as the unit or plist written below spells it, else nothing.
installed_state_dir() {
  if [ "$os" = linux ]; then
    [ -f "$unit" ] || return 0
    # The quoted word sd_exec wrote: \ escapes the next character, and %% and $$ stand for % and $.
    awk '
      /^ExecStart=/ {
        i = index($0, " --state-dir")
        if (i == 0) exit
        s = substr($0, i + 12)
        if (substr(s, 1, 1) == "=") s = substr(s, 2); else sub(/^[ \t]+/, "", s)
        v = ""
        if (substr(s, 1, 1) == "\"") {
          s = substr(s, 2)
          while (s != "" && substr(s, 1, 1) != "\"") {
            if (substr(s, 1, 1) == "\\") s = substr(s, 2)
            v = v substr(s, 1, 1)
            s = substr(s, 2)
          }
        } else { v = s; sub(/[ \t].*/, "", v) }
        gsub(/%%/, "%", v); gsub(/\$\$/, "$", v)
        print v
        exit
      }' "$unit"
  else
    [ -f "$plist" ] || return 0
    # The <string> after --state-dir in ProgramArguments; a plist saved in binary form is read through plutil.
    { if have plutil; then plutil -convert xml1 -o - "$plist" 2>/dev/null || cat "$plist"; else cat "$plist"; fi; } | awk '
      { doc = doc $0 "\n" }
      END {
        found = 0
        while (!found && (i = index(doc, "<string>")) > 0) {
          doc = substr(doc, i + 8)
          j = index(doc, "</string>")
          if (j == 0) break
          v = substr(doc, 1, j - 1)
          doc = substr(doc, j + 9)
          if (want) found = 1
          else if (substr(v, 1, 12) == "--state-dir=") { v = substr(v, 13); found = 1 }
          else want = (v == "--state-dir")
        }
        if (!found) exit
        gsub(/&lt;/, "<", v); gsub(/&gt;/, ">", v); gsub(/&quot;/, "\"", v); gsub(/&amp;/, "\\&", v)
        print v
      }'
  fi
}

# Named once and passed to the service and to every command below, so they all use the same keys and devices. The
# keys are this host's identity on the mesh, so running the installer again keeps the state dir the installed service
# uses (#1966): only --state-dir or DORIFACE_HOST_STATE_DIR moves it, and only a fresh install takes the default.
if [ -z "$state_dir" ]; then
  state_dir="$(installed_state_dir)"
  [ -z "$state_dir" ] || say "keeping the state dir the installed service uses: ${state_dir}"
fi
state_dir="$(absolute "${state_dir:-${XDG_STATE_HOME:-${HOME}/.local/state}/doriface-host}")"

# systemd --user answers only inside a login session with a user manager (not in most containers).
user_systemd() { have systemctl && systemctl --user show-environment >/dev/null 2>&1; }

stop_service() {
  if [ "$os" = linux ]; then
    if [ -f "$unit" ] && user_systemd; then
      systemctl --user disable --now doriface-host.service >/dev/null 2>&1 || true
    fi
  else
    launchctl bootout "gui/$(id -u)/${SERVICE_LABEL}" >/dev/null 2>&1 || true
  fi
}

if [ "$uninstall" -eq 1 ]; then
  stop_service
  rm -f "$unit" "$plist" "$host_bin"
  if [ "$os" = linux ] && user_systemd; then systemctl --user daemon-reload; fi
  say "removed the doriface-host service and ${host_bin}; its keys and paired devices stay in its state dir"
  exit 0
fi

# Fail before downloading anything when the service cannot be registered.
if [ "$service" -eq 1 ]; then
  if [ "$os" = linux ] && ! user_systemd; then
    fail "no systemd user manager answers here (systemctl --user), so the host cannot run as a service; rerun with --no-service and start doriface-host yourself"
  fi
  if [ "$os" = mac ] && ! have launchctl; then
    fail "launchctl is missing, so the host cannot run as a LaunchAgent; rerun with --no-service"
  fi
fi

have curl || fail "curl is needed to download doriface-host"
# Matched by its shape, never by the placeholder's text, which the stamp replaces on every line it appears.
case "$release" in
  v[0-9]*) [ -n "$version" ] || version="$release" ;;
esac
# A known version is fetched from get.doriterm.com first and from its GitHub release when that fails; --from (or
# DORIFACE_RELEASE_BASE) names the one base to use.
fallback=""
from_default=0
if [ -z "$from" ]; then
  from_default=1
  if [ -z "$version" ]; then
    from="${REPO_RELEASES}/latest/download"
  else
    from="${GET_ORIGIN}/v/${version#v}"
    fallback="${REPO_RELEASES}/download/${version}"
  fi
fi

sha256() {
  if have sha256sum; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif have shasum; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  else
    fail "sha256sum or shasum is needed to check the download"
  fi
}

work="$(mktemp -d "${TMPDIR:-/tmp}/doriface-install.XXXXXX")"
trap 'rm -rf "$work"' EXIT
trap 'exit 130' INT TERM

# Signature checks by tools a machine already has. Each `<algorithm>_<tool> <message> <signature> <key>...` exits 0 only
# when the base64 signature in the second file is one key's signature over exactly the first file.
ed25519_openssl() {
  openssl base64 -d -A -in "$2" -out "${work}/sig.bin" 2>/dev/null || return 1
  [ "$(wc -c <"${work}/sig.bin" | tr -d ' ')" = 64 ] || return 1
  v_message="$1"
  shift 2
  for v_key in "$@"; do
    # SubjectPublicKeyInfo of an Ed25519 key: a fixed 12-byte prefix, then the 32 key bytes (whole base64 groups).
    printf '%s\n' "-----BEGIN PUBLIC KEY-----" "MCowBQYDK2VwAyEA${v_key}" "-----END PUBLIC KEY-----" >"${work}/key.pem"
    openssl pkeyutl -verify -pubin -inkey "${work}/key.pem" -rawin -in "$v_message" -sigfile "${work}/sig.bin" \
      >/dev/null 2>&1 && return 0
  done
  return 1
}
# ML-DSA-65 needs OpenSSL 3.5; an older one fails the self-test below and is passed over.
mldsa65_openssl() {
  openssl base64 -d -A -in "$2" -out "${work}/sig.bin" 2>/dev/null || return 1
  [ "$(wc -c <"${work}/sig.bin" | tr -d ' ')" = 3309 ] || return 1
  v_message="$1"
  shift 2
  for v_key in "$@"; do
    # SubjectPublicKeyInfo of an ML-DSA-65 key: a fixed 22-byte prefix, then the 1952 key bytes.
    {
      printf '\060\202\007\262\060\013\006\011\140\206\110\001\145\003\004\003\022\003\202\007\241\000'
      printf '%s\n' "$v_key" | openssl base64 -d -A
    } >"${work}/key.der" 2>/dev/null
    openssl pkeyutl -verify -pubin -keyform DER -inkey "${work}/key.der" -rawin -in "$v_message" \
      -sigfile "${work}/sig.bin" >/dev/null 2>&1 && return 0
  done
  return 1
}
# The doriface-host an earlier run installed, and checked then; never the download. It trusts its own release keys, and
# one command checks both signatures of a file.
verify_host() { "$host_bin" verify-release "$1" "$1.sig" "$1.mldsa65.sig" >/dev/null 2>&1; }
# RFC 8032 verification in plain Python and plain Perl, each in its default install (hashlib, Digest::SHA, Math::BigInt).
ed25519_python3() {
  cat >"${work}/ed25519.py" <<'EOF'
import base64, binascii, hashlib, sys
P = 2**255 - 19
L = 2**252 + 27742317777372353535851937790883648493
D = -121665 * pow(121666, P - 2, P) % P
I = pow(2, (P - 1) // 4, P)
def add(a, b):
    x1, y1, z1, t1 = a
    x2, y2, z2, t2 = b
    pa = (y1 - x1) * (y2 - x2) % P
    pb = (y1 + x1) * (y2 + x2) % P
    pc = 2 * t1 * t2 * D % P
    pd = 2 * z1 * z2 % P
    e, f, g, h = pb - pa, pd - pc, pd + pc, pb + pa
    return (e * f % P, g * h % P, f * g % P, e * h % P)
def mul(s, a):
    q = (0, 1, 1, 0)
    while s:
        if s & 1:
            q = add(q, a)
        a = add(a, a)
        s >>= 1
    return q
def point(y, sign):
    if y >= P:
        return None
    x2 = (y * y - 1) * pow(D * y * y + 1, P - 2, P) % P
    x = pow(x2, (P + 3) // 8, P)
    if (x * x - x2) % P:
        x = x * I % P
    if (x * x - x2) % P or (x == 0 and sign):
        return None
    if (x & 1) != sign:
        x = P - x
    return (x, y, 1, x * y % P)
def decode(b):
    y = int.from_bytes(b, "little")
    return point(y & ((1 << 255) - 1), y >> 255)
def same(a, b):
    return (a[0] * b[2] - b[0] * a[2]) % P == 0 and (a[1] * b[2] - b[1] * a[2]) % P == 0
BASE = point(4 * pow(5, P - 2, P) % P, 0)
def verify(key, msg, sig):
    a, r, s = decode(key), decode(sig[:32]), int.from_bytes(sig[32:], "little")
    if a is None or r is None or s >= L:
        return False
    h = int.from_bytes(hashlib.sha512(sig[:32] + key + msg).digest(), "little") % L
    return same(mul(s, BASE), add(r, mul(h, a)))
def b64(text, n):
    try:
        raw = base64.b64decode(text.strip(), validate=True)
    except (binascii.Error, ValueError):
        return None
    return raw if len(raw) == n else None
with open(sys.argv[1], "rb") as f:
    msg = f.read()
with open(sys.argv[2], "rb") as f:
    sig = b64(f.read(), 64)
keys = [k for k in (b64(arg, 32) for arg in sys.argv[3:]) if k]
sys.exit(0 if sig and any(verify(k, msg, sig) for k in keys) else 1)
EOF
  python3 "${work}/ed25519.py" "$@" 2>/dev/null
}
ed25519_perl() {
  cat >"${work}/ed25519.pl" <<'EOF'
use strict;
use warnings;
use Math::BigInt try => 'GMP';
use Digest::SHA qw(sha512);
use MIME::Base64 qw(decode_base64);
my $P = Math::BigInt->new(2)**255 - 19;
my $L = Math::BigInt->new(2)**252 + Math::BigInt->new('27742317777372353535851937790883648493');
sub inv { return $_[0]->copy->bmodpow($P - 2, $P); }
my $D = (Math::BigInt->new(-121665) * inv(Math::BigInt->new(121666))) % $P;
my $I = Math::BigInt->new(2)->bmodpow(($P - 1) / 4, $P);
sub add {
  my ($x1, $y1, $z1, $t1) = @{$_[0]};
  my ($x2, $y2, $z2, $t2) = @{$_[1]};
  my $pa = (($y1 - $x1) * ($y2 - $x2)) % $P;
  my $pb = (($y1 + $x1) * ($y2 + $x2)) % $P;
  my $pc = ($t1 * 2 * $t2 * $D) % $P;
  my $pd = ($z1 * 2 * $z2) % $P;
  my ($e, $f, $g, $h) = ($pb - $pa, $pd - $pc, $pd + $pc, $pb + $pa);
  return [($e * $f) % $P, ($g * $h) % $P, ($f * $g) % $P, ($e * $h) % $P];
}
sub mul {
  my ($s, $p) = ($_[0]->copy, $_[1]);
  my $q = [map { Math::BigInt->new($_) } 0, 1, 1, 0];
  while (!$s->is_zero) {
    $q = add($q, $p) if $s->is_odd;
    $p = add($p, $p);
    $s->brsft(1);
  }
  return $q;
}
sub point {
  my ($y, $sign) = @_;
  return undef if $y >= $P;
  my $x2 = (($y * $y - 1) * inv(($D * $y * $y + 1) % $P)) % $P;
  my $x = $x2->copy->bmodpow(($P + 3) / 8, $P);
  $x = ($x * $I) % $P unless (($x * $x - $x2) % $P)->is_zero;
  return undef unless (($x * $x - $x2) % $P)->is_zero;
  return undef if $x->is_zero && $sign;
  $x = $P - $x if ($x->is_odd ? 1 : 0) != $sign;
  return [$x, $y, Math::BigInt->new(1), ($x * $y) % $P];
}
sub number { return Math::BigInt->new('0x' . unpack('H*', scalar reverse $_[0])); }
sub decode {
  my $y = number($_[0]);
  my $top = Math::BigInt->new(2)**255;
  return point($y % $top, $y >= $top ? 1 : 0);
}
sub same {
  my ($u, $v) = @_;
  return (($u->[0] * $v->[2] - $v->[0] * $u->[2]) % $P)->is_zero
    && (($u->[1] * $v->[2] - $v->[1] * $u->[2]) % $P)->is_zero;
}
my $BASE = point((Math::BigInt->new(4) * inv(Math::BigInt->new(5))) % $P, 0);
sub verify {
  my ($key, $msg, $sig) = @_;
  my ($pk, $r, $s) = (decode($key), decode(substr($sig, 0, 32)), number(substr($sig, 32)));
  return 0 unless $pk && $r && $s < $L;
  my $h = number(sha512(substr($sig, 0, 32) . $key . $msg)) % $L;
  return same(mul($s, $BASE), add($r, mul($h, $pk)));
}
sub b64 {
  my ($text, $n) = @_;
  $text =~ s/^\s+|\s+$//g;
  return undef unless $text =~ m{^[A-Za-z0-9+/]+={0,2}$};
  my $raw = decode_base64($text);
  return length($raw) == $n ? $raw : undef;
}
sub slurp { open(my $fh, '<:raw', $_[0]) or exit 1; local $/; my $data = <$fh>; return defined $data ? $data : ''; }
my ($message, $signature, @keys) = @ARGV;
my $msg = slurp($message);
my $sig = b64(slurp($signature), 64);
exit 1 unless defined $sig;
for my $key (@keys) {
  my $raw = b64($key, 32);
  exit 0 if defined $raw && verify($raw, $msg, $sig);
}
exit 1;
EOF
  perl "${work}/ed25519.pl" "$@" 2>/dev/null
}
# FIPS 204 ML-DSA-65 verification (Algorithm 3, pure, empty context) in plain Python and plain Perl; Perl's Digest::SHA
# has no SHAKE, so that one carries Keccak, and needs a Perl with 64-bit integers.
mldsa65_python3() {
  cat >"${work}/mldsa65.py" <<'EOF'
import base64, binascii, hashlib, sys
Q, K, L, G1, G2 = 8380417, 6, 5, 1 << 19, 261888
Z = [pow(1753, int(format(i, "08b")[::-1], 2), Q) for i in range(256)]
def ntt(w):
    m, n = 0, 128
    while n:
        for s in range(0, 256, 2 * n):
            m += 1
            for j in range(s, s + n):
                t = Z[m] * w[j + n]
                w[j], w[j + n] = (w[j] + t) % Q, (w[j] - t) % Q
        n >>= 1
    return w
def intt(w):
    m, n = 256, 1
    while n < 256:
        for s in range(0, 256, 2 * n):
            m -= 1
            for j in range(s, s + n):
                w[j], w[j + n] = (w[j] + w[j + n]) % Q, Z[m] * (w[j + n] - w[j]) % Q
        n <<= 1
    return [8347681 * a % Q for a in w]
def shake(data, n):
    return hashlib.shake_256(data).digest(n)
def unpack(data, bits):
    v = int.from_bytes(data, "little")
    return [v >> bits * i & (1 << bits) - 1 for i in range(256)]
def uniform(seed):
    out, n = [], 840
    while len(out) < 256:
        b, n = hashlib.shake_128(seed).digest(n), n + 168
        out = [c for c in (b[i] | b[i + 1] << 8 | (b[i + 2] & 127) << 16 for i in range(0, len(b), 3)) if c < Q]
    return out[:256]
def ball(seed):
    b, c, p = shake(seed, 1024), [0] * 256, 8
    signs = int.from_bytes(b[:8], "little")
    for i in range(207, 256):
        while b[p] > i:
            p += 1
        c[i], c[b[p]] = c[b[p]], Q - 1 if signs & 1 else 1
        p, signs = p + 1, signs >> 1
    return c
def hints(b):
    h, at = [set() for _ in range(K)], 0
    for i in range(K):
        end = b[55 + i]
        if end < at or end > 55 or any(b[j] >= b[j + 1] for j in range(at, end - 1)):
            return None
        h[i], at = set(b[at:end]), end
    return None if any(b[at:55]) else h
def high(r, hint):
    r1, r0 = divmod(r + G2 - 1, 2 * G2)
    r0 -= G2 - 1
    if r1 == 16:
        r1, r0 = 0, r0 - 1
    return (r1 + (1 if r0 > 0 else -1)) % 16 if hint else r1
def verify(key, msg, sig):
    z = [[G1 - a for a in unpack(sig[48 + 640 * i:688 + 640 * i], 20)] for i in range(L)]
    h = hints(sig[3248:])
    if h is None or any(abs(a) >= G1 - 196 for p in z for a in p):
        return False
    mu = shake(shake(key, 64) + bytes(2) + msg, 64)
    c, z, w1 = ntt(ball(sig[:48])), [ntt(p) for p in z], b""
    for r in range(K):
        a = [uniform(key[:32] + bytes([s, r])) for s in range(L)]
        t = ntt([x << 13 for x in unpack(key[32 + 320 * r:352 + 320 * r], 10)])
        w = intt([(sum(a[s][i] * z[s][i] for s in range(L)) - c[i] * t[i]) % Q for i in range(256)])
        w = [high(x, i in h[r]) for i, x in enumerate(w)]
        w1 += bytes(w[i] | w[i + 1] << 4 for i in range(0, 256, 2))
    return shake(mu + w1, 48) == sig[:48]
def b64(text, n):
    try:
        raw = base64.b64decode(text.strip(), validate=True)
    except (binascii.Error, ValueError):
        return None
    return raw if len(raw) == n else None
with open(sys.argv[1], "rb") as f:
    msg = f.read()
with open(sys.argv[2], "rb") as f:
    sig = b64(f.read(), 3309)
keys = [k for k in (b64(arg, 1952) for arg in sys.argv[3:]) if k]
sys.exit(0 if sig and any(verify(k, msg, sig) for k in keys) else 1)
EOF
  python3 "${work}/mldsa65.py" "$@" 2>/dev/null
}
mldsa65_perl() {
  cat >"${work}/mldsa65.pl" <<'EOF'
use strict;
use warnings;
no warnings 'portable';
use MIME::Base64 qw(decode_base64);
my ($Q, $G1, $G2) = (8380417, 1 << 19, 261888);
exit 1 unless ~0 == 0xffffffffffffffff;
my (@RC, @ROT, @PI);
{
  my ($lfsr, $x, $y) = (1, 1, 0);
  for my $round (0 .. 23) {
    my $rc = 0;
    for my $j (0 .. 6) {
      $rc |= 1 << ((1 << $j) - 1) if $lfsr & 1;
      $lfsr = $lfsr & 128 ? (($lfsr << 1) ^ 0x171) : $lfsr << 1;
    }
    push @RC, $rc;
    push @ROT, (($round + 1) * ($round + 2) / 2) % 64;
    ($x, $y) = ($y, (2 * $x + 3 * $y) % 5);
    push @PI, $x + 5 * $y;
  }
}
sub permute {
  my $s = $_[0];
  for my $rc (@RC) {
    my @c = map { $s->[$_] ^ $s->[$_ + 5] ^ $s->[$_ + 10] ^ $s->[$_ + 15] ^ $s->[$_ + 20] } 0 .. 4;
    for my $x (0 .. 4) {
      my $n = $c[($x + 1) % 5];
      my $d = $c[($x + 4) % 5] ^ (($n << 1) | ($n >> 63));
      $s->[$x + $_] ^= $d for 0, 5, 10, 15, 20;
    }
    my $t = $s->[1];
    for my $i (0 .. 23) {
      my $n = $ROT[$i];
      ($t, $s->[$PI[$i]]) = ($s->[$PI[$i]], ($t << $n) | ($t >> (64 - $n)));
    }
    for my $y (0, 5, 10, 15, 20) {
      my @r = @$s[$y .. $y + 4];
      $s->[$y + $_] = $r[$_] ^ (~$r[($_ + 1) % 5] & $r[($_ + 2) % 5]) for 0 .. 4;
    }
    $s->[0] ^= $rc;
  }
}
sub shake {
  my ($rate, $data, $n) = @_;
  $data .= "\x1f" . "\0" x ($rate - 1 - length($data) % $rate);
  substr($data, -1) |= "\x80";
  my ($s, $out) = ([(0) x 25], '');
  for (my $at = 0; $at < length $data; $at += $rate) {
    my @w = unpack 'Q<*', substr($data, $at, $rate);
    $s->[$_] ^= $w[$_] for 0 .. $#w;
    permute($s);
  }
  while (1) {
    $out .= pack 'Q<*', @$s[0 .. $rate / 8 - 1];
    return substr($out, 0, $n) if length $out >= $n;
    permute($s);
  }
}
my @Z;
for my $i (0 .. 255) {
  my ($e, $b, $r) = (oct('0b' . reverse sprintf '%08b', $i), 1753, 1);
  while ($e) { $r = $r * $b % $Q if $e & 1; $b = $b * $b % $Q; $e >>= 1; }
  push @Z, $r;
}
sub ntt {
  my $w = $_[0];
  my $m = 0;
  for (my $n = 128; $n; $n >>= 1) {
    for (my $s = 0; $s < 256; $s += 2 * $n) {
      my $z = $Z[++$m];
      for my $j ($s .. $s + $n - 1) {
        my $t = $z * $w->[$j + $n] % $Q;
        $w->[$j + $n] = ($w->[$j] + $Q - $t) % $Q;
        $w->[$j] = ($w->[$j] + $t) % $Q;
      }
    }
  }
  return $w;
}
sub intt {
  my $w = $_[0];
  my $m = 256;
  for (my $n = 1; $n < 256; $n <<= 1) {
    for (my $s = 0; $s < 256; $s += 2 * $n) {
      my $z = $Z[--$m];
      for my $j ($s .. $s + $n - 1) {
        my ($a, $b) = ($w->[$j], $w->[$j + $n]);
        $w->[$j] = ($a + $b) % $Q;
        $w->[$j + $n] = $z * ($b + $Q - $a) % $Q;
      }
    }
  }
  return [map { 8347681 * $_ % $Q } @$w];
}
sub fields {
  my ($data, $bits) = @_;
  my $v = unpack 'b*', $data;
  return map { oct('0b' . reverse substr($v, $bits * $_, $bits)) } 0 .. 255;
}
sub uniform {
  my @b = unpack 'C*', shake(168, $_[0], 1512);
  my @out;
  while (@out < 256) {
    my ($x, $y, $z) = splice @b, 0, 3;
    my $c = $x | $y << 8 | ($z & 127) << 16;
    push @out, $c if $c < $Q;
  }
  return \@out;
}
sub ball {
  my @b = unpack 'C*', shake(136, $_[0], 1024);
  my @signs = split //, unpack 'b64', pack 'C8', splice @b, 0, 8;
  my @c = (0) x 256;
  for my $i (207 .. 255) {
    my $j = shift @b;
    $j = shift @b while $j > $i;
    $c[$i] = $c[$j];
    $c[$j] = shift @signs ? $Q - 1 : 1;
  }
  return \@c;
}
sub hints {
  my @b = unpack 'C*', $_[0];
  my ($at, @h) = (0);
  for my $end (@b[55 .. 60]) {
    return undef if $end < $at || $end > 55 || grep { $b[$_] >= $b[$_ + 1] } $at .. $end - 2;
    push @h, {map { $_ => 1 } @b[$at .. $end - 1]};
    $at = $end;
  }
  return (grep { $_ } @b[$at .. 54]) ? undef : \@h;
}
sub high {
  my ($r, $hint) = @_;
  my $r1 = int(($r + $G2 - 1) / (2 * $G2));
  my $r0 = $r - $r1 * 2 * $G2;
  ($r1, $r0) = (0, $r0 - 1) if $r1 == 16;
  return $hint ? ($r1 + ($r0 > 0 ? 1 : 15)) % 16 : $r1;
}
sub verify {
  my ($key, $msg, $sig) = @_;
  my @z = map { [map { $G1 - $_ } fields(substr($sig, 48 + 640 * $_, 640), 20)] } 0 .. 4;
  my $h = hints(substr($sig, 3248));
  return 0 if !$h || grep { grep { abs($_) >= $G1 - 196 } @$_ } @z;
  my $mu = shake(136, shake(136, $key, 64) . "\0\0" . $msg, 64);
  my $c = ntt(ball(substr($sig, 0, 48)));
  @z = map { ntt([map { $_ < 0 ? $_ + $Q : $_ } @$_]) } @z;
  my $w1 = '';
  for my $r (0 .. 5) {
    my @a = map { uniform(substr($key, 0, 32) . pack('CC', $_, $r)) } 0 .. 4;
    my $t = ntt([map { $_ << 13 } fields(substr($key, 32 + 320 * $r, 320), 10)]);
    my @w;
    for my $i (0 .. 255) {
      my $sum = ($Q - $c->[$i]) * $t->[$i];
      $sum += $a[$_][$i] * $z[$_][$i] for 0 .. 4;
      push @w, $sum % $Q;
    }
    my $w = intt(\@w);
    my @high = map { high($w->[$_], $h->[$r]{$_}) } 0 .. 255;
    $w1 .= pack 'C*', map { $high[2 * $_] | $high[2 * $_ + 1] << 4 } 0 .. 127;
  }
  return shake(136, $mu . $w1, 48) eq substr($sig, 0, 48);
}
sub b64 {
  my ($text, $n) = @_;
  $text =~ s/^\s+|\s+$//g;
  return undef unless $text =~ m{^[A-Za-z0-9+/]+={0,2}$};
  my $raw = decode_base64($text);
  return length($raw) == $n ? $raw : undef;
}
sub slurp { open(my $fh, '<:raw', $_[0]) or exit 1; local $/; my $data = <$fh>; return defined $data ? $data : ''; }
my ($message, $signature, @keys) = @ARGV;
my $msg = slurp($message);
my $sig = b64(slurp($signature), 3309);
exit 1 unless defined $sig;
for my $key (@keys) {
  my $raw = b64($key, 1952);
  exit 0 if defined $raw && verify($raw, $msg, $sig);
}
exit 1;
EOF
  perl "${work}/mldsa65.pl" "$@" 2>/dev/null
}
# A tool is trusted with an algorithm only once it accepts that algorithm's pair, signed by a key that exists for nothing
# else, and refuses the same pair with one bit of the message flipped: one without the algorithm, or one that answers yes
# to everything, is passed over.
SELF_TEST_KEY="ebVWLo/mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ="
SELF_TEST_SIG="OgcVnTSNLFrUJZlxztTh2wI8YM9m0X0IbpAsgHYadsAVzVITv5jPrb6VVBAE5CzJ6UsxQ3rA2MsJwk5gAZszBw=="
SELF_TEST_MLDSA65_KEY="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"
SELF_TEST_MLDSA65_SIG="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"
self_tested() {
  case "$1" in
    ed25519) set -- "$1" "$2" "${work}/self-test.sig" "$SELF_TEST_KEY" ;;
    mldsa65) set -- "$1" "$2" "${work}/self-test.mldsa65.sig" "$SELF_TEST_MLDSA65_KEY" ;;
  esac
  "$1_$2" "${work}/self-test" "$3" "$4" && ! "$1_$2" "${work}/self-test-flipped" "$3" "$4"
}
# Whether `signed_by <algorithm> <file> <signature> <key>...` holds, judged by the first tool here that passes the
# algorithm's self-test: openssl, the installed host (which can only show that it refuses the self-test pair, as it trusts
# release keys alone), python3, then perl. With none, nothing can be checked and nothing is installed.
signed_by() {
  v_algorithm="$1"
  shift
  for tool in openssl host python3 perl; do
    case "$tool" in
      host)
        # Only a host that checks both signatures, for a release that carries both.
        [ -x "$host_bin" ] && [ -f "$1.mldsa65.sig" ] || continue
        case "$("$host_bin" --help 2>/dev/null)" in *SHA256SUMS.txt.mldsa65.sig*) ;; *) continue ;; esac
        verify_host "${work}/self-test" && continue
        verify_host "$1"
        return
        ;;
      *)
        have "$tool" || continue
        # A Mac without the developer tools has only Apple's python3 stand-in, which asks to install them.
        if [ "$tool" = python3 ] && [ "$os" = mac ] && ! xcode-select -p >/dev/null 2>&1; then continue; fi
        self_tested "$v_algorithm" "$tool" || continue
        ;;
    esac
    "${v_algorithm}_$tool" "$@"
    return
  done
  fail "no tool here can check SHA256SUMS.txt's signatures: install python3, perl or openssl 3.5; nothing was installed"
}
printf 'Doriterm release-key self-test\n' >"${work}/self-test"
printf 'Doriterm release-key self-tesT\n' >"${work}/self-test-flipped"
printf '%s\n' "$SELF_TEST_SIG" >"${work}/self-test.sig"
printf '%s\n' "$SELF_TEST_MLDSA65_SIG" >"${work}/self-test.mldsa65.sig"

# The binary and the checksums always come from the same base.
fetch_release() {
  say "downloading ${asset} from $1"
  curl -fsSL --retry 3 -A "doriterm-install ${DORIFACE_INSTALL_UA:-}" -o "${work}/${asset}" "$1/${asset}" &&
    curl -fsSL --retry 3 -A "doriterm-install ${DORIFACE_INSTALL_UA:-}" -o "${work}/SHA256SUMS.txt" "$1/SHA256SUMS.txt"
}
if ! fetch_release "$from"; then
  [ -n "$fallback" ] || fail "could not download ${from}/${asset}"
  say "${from} did not answer; using ${fallback}"
  from="$fallback"
  fetch_release "$from" || fail "could not download ${from}/${asset}"
fi
expected="$(awk -v name="$asset" '{ file = $2; sub(/^\*/, "", file); if (file == name) print $1 }' "${work}/SHA256SUMS.txt")"
[ -n "$expected" ] || fail "SHA256SUMS.txt names no ${asset}"
actual="$(sha256 "${work}/${asset}")"
[ "$expected" = "$actual" ] || fail "${asset} does not match SHA256SUMS.txt (expected ${expected}, got ${actual}); nothing was installed"
# Whether the release named (stamped, or given with --version) is `signed_since <X.Y.Z>` or later, the first with a
# signature; with no such release known yet, none is. A stamped script names its release even with --from (#2297). The latest release from the default base always is. Earlier
# releases do not carry that signature, and a base named with --from and no version names none, so for those the absence
# is only said (#1983).
signed_since() {
  [ -n "$1" ] || return 1
  if [ -z "$version" ]; then
    [ "$from_default" -eq 1 ]
    return
  fi
  printf '%s\n' "${version#v}" | awk -F '[.-]' -v since="$1" '{
    split(since, first, ".")
    for (i = 1; i <= 3; i++) if ($i + 0 != first[i] + 0) exit !($i + 0 > first[i] + 0)
  }'
}
# Fetches SHA256SUMS.txt's signature `fetch_signature <name> <X.Y.Z>`; without it, a release that must carry it installs
# nothing, and any other answers 1.
fetch_signature() {
  curl -fsSL --retry 3 -o "${work}/$1" "${from}/$1" 2>/dev/null && return 0
  rm -f "${work}/$1"
  signed_since "$2" && fail "${version:-the latest release} is signed, but no $1 came with it; nothing was installed"
  return 1
}
refuse_signature() {
  echo "SHA256SUMS.txt is NOT signed by a Doriterm release key"
  fail "SHA256SUMS.txt is not signed by a Doriterm release key; nothing was installed"
}
# Both signatures are checked by this script, against RELEASE_KEYS and RELEASE_MLDSA65_KEYS, with a tool this machine
# already has, so nothing that came with the download judges the download. Either one failing never installs. Releases
# are signed with Ed25519 from v0.1.18 on and with ML-DSA-65 too from MLDSA65_SINCE on (#3404).
sums="${work}/SHA256SUMS.txt"
if fetch_signature SHA256SUMS.txt.sig 0.1.18; then
  hybrid=1
  fetch_signature SHA256SUMS.txt.mldsa65.sig "$MLDSA65_SINCE" || hybrid=0
  # shellcheck disable=SC2086 # base64 keys hold no spaces or glob characters
  signed_by ed25519 "$sums" "$sums.sig" $RELEASE_KEYS || refuse_signature
  if [ "$hybrid" -eq 1 ]; then
    # shellcheck disable=SC2086 # as above
    signed_by mldsa65 "$sums" "$sums.mldsa65.sig" $RELEASE_MLDSA65_KEYS || refuse_signature
  else
    say "this release carries no SHA256SUMS.txt.mldsa65.sig; its Ed25519 signature was checked"
  fi
  echo "SHA256SUMS.txt is signed by a Doriterm release key"
else
  say "this release carries no SHA256SUMS.txt.sig; checked against SHA256SUMS.txt only"
fi
chmod 755 "${work}/${asset}"

mkdir -p "$bin_dir"
# Same directory, then rename: a running service keeps its old binary until the restart below.
cp "${work}/${asset}" "${host_bin}.new"
mv -f "${host_bin}.new" "$host_bin"
say "installed doriface-host at ${host_bin}"

hc_path="$(command -v hc 2>/dev/null || true)"
if [ -z "$hc_path" ] && [ -x "${HOME}/.local/bin/hc" ]; then hc_path="${HOME}/.local/bin/hc"; fi
if [ -z "$hc_path" ]; then
  say "herdr-core (hc) is missing; installing it"
  "$host_bin" --install-hc
  hc_path="${HOME}/.local/bin/hc"
  [ -x "$hc_path" ] || fail "herdr-core did not land at ${hc_path}"
else
  say "using herdr-core at ${hc_path} ($("$hc_path" --version 2>/dev/null || echo 'version unknown'))"
fi

# What this host build offers, read once: an older host lacks the newer commands and options. The Doriterm agent skill
# it carries goes into the agent skill directories found here (#2653); one that cannot be written does not stop this.
host_help="$("$host_bin" --help 2>/dev/null || true)"
case "$host_help" in *"skill install"*) "$host_bin" skill install --state-dir "$state_dir" || say "the agent skill was not installed; install it later with: ${host_bin} skill install" ;; esac
# The headless host's consent line (cli_banner): analytics stay off, and nothing is sent, until this command is run.
telemetry_note() {
  case "$host_help" in *"telemetry enable"*) say "usage analytics are off and nothing is sent until you run: ${host_bin} telemetry enable --state-dir ${state_dir}" ;; esac
}

# The link admits one machine into the mesh, so mesh join reads it from a file only this user can read, never from its
# command line, where other local users can read it while it runs (#1201). The file is gone when the install exits.
join_file() {
  (umask 077 && printf '%s\n' "$join" >"${work}/join")
  printf '%s' "${work}/join"
}

if [ "$service" -eq 0 ] && [ -n "$join" ]; then
  "$host_bin" mesh join --yes --hc "$hc_path" --state-dir "$state_dir" --from-file "$(join_file)"
  say "joined; start the host with: ${host_bin} --hc ${hc_path}"
  telemetry_note
  exit 0
fi
if [ "$service" -eq 0 ]; then
  say "start the host with: ${host_bin} --hc ${hc_path} --state-dir ${state_dir}"
  say "then pair a device with: ${host_bin} pair --state-dir ${state_dir}"
  telemetry_note
  exit 0
fi

# A host older than #1969 has no --auto-update; it is passed only to one that lists it.
update_args=""
case "$host_help" in *--auto-update*) update_args="$auto_update" ;; esac

# The service runs with this shell's PATH and SHELL, so the terminals it opens find the same tools.
service_path="${bin_dir}:$(dirname "$hc_path"):${PATH}"
service_shell="${SHELL:-/bin/sh}"

# A quoted word in a unit: systemd reads % as a specifier (written %%) and unescapes \ and " inside the quotes.
sd() { printf '%s' "$1" | sed -e 's/%/%%/g' -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }
# ExecStart also expands $VAR, so a literal $ is written $$ there; Environment= gives $ no meaning (#834).
sd_exec() { sd "$1" | sed 's/\$/$$/g'; }

if [ "$os" = linux ]; then
  mkdir -p "$unit_dir"
  cat >"$unit" <<EOF
[Unit]
Description=Doriterm host gateway beside herdr-core
After=network-online.target

[Service]
ExecStart="$(sd_exec "$host_bin")" --hc "$(sd_exec "$hc_path")" --state-dir "$(sd_exec "$state_dir")"${update_args:+ --auto-update $update_args}
Environment="PATH=$(sd "$service_path")" "SHELL=$(sd "$service_shell")"
# A core the host starts keeps its folder, where a new terminal that names none would start (#3040).
WorkingDirectory=~
Restart=always
RestartSec=2
# The highest share a user unit can ask for; a negative Nice needs privilege, so none is set.
CPUWeight=10000
IOWeight=10000

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable doriface-host.service >/dev/null
  systemctl --user restart doriface-host.service
  say "doriface-host runs as the systemd user service doriface-host.service (logs: journalctl --user -u doriface-host)"
  # Without linger systemd runs a user's services only while that user is logged in: the host would stop at logout and
  # stay down after a reboot until the next login. A user may turn it on for themself; where the system wants an admin
  # for it, the installer says so and never asks for a password or runs sudo.
  lingers() { [ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" = yes ]; }
  if have loginctl && ! lingers; then
    loginctl --no-ask-password enable-linger "$(id -un)" >/dev/null 2>&1 || true
    if lingers; then
      say "it starts at boot and keeps running after you log out (lingering is now on for $(id -un))"
    else
      say "it stops when you log out and does not start at boot, because lingering could not be turned on here; an admin can turn it on with: sudo loginctl enable-linger $(id -un)"
    fi
  fi
else
  xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
  mkdir -p "${HOME}/Library/LaunchAgents" "${HOME}/Library/Logs"
  cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${SERVICE_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$host_bin")</string>
    <string>--hc</string>
    <string>$(xml "$hc_path")</string>
    <string>--state-dir</string>
    <string>$(xml "$state_dir")</string>$(if [ -n "$update_args" ]; then printf '\n    <string>--auto-update</string>\n    <string>%s</string>' "$update_args"; fi)
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(xml "$service_path")</string>
    <key>SHELL</key><string>$(xml "$service_shell")</string>
  </dict>
  <key>WorkingDirectory</key><string>$(xml "$HOME")</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$(xml "${HOME}/Library/Logs/doriface-host.log")</string>
  <key>StandardErrorPath</key><string>$(xml "${HOME}/Library/Logs/doriface-host.log")</string>
</dict>
</plist>
EOF
  launchctl bootout "gui/$(id -u)/${SERVICE_LABEL}" >/dev/null 2>&1 || true
  # bootout returns before launchd has unloaded the old agent, and bootstrap fails with 5 (EIO) until it has.
  waited=0
  while launchctl print "gui/$(id -u)/${SERVICE_LABEL}" >/dev/null 2>&1; do
    waited=$((waited + 1))
    [ "$waited" -le 100 ] || fail "the old ${SERVICE_LABEL} did not unload within 10 s; see what holds it with: launchctl print gui/$(id -u)/${SERVICE_LABEL}"
    sleep 0.1
  done
  # launchd can still refuse the new agent for a moment after the old one has left `print` (5, EIO), and an agent left
  # booted out keeps this machine off the mesh until someone loads it by hand (#1966): the bootstrap is retried for
  # 10 s, and the install fails, saying how to load it, unless the agent is loaded at the end.
  tries=0
  until launchctl bootstrap "gui/$(id -u)" "$plist" 2>"${work}/bootstrap"; do
    tries=$((tries + 1))
    [ "$tries" -lt 100 ] || fail "launchd did not load ${SERVICE_LABEL} ($(cat "${work}/bootstrap")); load it with: launchctl bootstrap gui/$(id -u) ${plist}"
    sleep 0.1
  done
  launchctl print "gui/$(id -u)/${SERVICE_LABEL}" >/dev/null 2>&1 ||
    fail "${SERVICE_LABEL} is not loaded after its bootstrap; load it with: launchctl bootstrap gui/$(id -u) ${plist}"
  say "doriface-host runs as the LaunchAgent ${SERVICE_LABEL} (logs: ~/Library/Logs/doriface-host.log)"
fi

if [ -n "$join" ]; then
  "$host_bin" mesh join --wait-host 60 --yes --state-dir "$state_dir" --from-file "$(join_file)"
  say "this machine joined the mesh; its terminals show in the app under its name"
elif [ "$pair" -eq 1 ]; then
  echo
  if [ -n "$web_origin" ]; then
    "$host_bin" pair --wait-host 60 --state-dir "$state_dir" --web-origin "$web_origin"
  else
    "$host_bin" pair --wait-host 60 --state-dir "$state_dir"
  fi
  echo
  say "pair another device later with: ${host_bin} pair --state-dir ${state_dir}"
fi
telemetry_note
