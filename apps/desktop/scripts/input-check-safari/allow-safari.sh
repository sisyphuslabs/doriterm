#!/bin/bash
# Lets this program read an ordinary Safari window: answers the question macOS asks for that, on its own dialog. Only on a
# machine GitHub made for this job.
set -eu
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "this changes the computer's own settings"; exit 1; }
defaults write com.apple.Safari IncludeDevelopMenu -bool true
defaults write com.apple.Safari AllowJavaScriptFromAppleEvents -bool true
mkdir -p shots
open -a Safari
sleep 3
osascript -e 'tell application "Safari" to get name of every window' > "$RUNNER_TEMP/asked.txt" 2>&1 &
asking=$!
sleep 4
screencapture -x shots/allow-question.png
if kill -0 "$asking" 2> /dev/null; then
  dialog='tell application "System Events" to tell process "UserNotificationCenter"'
  question=$(osascript -e "$dialog to get value of every static text of window 1")
  echo "macOS asks: $question"
  case "$question" in
    *"access to control"*Safari*) osascript -e "$dialog to click button \"Allow\" of window 1" ;;
    *) echo "this is another question: not answered"; exit 1 ;;
  esac
fi
wait "$asking" || { cat "$RUNNER_TEMP/asked.txt"; echo "Safari may not be read"; exit 1; }
cat "$RUNNER_TEMP/asked.txt"
screencapture -x shots/allowed.png
