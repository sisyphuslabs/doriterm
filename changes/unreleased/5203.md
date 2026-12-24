### Before you update

- In the agent SDK, a call refuses an option it does not know, with the kind `usage`. A misspelled one used to be
  ignored. (#4851, #4866, #5013)
- In the agent SDK, `dt.sessions.restore` and `dismiss` need the person's own words in `asked` for a terminal the
  person opened. (#5064)
- On the agent skill's command line, `sessions restore` and `machines exec` exit 1 when they failed on any session or
  machine, and reading a file that is not UTF-8 text exits 2, not 1. (#5022, #5041, #5083)
- In the agent SDK, some errors have another `kind`: `wrong_state` for a message the terminal refused,
  `outcome_unknown` for a `dt.bunshin` command that may have run, and `usage` for reading a file that is not UTF-8
  text. (#4831, #4939, #5083)
- In the agent SDK, `box.git.discard` keeps everything in `saved` itself, files git did not track yet included. A
  script that restores them from `<saved>^3` must use `<saved>`. (#4821)

### Reliability

- In the agent SDK, `files.glob` no longer misses files beside a large subfolder or in a linked one, and `files.grep`
  returns its matches with a `skipped` list instead of failing over one unreadable folder. (#4980)
- In the agent SDK, `files.readBytes` reports a file that was replaced while it was read, instead of returning a mix
  of the old and the new one. (#4981)
- In the agent SDK, following a command's output no longer garbles Korean and other multibyte text, and very long
  typed text arrives undamaged. (#4982)
- In the agent skill, a message to a waiting agent no longer makes the documented loop interrupt its worker, and the
  job examples close only the jobs the run started. (#4992)
- In the agent SDK, a mesh revoke preview shows the host's warnings, leaving a mesh while the others are offline
  reports the result instead of a timeout, and a misspelled `dryRun` no longer enrolls a machine. (#4994)
- In the agent SDK, a command that finished while the machine's disk was full is reported with its result instead of
  hanging, and a failed large write no longer leaves a hidden partial file. (#4996)
- In the agent SDK, a command whose terminal was closed from outside keeps the output it had printed. (#4997)
- In the agent SDK, `dt.events()` always yields a `snapshot` after `missed`, and a script that ran one long
  synchronous command keeps its event stream. (#5006)
- In the agent SDK, `dt.browser.stream()` no longer keeps a script alive for minutes, and a failed
  `dt.browser.connect()` gives the pane back. (#5007)
- In the agent skill's MCP server, `mesh_invite` works with a scope, `mesh_member` exists, and `viewer_select` with
  only one line is refused. (#5010)
- In the agent SDK, bunshin commands may run longer than an hour, an argv runs its own program instead of a shell
  builtin, and one interrupted message no longer blocks its topic. (#5012)
- In the agent SDK, `box.stats()` still reports load and memory when `docker` or `omo` hangs for good, and a stream
  that times out no longer keeps the script alive. (#5024)
- In the agent SDK, writing the same large content to several files on one `dt.bunshin` machine at once works. All but
  one of the writes used to fail. (#4989)
- In the agent SDK, updating the skill while a script runs no longer breaks `dt.bunshin` on the next new machine, and
  an update that does not touch the remote program no longer reinstalls it. (#4987)
- In the agent SDK, a long-running `dt.bunshin` client keeps working after a newer SDK version cleaned up the code it
  had installed on a machine. Every command there used to fail until the client restarted. (#4986)
- In the agent SDK, 16 `dt.bunshin` commands at once on one machine all run. More than 8 used to fail. (#4988)
- In the agent SDK, `dt.host.status()` reads the relay state from the log of the service that is installed on Linux,
  and says when the host is running but does not answer. (#5002, #5003)
- In the agent SDK, enrolling a machine no longer leaves a temporary entry in the machine list without saying so when
  the connection to hc drops. (#5000)
- In the agent SDK, `dt.mesh.status()` and `dt.mesh.enroll()` report the host's own reason when its mesh state cannot be
  read. (#5074, #5001)
- In the agent SDK, enrolling two machines at once works: each waits for the other's invite to be used. (#4998)
- In the agent SDK, `wait({ until })` and `status()` of a `dt.bunshin` command return all of its output. Output from
  more than 10 seconds before the end used to be missing. (#5014)
- In the agent SDK, a script that listens to `dt.bunshin.events()` keeps running when one machine stops or has no Bun.
  The failure is shown as a warning; it used to end the script. (#5016)
- The agent SDK starts about a quarter faster: `dt.bunshin` loads when a script first uses it. (#5017)
- In the agent SDK, a script that listened to `dt.bunshin.events()` ends as soon as it closes, and any number of
  listeners use one exec slot per machine. It used to stay up to 25 seconds, and 16 listeners blocked every command
  there. (#5015)
- In the agent skill, cancelling an MCP call ends its command, flags take the plain values their help shows, and
  `machines exec` exits 1 when it failed or did not run on every machine. (#5020, #5021, #5022)
- The agent skill gives a new agent its first task at launch, so it is no longer lost while the agent boots, and
  fifteen more SDK calls refuse a misspelled option. (#5013)
- In the agent SDK, two undos at once take back two changes, undoing a hide never shows a terminal twice, and `beside`
  works with a pane on another machine. (#5018)
- In the agent SDK, a `dt.bunshin` command with a limit above 600 seconds that has run is never reported as safe to
  retry. On a busy machine it was, so it could run twice. (#5032)
- In the agent SDK, a `dt.bunshin` step refused by a busy machine can be driven again at once, and a full disk
  neither turns finished work into a failure nor ends the program that runs the steps. (#5033)
- In the agent SDK, a `dt.bunshin` command without a time limit is waited for until the machine ends it. The caller
  used to give up after an hour. (#5034)
- In the agent SDK, `dt.bunshin.events()` names the right machine after two machines swapped names. (#5035)
- In the agent SDK, one call from an older version no longer moves a machine's `dt.bunshin` worker back to old code.
  (#5036)
- In the agent SDK, `status()` after `kill()` of a `dt.bunshin` command keeps the last output on a machine without
  Bun. (#5037)
- In the agent SDK, `dt.host.status()` still answers when the machine is busy or has no `journalctl`. (#5038)
- In the agent SDK, enrolling two machines at once never returns the other one, and a Mac whose `python3` cannot run
  can be enrolled. (#5039)
- In the agent SDK, `mesh.previewRevoke()` takes a hostId that another member has as its name. (#5040)
- In the agent skill's command line, `sessions restore` exits 1 when a session was not restored, and `--pick` says
  when a field does not exist. (#5041)
- In the agent SDK, writing to a browser pane that the person closed fails at once. It used to hang, or to report a
  half-sent message as sent. (#5057)
- In the agent SDK, a keyed `term.send` with a wrong argument can be corrected and sent again with the same key.
  (#5058)
- In the agent SDK, two `term.remove()` calls at once on one terminal both succeed. (#5059)
- In the agent SDK, `dt.files` calls keep the folder you last had open on each machine, and `dt.files.reveal()` always
  shows its file. (#5060)
- In the agent SDK, opening a pane in a space whose name two spaces share is refused. It used to pick the first one.
  (#5061)
- In the agent SDK, `dt.sessions.restore` and `dismiss` act on a terminal you opened yourself only when the agent
  passes your own words asking for it. (#5064)
- In the agent SDK, `dt.browser.stream()` waits until the person leaves the pane, wherever the script runs. (#5066)
- In the agent SDK, `dt.sessions.restore` starts a stopped xonsh, elvish, ion, PowerShell or cmd again, as the app
  does. (#5067)
- In the agent SDK, `dt.browser.connect` refuses a misspelled option instead of ignoring it. (#5068)
- In the agent skill, the checkout example no longer says that an existing file is missing. (#5069)
- In the agent SDK, killing a `dt.bunshin` command twice on a machine without Bun keeps its output. (#5079)
- In the agent SDK, `files.readBytes` and `files.fetch` answer `file_changed` for a small file that was rewritten at
  the same size while it was read, as they do for a large one. (#5081)
- In the agent SDK, `machines.fanout({ timeoutSeconds })` and a browser's `focusWaitMs` and `answerMs` no longer end
  at once when they are longer than 24.8 days. (#5082)
- In the agent SDK, `files.read` in a `dt.bunshin` task refuses a file that is not text (`usage` / `not_text`) instead
  of returning changed characters, `dt.bunshin` reads and edits keep a file's byte order mark, and `dt.machines`
  answers the same refusal with `kind` `usage` and names `files.readBytes`. (#5083)
- In the agent SDK, enrolling two machines one after the other no longer fails with `ambiguous` when this host misses
  one status read in between. (#5087)
- In the agent SDK, `workspace.show` refuses a terminal that has ended, `viewer.scrollTo` refuses a position that is
  not finite, and the Files calls accept a path with a doubled slash after the folder. (#5088)
- In the agent SDK, agents that change the window at the same moment all succeed. With 16 of them, most used to fail
  with `conflict`. (#5101)
- In the agent SDK, `palette.run` opens in the `space` it is given, `host.status()` answers also when the host's log
  cannot be read, and an unknown `side` of a split is refused. (#5113)
- In the agent SDK, `sessions.restore` with the same session named twice starts its program once, and
  `sessions.dismiss` of a record that is already gone counts as done. (#5117)
- In the agent SDK, `sessions.restore` starts a stopped session once: while it runs again, or another caller is
  starting it, the row says so (`already_restored`) and names the terminal. (#5132)
- In the agent SDK, `agents.waiting({ on })` with a machine named twice lists each waiting agent once. (#5133)
- In the agent SDK, `files.glob` and `files.grep` on a `dt.bunshin` machine take a `limit` above 10,000, as
  `dt.machines` does, and a limit that is no count is `usage`. (#5134)
- In the agent SDK, two `git.show` calls at the same moment leave the diff pane and the Changes list on the same file.
  (#5136)
- In the agent SDK, a host file or organize config that cannot be read is the error `file_unreadable` with its path,
  and refused window calls name the right machine and value. (#5137)
- In the agent SDK, reading a file above 10 MiB in a `dt.bunshin` task says that a task reads at most 10 MiB and how
  to read it instead. (#5142)
- In the agent SDK, `git.show` and `panes.open` leave a diff pane beside the person's own terminal alone without their
  words, and a page shown through another machine is not taken for the local page. (#5155)
- In the agent SDK, a host file in a folder that cannot be entered is the error `file_unreadable`, not an empty
  answer. (#5156)
- `dt.sessions.list()` names a stopped session without terminal control sequences, as the app does (#5170)
- The skill no longer says that the app marks the lines `dt.viewer.select` keeps; `gotoLine` and `find` show a person
  where to look (#5171)
- In the agent SDK, `workspace.undo()` takes back a pane change made on the person's words, and `asked` must hold
  words (#5174)
