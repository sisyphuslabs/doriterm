# Remote GUI apps

An app launched inside a one-shot `box.exec` can die when that command ends, because exec cleanup
ends the processes it owns; LaunchServices can also hand the app off so that it stays. Rely on
neither: launch a long-lived app in a persistent terminal with `box.spawn`.

For macOS, `open -W` keeps the launcher waiting until the app quits. Run this only in an agreed
screen-use slot, after checking the frontmost app and that Calculator is not already running.
`box` below is the chosen machine handle. Do not quit an app someone else started.

```js
const frontmost = 'tell application "System Events" to get bundle identifier of first application process whose frontmost is true'
const running = 'tell application "System Events" to exists (application processes whose bundle identifier is "com.apple.calculator")'
for (const source of [frontmost, running]) {
  const before = await box.exec(["osascript", "-e", source])
  if (before.exitCode !== 0 || before.timedOut || before.truncated) throw new Error("Probe failed")
  console.log(before.stdout)
  if (source === running && JSON.parse(before.stdout) !== false) throw new Error("Calculator is not ours")
}
const term = await box.spawn(["open", "-W", "-a", "Calculator"], { name: "gui-example" })
try {
  console.log((await term.get()).state) // live, independently of the launch call
  console.log(await box.exec(["osascript", "-e", running]))
  console.log(await box.exec(["osascript", "-e", 'tell application id "com.apple.calculator" to activate']))
  // Do the guarded input example below here, if needed.
} finally {
  const quit = await box.exec(["osascript", "-e", 'tell application id "com.apple.calculator" to quit'])
  if (quit.exitCode !== 0 || quit.timedOut || quit.truncated) throw new Error("Quit failed")
  console.log(await term.wait({ timeoutSeconds: 10 }))
  await term.close()
}
```

Before **every click or keystroke**, freshly check the frontmost app's identity, not just its
presence in the process list or a previous screenshot. An exited target can leave another app
under the same coordinates. On mismatch, send nothing; investigate or re-open your target,
then check again. Check again after an app switch, dialog or wait. Focus checks reduce risk but
cannot lock focus against a concurrent user; stop if the person resumes using the screen.

This SDK example checks immediately before typing a harmless `1` into Calculator, in the same
remote command. Use a bundle id rather than the localized name (Calculator was `계산기` in the
real run). Place it inside the `try` above while your Calculator is open:

```js
const guarded = `tell application "System Events"
  set actual to bundle identifier of first application process whose frontmost is true
  if actual is not "com.apple.calculator" then error "REFUSED: frontmost=" & actual
  keystroke "1"
  return "typed 1 into " & actual
end tell`
const input = await box.exec(["osascript", "-e", guarded])
console.log(input)
if (input.exitCode !== 0 || input.timedOut || input.truncated) throw new Error("Input not confirmed")
```

If macOS requests Accessibility, Automation or Keychain approval, stop and ask the owner;
do not dismiss the prompt or bypass it.

