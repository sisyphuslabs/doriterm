#!/bin/bash
# What does this Mac allow for a page in an ordinary Safari window: reading it through Apple events, and a person's keys?
set -u
mkdir -p shots
csrutil status
sw_vers -productVersion
sqlite3 -separator ' ' "$HOME/Library/Application Support/com.apple.TCC/TCC.db" "select service, client, auth_value, indirect_object_identifier from access" 2>&1 | head -20
sudo sqlite3 -separator ' ' "/Library/Application Support/com.apple.TCC/TCC.db" "select service, client, auth_value from access" 2>&1 | head -20
cat > "$RUNNER_TEMP/page.html" <<'HTML'
<!doctype html><title>probe</title><textarea id="t" autofocus></textarea><script>
let worst = { timer: 0, frame: 0 }, drawn = performance.now();
const tick = () => { const at = performance.now(); setTimeout(() => { worst.timer = Math.max(worst.timer, Math.round(performance.now() - at - 8)); tick(); }, 8); };
const draw = () => { const now = performance.now(); worst.frame = Math.max(worst.frame, Math.round(now - drawn)); drawn = now; requestAnimationFrame(draw); };
tick(); requestAnimationFrame(draw);
</script>
HTML
cd "$RUNNER_TEMP" && (python3 -m http.server 8099 --bind 127.0.0.1 > /dev/null 2>&1 &)
cd - > /dev/null
sleep 1
for key in IncludeDevelopMenu AllowJavaScriptFromAppleEvents; do
  defaults write com.apple.Safari "$key" -bool true 2>&1 | head -2
  defaults read com.apple.Safari "$key" 2>&1 | head -1
done
limit() { perl -e 'alarm shift; exec @ARGV' "$@"; }
js() { limit 20 osascript -e 'on run argv' -e 'tell application "Safari" to do JavaScript (item 1 of argv) in document 1' -e 'end run' "$1" 2>&1; }
echo "== open"
limit 60 osascript -e 'tell application "Safari"' -e 'activate' -e 'make new document with properties {URL:"http://127.0.0.1:8099/page.html"}' -e 'end tell' 2>&1
sleep 5
screencapture -x shots/probe-1.png
echo "== read"
js 'document.title + " " + document.visibilityState + " " + document.hasFocus()'
js 'document.getElementById("t").focus(); document.activeElement.id'
echo "== keys"
limit 60 osascript -e 'tell application "Safari" to activate' -e 'tell application "System Events"' -e 'repeat with one in characters of "echo typed as a person does; touch /tmp/a_file-1 && ls"' -e 'keystroke one' -e 'delay 0.03' -e 'end repeat' -e 'key code 36' -e 'end tell' 2>&1
sleep 1
js 'JSON.stringify({ typed: document.getElementById("t").value, worst })'
echo "== paste"
printf 'pasted line one\npasted line two' | pbcopy
limit 20 osascript -e 'tell application "System Events" to keystroke "v" using command down' 2>&1
sleep 1
js 'JSON.stringify({ typed: document.getElementById("t").value, worst })'
screencapture -x shots/probe-2.png
limit 20 osascript -e 'tell application "System Events" to get name of every window of process "Safari"' 2>&1
limit 20 osascript -e 'tell application "System Events" to get name of first process whose frontmost is true' 2>&1
echo "PROBE DONE"
