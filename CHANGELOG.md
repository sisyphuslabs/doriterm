# Changelog

## Unreleased

## v0.1.198 - 2027-01-02

### Terminal

- A file path in the terminal opens when Korean is written right behind it, and a web address when a particle is, as in
  `/tmp/report.md에도`. Files with Korean names still open. (#5919)
- Without a graphics card, scrolling is no longer slower while text is selected. (#5928)

### Known issues

- A command typed right after Ctrl+C can still join an older line after a break in the connection, when this app or the computer the terminal runs on has a version before v0.1.186. It can also happen to a command typed while a paste of more than 16 KB or a file is still on its way. Windows was tested on a server system, not on a person's own PC. Check the line before you type on. (#5328)
- "Type on" (F8) after such a break sends nothing by itself: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command by separate calls is not covered: the command can join an older line. (#5328)
- In Git Bash on Windows, when the computer the terminal runs on has a version before v0.1.194, a letter can now and then land a few places too early if many are sent at once, for example when a short break of the connection ends. Update that computer. Until then, check the line before you press Enter, and if you pressed Enter during the break, check what ran. (#5837)
- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When two windows of different sizes use the same terminal, such as a phone and a desktop, a few lines just above the screen can be missing in the wider window after you switch to the other one. In tests on Linux this happened in about 1 of 40 switches on a busy computer and 1 of 200 on a calm one. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- On Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints: in Git Bash now and then its first letter, in PowerShell very rarely all of it. Check the line before you press Enter. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.188. It can still happen when that computer runs Windows, when it uses OpenSSH older than 8.0, or when your SSH settings for the machine name a proxy, a shared connection, network settings or CheckHostIP yes, or take more than 5 seconds to read. In all these cases Doriterm says that typed input may still run later, but cannot stop it. A Mac was not checked with SSH: input typed up to about 12 seconds before the connection comes back may still run there. When that Mac has v0.1.189, Doriterm says that typed input may still run later. With v0.1.188, it says that the input may not have arrived. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

- On a phone, when you open a terminal that is also open on a computer while omo is writing, lines of its answer can stand twice further up in the terminal's history. With an app version before v0.1.195, pieces of its old input line can stay there, too. What is on the screen now is right. The cause is in omo and is being worked on. (#5902)

## v0.1.197 - 2027-01-02

### Phone

- On a phone that shows a computer's wider terminal, a pinch now makes the letters larger, and a finger moves the view
  sideways to read the rest. Two quick taps with two fingers show the whole width again. Before, the pinch changed
  nothing to see and left the phone's own text size too large. Thanks to @Akarshkushwaha. (#5816)

### Web

- Doriterm starts again in Chrome and Edge 120 and 121 and in Firefox 124 to 126. It stopped with "Doriterm stopped
  drawing". (#5925)
- In Safari 17.4 to 17.6, Chrome 120 to 125, and Firefox 124 and 125, a click on a link in a terminal opens it again.
  (#5925)
- Chrome and Edge 119 and Firefox 121 to 123 are no longer supported, and say to update the browser. (#5925)

### Known issues

- A command typed right after Ctrl+C can still join an older line after a break in the connection, when this app or the computer the terminal runs on has a version before v0.1.186. It can also happen to a command typed while a paste of more than 16 KB or a file is still on its way. Windows was tested on a server system, not on a person's own PC. Check the line before you type on. (#5328)
- "Type on" (F8) after such a break sends nothing by itself: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command by separate calls is not covered: the command can join an older line. (#5328)
- In Git Bash on Windows, when the computer the terminal runs on has a version before v0.1.194, a letter can now and then land a few places too early if many are sent at once, for example when a short break of the connection ends. Update that computer. Until then, check the line before you press Enter, and if you pressed Enter during the break, check what ran. (#5837)
- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When two windows of different sizes use the same terminal, such as a phone and a desktop, a few lines just above the screen can be missing in the wider window after you switch to the other one. In tests on Linux this happened in about 1 of 40 switches on a busy computer and 1 of 200 on a calm one. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- On Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints: in Git Bash now and then its first letter, in PowerShell very rarely all of it. Check the line before you press Enter. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.188. It can still happen when that computer runs Windows, when it uses OpenSSH older than 8.0, or when your SSH settings for the machine name a proxy, a shared connection, network settings or CheckHostIP yes, or take more than 5 seconds to read. In all these cases Doriterm says that typed input may still run later, but cannot stop it. A Mac was not checked with SSH: input typed up to about 12 seconds before the connection comes back may still run there. When that Mac has v0.1.189, Doriterm says that typed input may still run later. With v0.1.188, it says that the input may not have arrived. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

- On a phone, when you open a terminal that is also open on a computer while omo is writing, lines of its answer can stand twice further up in the terminal's history. With an app version before v0.1.195, pieces of its old input line can stay there, too. What is on the screen now is right. The cause is in omo and is being worked on. (#5902)

## v0.1.196 - 2027-01-02

### Workspace

- A split shows its new pane at once, in the tab you split, also while the computer's disk is busy. It could take seconds
  before, and after five of them the terminal landed in a new space of its own. (#5817, #5906)

### Known issues

- A command typed right after Ctrl+C can still join an older line after a break in the connection, when this app or the computer the terminal runs on has a version before v0.1.186. It can also happen to a command typed while a paste of more than 16 KB or a file is still on its way. Windows was tested on a server system, not on a person's own PC. Check the line before you type on. (#5328)
- "Type on" (F8) after such a break sends nothing by itself: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command by separate calls is not covered: the command can join an older line. (#5328)
- In Git Bash on Windows, when the computer the terminal runs on has a version before v0.1.194, a letter can now and then land a few places too early if many are sent at once, for example when a short break of the connection ends. Update that computer. Until then, check the line before you press Enter, and if you pressed Enter during the break, check what ran. (#5837)
- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When two windows of different sizes use the same terminal, such as a phone and a desktop, a few lines just above the screen can be missing in the wider window after you switch to the other one. In tests on Linux this happened in about 1 of 40 switches on a busy computer and 1 of 200 on a calm one. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- On Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints: in Git Bash now and then its first letter, in PowerShell very rarely all of it. Check the line before you press Enter. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.188. It can still happen when that computer runs Windows, when it uses OpenSSH older than 8.0, or when your SSH settings for the machine name a proxy, a shared connection, network settings or CheckHostIP yes, or take more than 5 seconds to read. In all these cases Doriterm says that typed input may still run later, but cannot stop it. A Mac was not checked with SSH: input typed up to about 12 seconds before the connection comes back may still run there. When that Mac has v0.1.189, Doriterm says that typed input may still run later. With v0.1.188, it says that the input may not have arrived. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

- On a phone, when you open a terminal that is also open on a computer while omo is writing, lines of its answer can stand twice further up in the terminal's history. With an app version before v0.1.195, pieces of its old input line can stay there, too. What is on the screen now is right. The cause is in omo and is being worked on. (#5902)

## v0.1.195 - 2027-01-02

### Workspace

- Dragging the line between two terminals no longer makes the app redraw a whole terminal's styles now and then. (#5100)

### Phone

- The row of keys under a terminal has Shift+Tab (`⇧tab`) from the start, right after `tab`: coding agents change their effort
  and mode with it. A row you arranged yourself stays as it is. (#5901)
- When the keyboard slides up or the browser's bar moves, the program in the terminal now hears only the size it ends at, not
  every step. Agents such as omo leave fewer pieces of an older screen in the history. (#5902)

### Web and phone

- The workspace is no longer drawn again when a computer writes branch facts without news, such as a folder on its
  default branch with nothing to commit. (#5332)

### Known issues

- A command typed right after Ctrl+C can still join an older line after a break in the connection, when this app or the computer the terminal runs on has a version before v0.1.186. It can also happen to a command typed while a paste of more than 16 KB or a file is still on its way. Windows was tested on a server system, not on a person's own PC. Check the line before you type on. (#5328)
- "Type on" (F8) after such a break sends nothing by itself: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command by separate calls is not covered: the command can join an older line. (#5328)
- In Git Bash on Windows, when the computer the terminal runs on has a version before v0.1.194, a letter can now and then land a few places too early if many are sent at once, for example when a short break of the connection ends. Update that computer. Until then, check the line before you press Enter, and if you pressed Enter during the break, check what ran. (#5837)
- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When two windows of different sizes use the same terminal, such as a phone and a desktop, a few lines just above the screen can be missing in the wider window after you switch to the other one. In tests on Linux this happened in about 1 of 40 switches on a busy computer and 1 of 200 on a calm one. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- On Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints: in Git Bash now and then its first letter, in PowerShell very rarely all of it. Check the line before you press Enter. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.188. It can still happen when that computer runs Windows, when it uses OpenSSH older than 8.0, or when your SSH settings for the machine name a proxy, a shared connection, network settings or CheckHostIP yes, or take more than 5 seconds to read. In all these cases Doriterm says that typed input may still run later, but cannot stop it. A Mac was not checked with SSH: input typed up to about 12 seconds before the connection comes back may still run there. When that Mac has v0.1.189, Doriterm says that typed input may still run later. With v0.1.188, it says that the input may not have arrived. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

- On a phone, when you open a terminal that is also open on a computer while omo is writing, lines of its answer can stand twice further up in the terminal's history. With an app version before v0.1.195, pieces of its old input line can stay there, too. What is on the screen now is right. The cause is in omo and is being worked on. (#5902)

## v0.1.194 - 2027-01-02

### Terminal

- Copying selected text with Cmd+C or Ctrl+C also works while a Korean keyboard is active, and when the app is opened over plain HTTP. (#5279)
- Text that a program such as Neovim or tmux copies for several clipboards at once is copied as well. (#5279)
- Zooming with two fingers no longer closes the keyboard while you type. (#5279)
- Before a very large paste, the question shows its beginning and how much more there is; all of it is pasted. Thanks to @jidohyun. (#5279)
- In Git Bash on Windows, what you type while Doriterm stands still for a moment no longer arrives with a letter in the wrong place. (#5867)

### Workspace

- The terminal that leads your other agents, the one Dori labels `dori.role=lead`, now reads "Lead" beside its name in the sidebar, its tab, its pane header, the command palette and the phone's lists. Typing "lead" in the palette or the sidebar's search finds it. (#5876)
- The status bar, and a line over the phone's tab bar, say which machine and space the lead is in wherever you are, and a press opens it. Its space, and its machine when folded, carry the badge too. Thanks to @orientpine. (#5876)

### Machine mesh

- When the line to another computer comes back, its terminals no longer start anew now and then although they were still there. On a slow line that was a wait for the terminal. (#5885)

### Reliability

- What this browser saves, such as your settings, is read and written again after Safari has closed its storage. (#5279)
- After the computer wakes up, a connection that was being restored starts again at once. Thanks to @jidohyun. (#5279)

### Files

- In a PDF, you can select text and copy it. (#5278)
- A PDF needs far less memory: only the pages near the ones you see are drawn. (#5278)
- A Markdown file keeps its highlighted code, Copy buttons and images after a reconnect, and one that can't be rendered says so instead of loading forever. Thanks to @jidohyun. (#5278)

### Host

- A command that can't reach a running host says why. Before, it said that the host was not running, and `pair --auto` then made an invite without it. A host that is only busy is no longer taken for a stopped one when a second one starts. (#5729)

### Known issues

- A command typed right after Ctrl+C can still join an older line after a break in the connection, when this app or the computer the terminal runs on has a version before v0.1.186. It can also happen to a command typed while a paste of more than 16 KB or a file is still on its way. Windows was tested on a server system, not on a person's own PC. Check the line before you type on. (#5328)
- "Type on" (F8) after such a break sends nothing by itself: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command by separate calls is not covered: the command can join an older line. (#5328)
- In Git Bash on Windows, when the computer the terminal runs on has a version before v0.1.194, a letter can now and then land a few places too early if many are sent at once, for example when a short break of the connection ends. Update that computer. Until then, check the line before you press Enter, and if you pressed Enter during the break, check what ran. (#5837)
- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When two windows of different sizes use the same terminal, such as a phone and a desktop, a few lines just above the screen can be missing in the wider window after you switch to the other one. In tests on Linux this happened in about 1 of 40 switches on a busy computer and 1 of 200 on a calm one. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- On Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints: in Git Bash now and then its first letter, in PowerShell very rarely all of it. Check the line before you press Enter. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.188. It can still happen when that computer runs Windows, when it uses OpenSSH older than 8.0, or when your SSH settings for the machine name a proxy, a shared connection, network settings or CheckHostIP yes, or take more than 5 seconds to read. In all these cases Doriterm says that typed input may still run later, but cannot stop it. A Mac was not checked with SSH: input typed up to about 12 seconds before the connection comes back may still run there. When that Mac has v0.1.189, Doriterm says that typed input may still run later. With v0.1.188, it says that the input may not have arrived. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.193 - 2027-01-02

### Terminal

- On a phone, or in a terminal on another machine, the app now checks at once that an Enter arrived, not up to a second later. A command that ran just before the connection was lost is reported far less often as "Typed input may not have arrived". It still is when the connection ends before the check is answered. Thanks to @Akarshkushwaha. (#5569)
- On Windows and Linux, a trackpad scrolls a full-screen program that uses the mouse as far as your fingers move, instead of many times too far. Thanks to @DevNewbie1826. (#5869)

### Workspace

- A connected computer's branch and changes are shown as soon as that computer reports them, instead of asking it every five seconds. Computers with an older version, and any computer whose last read failed, are still asked every five seconds. Thanks to @chanatunbuilds. (#5821)

### Phone

- When the foreground program reports an empty directory, the phone's session sheet and approval prompt now show the terminal's own directory instead of none. Thanks to @chanatunbuilds. (#5796)

### Windows

- When the host refuses its state folder as unsafe, the message now also names an example folder to set in DORIFACE_HOST_STATE_DIR: `C:\Users\<you>\doriface-host`. Thanks to @chanatunbuilds. (#5788)

### Reliability

- A terminal or relay session that stays open for a long time no longer holds a little more memory with every piece of output. Thanks to @jidohyun. (#5269)

### Known issues

- A command typed right after Ctrl+C can still join an older line after a break in the connection, when this app or the computer the terminal runs on has a version before v0.1.186. It can also happen to a command typed while a paste of more than 16 KB or a file is still on its way. Windows was tested on a server system, not on a person's own PC. Check the line before you type on. (#5328)
- "Type on" (F8) after such a break sends nothing by itself: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command by separate calls is not covered: the command can join an older line. (#5328)
- In Git Bash on Windows, a letter can now and then land a few places too early when many are sent at once, for example when a short break of the connection ends. Check the line before you press Enter, and if you pressed Enter during the break, check what ran. (#5837)
- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When two windows of different sizes use the same terminal, such as a phone and a desktop, a few lines just above the screen can be missing in the wider window after you switch to the other one. In tests on Linux this happened in about 1 of 40 switches on a busy computer and 1 of 200 on a calm one. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- On Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints: in Git Bash now and then its first letter, in PowerShell very rarely all of it. Check the line before you press Enter. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.188. It can still happen when that computer runs Windows, when it uses OpenSSH older than 8.0, or when your SSH settings for the machine name a proxy, a shared connection, network settings or CheckHostIP yes, or take more than 5 seconds to read. In all these cases Doriterm says that typed input may still run later, but cannot stop it. A Mac was not checked with SSH: input typed up to about 12 seconds before the connection comes back may still run there. When that Mac has v0.1.189, Doriterm says that typed input may still run later. With v0.1.188, it says that the input may not have arrived. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.192 - 2027-01-01

### Machine mesh

- A restarted computer shows its other computers again within seconds in most cases; before, it usually took a minute with nine computers. (#5764)

### Known issues

- A command typed right after Ctrl+C can still join an older line after a break in the connection, when this app or the computer the terminal runs on has a version before v0.1.186. It can also happen to a command typed while a paste of more than 16 KB or a file is still on its way. Windows was tested on a server system, not on a person's own PC. Check the line before you type on. (#5328)
- "Type on" (F8) after such a break sends nothing by itself: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command by separate calls is not covered: the command can join an older line. (#5328)
- In Git Bash on Windows, a letter can now and then land a few places too early when many are sent at once, for example when a short break of the connection ends. Check the line before you press Enter, and if you pressed Enter during the break, check what ran. (#5837)
- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When two windows of different sizes use the same terminal, such as a phone and a desktop, a few lines just above the screen can be missing in the wider window after you switch to the other one. In tests on Linux this happened in about 1 of 40 switches on a busy computer and 1 of 200 on a calm one. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- On Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints: in Git Bash now and then its first letter, in PowerShell very rarely all of it. Check the line before you press Enter. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.188. It can still happen when that computer runs Windows, when it uses OpenSSH older than 8.0, or when your SSH settings for the machine name a proxy, a shared connection, network settings or CheckHostIP yes, or take more than 5 seconds to read. In all these cases Doriterm says that typed input may still run later, but cannot stop it. A Mac was not checked with SSH: input typed up to about 12 seconds before the connection comes back may still run there. When that Mac has v0.1.189, Doriterm says that typed input may still run later. With v0.1.188, it says that the input may not have arrived. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.191 - 2027-01-01

### Terminal

- In a list that a program draws and that follows its newest rows, you can use the scroll bar to look at
  earlier ones. Before, the list jumped back to its end at once. (#5847)
- When a connection keeps breaking and you type meanwhile, Doriterm tries to connect again within 5 seconds, so what you
  typed can still be sent. Before, it could wait so long that your input was dropped. (#5849)

### Known issues

- A command typed right after Ctrl+C can still join an older line after a break in the connection, when this app or the computer the terminal runs on has a version before v0.1.186. It can also happen to a command typed while a paste of more than 16 KB or a file is still on its way. Windows was tested on a server system, not on a person's own PC. Check the line before you type on. (#5328)
- "Type on" (F8) after such a break sends nothing by itself: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command by separate calls is not covered: the command can join an older line. (#5328)
- In Git Bash on Windows, a letter can now and then land a few places too early when many are sent at once, for example when a short break of the connection ends. Check the line before you press Enter, and if you pressed Enter during the break, check what ran. (#5837)
- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When two windows of different sizes use the same terminal, such as a phone and a desktop, a few lines just above the screen can be missing in the wider window after you switch to the other one. In tests on Linux this happened in about 1 of 40 switches on a busy computer and 1 of 200 on a calm one. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- On Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints: in Git Bash now and then its first letter, in PowerShell very rarely all of it. Check the line before you press Enter. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.188. It can still happen when that computer runs Windows, when it uses OpenSSH older than 8.0, or when your SSH settings for the machine name a proxy, a shared connection, network settings or CheckHostIP yes, or take more than 5 seconds to read. In all these cases Doriterm says that typed input may still run later, but cannot stop it. A Mac was not checked with SSH: input typed up to about 12 seconds before the connection comes back may still run there. When that Mac has v0.1.189, Doriterm says that typed input may still run later. With v0.1.188, it says that the input may not have arrived. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.190 - 2027-01-01

### Terminal

- When two windows of different sizes show one terminal, such as a phone and a desktop, earlier lines of omo's output
  stay in the wider one while the other is used. On a busy computer a few can still be missing until you reload the
  page. While you use the other window, the terminal in the wider one is drawn narrow. Press a key or click in it to get
  its full width back. (#5834)

### Workspace

- When you open a tab and split it at once, or open two tabs quickly, the pane with the keyboard is always the one that
  the pane actions work on. Now and then they worked on the other one. (#5844)

### Known issues

- A command typed right after Ctrl+C can still join an older line after a break in the connection, when this app or the computer the terminal runs on has a version before v0.1.186. It can also happen to a command typed while a paste of more than 16 KB or a file is still on its way. Windows was tested on a server system, not on a person's own PC. Check the line before you type on. (#5328)
- "Type on" (F8) after such a break sends nothing by itself: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command by separate calls is not covered: the command can join an older line. (#5328)
- In Git Bash on Windows, a letter can now and then land a few places too early when many are sent at once, for example when a short break of the connection ends. Check the line before you press Enter, and if you pressed Enter during the break, check what ran. (#5837)
- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When two windows of different sizes use the same terminal, such as a phone and a desktop, a few lines just above the screen can be missing in the wider window after you switch to the other one. In tests on Linux this happened in about 1 of 40 switches on a busy computer and 1 of 200 on a calm one. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- On Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints: in Git Bash now and then its first letter, in PowerShell very rarely all of it. Check the line before you press Enter. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.188. It can still happen when that computer runs Windows, when it uses OpenSSH older than 8.0, or when your SSH settings for the machine name a proxy, a shared connection, network settings or CheckHostIP yes, or take more than 5 seconds to read. In all these cases Doriterm says that typed input may still run later, but cannot stop it. A Mac was not checked with SSH: input typed up to about 12 seconds before the connection comes back may still run there. When that Mac has v0.1.189, Doriterm says that typed input may still run later. With v0.1.188, it says that the input may not have arrived. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.189 - 2027-01-01

### Terminal

- A long list of choices that a program draws now opens with the chosen line in view. Before, it
  always opened at the top. (#5832)

### Machine mesh

- When the connection to a machine added over ssh on another computer stands still and that computer is a Mac, the notice
  says again that what you typed may still run later. A key can still run there for about 12 seconds. (#5836)

### Known issues

- In Git Bash on Windows, a letter can now and then land a few places too early when many are sent at once, for example when a short break of the connection ends. Check the line before you press Enter, and if you pressed Enter during the break, check what ran. (#5837)
- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. In a test on Linux with bash and an uneven connection, this did not happen when this app and the computer the terminal runs on both had v0.1.186. This was not checked on Windows or macOS. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.188. It can still happen when that computer runs Windows, when it uses OpenSSH older than 8.0, or when your SSH settings for the machine name a proxy, a shared connection, network settings or CheckHostIP yes, or take more than 5 seconds to read. In all these cases Doriterm says that typed input may still run later, but cannot stop it. A Mac was not checked with SSH: input typed up to about 12 seconds before the connection comes back may still run there. When that Mac has v0.1.189, Doriterm says that typed input may still run later. With v0.1.188, it says that the input may not have arrived. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.188 - 2027-01-01

### Machine mesh

- When the connection to a machine added over ssh on another computer stands still, the notice no longer says that what you
  typed may still run later, where it can't any more. On Windows it also no longer says so for computers of your mesh. (#5813)
- When the connection to a machine added over ssh on another computer stands still for more than 10 seconds, what you typed
  meanwhile no longer runs later with OpenSSH 8.0 to 8.4 either, as on Ubuntu 20.04 and Debian 11. (#5829)

### Host install

- `doriface-host connect` pairs a computer whose hostname is longer than 64 characters. It is listed under the first 64.
  A `--name` that is too long is refused with the reason. (#5345)

### Known issues

- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. In a test on Linux with bash and an uneven connection, this did not happen when this app and the computer the terminal runs on both had v0.1.186. This was not checked on Windows or macOS. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.188. It can still happen when that computer runs Windows, when it uses OpenSSH older than 8.0, or when your SSH settings for the machine name a proxy, a shared connection, network settings or CheckHostIP yes, or take more than 5 seconds to read. In all these cases Doriterm says that typed input may still run later, but cannot stop it. A Mac was not checked with SSH: input typed up to about 12 seconds before the connection comes back may still run there, although Doriterm says that it may not have arrived. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.187 - 2027-01-01

### Machine mesh

- When the connection to a machine added over SSH on another of your computers stands still for more than 10 seconds,
  what you typed meanwhile no longer runs later. This was tested on Linux; see Known issues for where it can still
  happen. (#5812)

### Connection and offline wording

- In Firefox, the status bar always says that it reconnects when your host stays away for longer than ten seconds. Until
  now it could stay silent for the whole outage. (#5403)

### Known issues

- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. In a test on Linux with bash and an uneven connection, this did not happen when this app and the computer the terminal runs on both had v0.1.186. This was not checked on Windows or macOS. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer and with a command. For one added over SSH on another of your computers, this did not happen in tests on Linux when that computer had v0.1.187. It was not checked with SSH on a Mac, and it can still happen when that computer runs Windows, when it uses OpenSSH older than 8.5, or when your SSH settings for the machine name a proxy, a shared connection or network settings, or take more than 5 seconds to read. In all these cases Doriterm still says that typed input may still run later. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.186 - 2027-01-01

### Terminal

- After a short break in the connection, a key that arrived in time is no longer said to have come late, as long as the
  other computer was awake and also has this version. (#5805)
- Ctrl+C after a break in the connection clears the half-typed line before the next command arrives, in bash and fish. Until
  now both could run joined. (#5808)
- On an uneven connection, a command typed right after Ctrl+C is no longer held back or dropped, as long as the computer it
  runs on has this version too. (#5809)
- When the connection ends for good before a typed key is accounted for, the terminal no longer says that it may have
  arrived late. It says only that it may not have arrived. (#5810)

### Known issues

- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. In a test on Linux with bash and an uneven connection, this did not happen when this app and the computer the terminal runs on both had v0.1.186. This was not checked on Windows or macOS. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for more than about 9 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. When this app and the computer the terminal runs on both have v0.1.186, this should be left mainly for a computer that was asleep during the stall. This was tested in a simulation, not in a real browser. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.185 - 2027-01-01

### Terminal

- When this computer does not answer for 10 seconds behind what you typed, the terminal now says so at once and waits for
  you. What you type after "Type on" is kept and sent as soon as the computer answers; until now it was lost. (#5807)

### Known issues

- When the network between two groups of your computers was cut while each kept its own connection, it can take up to 15 minutes after a long cut until they find each other again. (#5404)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.184 - 2026-12-31

### Reliability

- The code was tidied up and got more tests. Nothing changes in how Doriterm looks or works. (#5779, #5711)

### Known issues

- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.183 - 2026-12-31

### Reliability

- The host stays leaner in long use: output of commands it runs for agents, notification lines and lines to attached computers have fixed limits, and timers and streams end with what they belong to. (#5270)

### Known issues

- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.182 - 2026-12-31

### Machine mesh

- A computer that has just joined, or whose connection is still coming up, says so in the sidebar: "Connecting to
  …. This can take up to two minutes." Before, it was missing from the list or read offline while it only waited. (#5765)

### Connection and offline wording

- When the host's relay connection drops and a redial is due at once, its log says "reconnecting now" instead of "reconnecting in 0 ms". (#5769)

### Agents

- A Claude Code permission can be answered from Doriterm again when you moved its report action to another key in
  Claude Code's `keybindings.json`. (#5746)

### Known issues

- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.181 - 2026-12-31

### Terminal list

- The terminal list keeps following changes when the first connection to them fails as the page opens; before, it could stay as it was until the next reconnect. (#5761)

### Known issues

- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.180 - 2026-12-31

### Terminal

- A program that asks to be told when the terminal gains or loses the focus is now told once for each change. It used to
  hear each one twice, so an editor or agent that reads files again on focus did it twice. (#5186)
- omo's native view stays on the screen while omo works. Before, the pane fell back to the plain terminal for up to a
  second and a half each time omo finished a message, then drew the view again. (#5346)
- When a terminal stops answering in the middle of drawing omo's native view, a click that could not be sent is now said so
  beside the terminal, instead of being lost without a word. (#5346)
- On a slow connection, letters you type after a short stall are drawn ahead in the right place. Wrong letters no longer
  flash up for a moment, and typing is drawn ahead again as soon as the connection is back. (#5744)
- On a slow connection, typing is still drawn ahead when a line wraps right after a space. (#5745)

### Machine mesh

- A connection between two computers that closes while it is being set up is handled cleanly. (#5729)

### Web app

- A text viewer marks the lines an agent selects with `dt.viewer.select` (from `startLine` to `endLine`) on every device that shows the pane, until the selection is cleared. (#5752)

### Agents

- A question that is still there after its answer can be answered again, by an agent and from a card. A program that is only slow never gets a second answer. (#5734)

### Known issues

- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.179 - 2026-12-30

### Agents

- An edit that Claude Code asks about can be answered only once its change stands in the window; an answer a moment too early waits for it. (#5723)

### Known issues

- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.178 - 2026-12-30

### Joining a mesh

- An invite you made for another computer stays good when you open Doriterm on the computer that made it. The app no
  longer replaces it with one of its own.
- Joining on a link that was used, has expired or was replaced now says so and asks for a new invite, instead of
  "handshake failed".

### Known issues

- An agent that answers Claude Code's question about a file edit the moment it appears can be told that the prompt changed. Nothing is typed. Ask it to answer again. (#5721)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- When the Doriterm app starts for the first time on a computer where Doriterm already runs as a service, a link made there before can stop working. Create a new link with the app open there, and use that one. (#5736)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.177 - 2026-12-30

### Joining a mesh

- A computer that joins another mesh while it is still leaving its old one keeps the connection it joined over. (#4877)

### Agents

- When an agent may not answer a prompt because its last line is new to Doriterm, the message quotes that line exactly. (#5700)

### Known issues

- An agent that answers Claude Code's question about a file edit the moment it appears can be told that the prompt changed. Nothing is typed. Ask it to answer again. (#5721)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.176 - 2026-12-30

### Terminal

- Tool call and thought lines in a natively drawn omo session sit together like lines of text instead of a paragraph
  apart, and a tool call group keeps its "1 tool call" label when it is expanded. A tool call's file path shortens to
  the file name when the line is too narrow for all of it. (#4789)
- The dock under an omo session now has one activity badge that counts everything still running: subagents, background
  work (background bash and detached eval cells) and monitors. It no longer disappears when a background subagent's
  call returns while the subagent keeps working. Click it to see each piece of work with how long it has run, monitors
  with whether they stand or have a deadline and whether they are paused; work that just ended stays listed for a few
  seconds. When background work finishes, the conversation gets a one-line note with its outcome, such as the exit code
  of a background bash. (#4792)
- A long omo reply drawn natively streams with far less traffic, so it keeps up better on a slow connection. (#5191)
- Leaving omo on a slow connection is less likely to leave stray characters at the shell prompt. (#5191)

### Machine mesh

- A machine you added by hand no longer drops out of the list for a moment when this computer's connection returns while
  the machine is being moved to the mesh. (#4919)

### Joining a mesh

- Two machines connect right after one joins the other's mesh, without waiting for the mesh to settle first. (#4920)

### Connection and offline wording

- When nothing at all has come back from your computer for 10 seconds after you typed, the status bar and the phone say "No answer" instead of "Connected". (#5701)

### Agents

- When an agent asks for permission or asks a question, its card no longer loses its options right after it appears. (#5712)
- An agent's answer to another agent's prompt no longer waits for machines that have nothing to do with it. (#5694)

### Known issues

- An agent that answers Claude Code's question about a file edit the moment it appears can be told that the prompt changed. Nothing is typed. Ask it to answer again. (#5721)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking while you type nothing, Doriterm can keep showing Connected for up to about 45 seconds. If you do type, it shows No answer after 10 seconds, but it can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.175 - 2026-12-30

### Agents

- When a question's option is reached with the arrow keys, Doriterm presses Enter only after the cursor stands on it, and says so when it could not. (#5580)
- Doriterm reports an answer as accepted only after the program is seen to take it.

### Known issues

- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take longer than a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.174 - 2026-12-30

### Agents

- An agent can accept Claude Code's question before a command, a file edit or a new file again when Claude Code offers to report the prompt in the dialog's last line. (#5693)

### Known issues

- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.173 - 2026-12-30

### Terminal

- Switching to another mesh that has the same machine no longer draws a terminal's output twice. (#4809)

### Workspace

- A tab or pane you pick while a dragged terminal or tab is still being saved keeps the keyboard. The focus no longer
  jumps to what you dropped once the save is done. (#5570)
- A deleted space's colour is now removed from the device's saved sidebar preferences once its
  machine's layout is read without it. (#5577)

### Known issues

- An agent cannot yet accept some of Claude Code's permission prompts for a command, an edited file or a new file. Doriterm types nothing then; answer them yourself. (#5692)
- On a Mac, if you open Doriterm straight from Downloads, Restart to update does nothing. Quit Doriterm, drag it to Applications in the Finder, and open it from there. (#5691)
- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.172 - 2026-12-30

### Terminal

- An agent can again accept a permission, trust, plan or choice prompt in a terminal an agent opened, by naming the option's exact label: `term.accept("Yes, I trust this folder")`, `dt.agents.answer()`, `accept` over MCP, and on your other machines once their hosts are updated. Any other label types nothing. (#5580)
- A sign-in, a password, an account, a purchase, and every prompt in a terminal you opened yourself stay yours to answer. (#5580)
- An agent picked from the New tab menu can now be started more than once at a time. (#5580)

### Workspace

- A new tab comes into view and gets what you type, even when the tab you picked just before is still connecting.
  (#5678)
- A split that takes a while to start no longer moves the keyboard out of the field you are typing in. (#4950)

### Phone

- Claude Code's question whether to trust a folder now shows as a card you can answer from any device. (#5580)
- A new terminal that takes a while to start no longer opens over the screen you went to meanwhile. (#4933)

### Desktop window

- When the window's page crashes, Doriterm loads it again. Before, the window stayed empty. Your terminals keep running.

### Connection and offline wording

- While the page cannot reach your computer, its message and its buttons stay in place as it tries again. Before, they
  disappeared for a moment at every try. (#5681)

### Files

- While a file viewer reads its file again, Reload tells a screen reader that it is busy. (#5686)

### Known issues

- When a phone or a second window uses the same terminal, earlier lines of omo's output can be missing on the desktop page. Nothing is lost: reload the page to see them again. (#5562)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.171 - 2026-12-30

### Terminal

- Ctrl+V pastes into a terminal with Caps Lock on, too. (#5664)

### Workspace

- Sessions, Devices or a file opened right after starting the first terminal stays on screen and shares its space.
  (#4924)
- A new terminal that takes a while to start no longer pulls you away from a tab you picked meanwhile; its tab opens
  behind. (#4924)

### Agents

- When a terminal asks for a password, a sign-in, an account or a purchase, agents leave the answer to you. This works
  for common wordings in English and Korean. (#5670)

### Known issues

- After the host on this computer restarts, as it does with an update, the web page can say "This computer's host no longer accepts this page's token" although the token is right. Reload the page. Your terminals are still there. (#5578)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.170 - 2026-12-30

### Before you update

- Update Doriterm on every computer in your mesh, not only the one you work on. (#5662)

### Terminal

- Images in a full-screen omo no longer disappear when the window or pane changes height. (#4795)
- Large screenshots in a full-screen omo no longer turn into blank space when several are on screen or when you scroll
  back to an earlier one. On a phone or tablet, which has less memory, an earlier one can still be missing. (#4795)

### Machine mesh

- Large replies between updated computers and apps take less data: the field names in them are sent compressed. It is on
  for everyone. What you type is never compressed, and a computer with an older version gets the old format. To turn it
  off on a computer, start its host with `--no-shape-gzip`. (#5611)

### Settings

- When another of your devices has moved the mesh vault to a newer version, Voice input now says to update Doriterm on
  this device instead of waiting for another one, and dictation keeps the Soniox key this device had. (#4722)

### Connection and offline wording

- `doriface-host --rollback-pq` turns the hybrid (post-quantum) key exchange off in a controlled way: devices that
  already use it get a signed notice and go back to X25519 instead of being refused, and starting the host without the
  flag turns it on again. (#4674)

### Known issues

- After the host on this computer restarts, as it does with an update, the web page can say "This computer's host no longer accepts this page's token" although the token is right. Reload the page. Your terminals are still there. (#5578)
- What you type right after the shortcut for Find in terminal can go to the terminal instead of the search field. Wait until the cursor is in the search field, then type. (#5429)
- If you open Devices or another view right after you start a terminal, the terminal can take the screen back once it has
  started. Open the view again. (#4923)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.169 - 2026-12-29

### Terminal

- A drag selects and copies the text it went over, also while a program keeps writing or redraws that line. Until now it
  mostly copied nothing then. (#5153)
- A drag past the top or bottom edge scrolls on for as long as the pointer is there, and with Copy on selection a release
  outside the terminal copies too. (#5153)
- A drag past the left or right side of the terminal stops at the edge of the row at the pointer's height. (#5153)
- In Firefox with Copy on selection on, a drag that you let go left of the terminal no longer copies the lines above it.
  (#5153)

### Known issues

- If you open Devices or another view right after you start a terminal, the terminal can take the screen back once it has
  started. Open the view again. (#4923)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.168 - 2026-12-29

### Terminal

- Text dragged onto a terminal is pasted into it, and several lines ask first as a paste does. A dropped line does not run
  by itself: you press Enter. (#5500)
- With Copy on selection on, a drag that ends outside the terminal copies what it selected, and a Shift-drag copies up to
  the character where the mouse was released. (#5500)
- In Firefox, text that Doriterm pastes for you, such as a line you drop on a terminal, now reaches it. (#5636)

### Machine mesh

- After this computer was offline, its machines reconnect within about 20 seconds instead of up to a minute. (#5591)

### Known issues

- If you open Devices or another view right after you start a terminal, the terminal can take the screen back once it has
  started. Open the view again. (#4923)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, such as most virtual machines, dragging over text while the terminal is printing or updating usually copies nothing, and can copy more than you dragged over. Hold Shift while you drag. (#5153)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.167 - 2026-12-29

### Machine mesh

- With two hosts on one computer, a connection request that has expired no longer stays in the list when the host that received it is paused. (#5607)
- A computer at rest no longer rewrites its status again and again because its times shifted by a millisecond. (#5610)

### Known issues

- If you open Devices or another view right after you start a terminal, the terminal can take the screen back once it has
  started. Open the view again. (#4923)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, such as most virtual machines, dragging over text while the terminal is printing or updating usually copies nothing, and can copy more than you dragged over. Hold Shift while you drag. (#5153)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.166 - 2026-12-29

### Machine mesh

- Devices no longer fetches every computer’s pairing list when only a remote mesh status changes. (#5600)

### Known issues

- If you open Devices or another view right after you start a terminal, the terminal can take the screen back once it has
  started. Open the view again. (#4923)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, such as most virtual machines, dragging over text while the terminal is printing or updating usually copies nothing, and can copy more than you dragged over. Hold Shift while you drag. (#5153)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.165 - 2026-12-29

### Machine mesh

- Two hosts running on one computer no longer keep rewriting each other's status, and the app reads a remote machine's status again only when that one changes, which stops the constant network traffic and slow commands. (#5586)
- With two hosts on one computer, a device waiting to be connected to either of them is listed and can be approved. (#5586)

### Known issues

- If you open Devices or another view right after you start a terminal, the terminal can take the screen back once it has
  started. Open the view again. (#4923)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, such as most virtual machines, dragging over text while the terminal is printing or updating usually copies nothing, and can copy more than you dragged over. Hold Shift while you drag. (#5153)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.164 - 2026-12-29

### Terminal

- In a long omo session drawn natively, typing and streamed output stay quick: folds that did not change are no longer
  drawn again with every update. (#5508)
- Scrolled up in a native omo session, a round button at the bottom right goes back to the end, with a dot when new output
  has arrived below. (#5508)
- A native omo session that follows its output keeps following when the composer grows or the window gets smaller.
  (#5508)
- A phone or a narrow window that watches a terminal of a wider computer no longer shows large blank areas: it is full of
  the terminal's lines at the end and all the way up its history, and it follows new output. (#5564)
- In such a scaled-down view, links, selected text and programs that use the mouse take the spot you point at. (#5564)

### Workspace

- A file open in a viewer has Copy path beside its name, on the desktop, a tablet and the phone: the file's path on
  its machine goes to the clipboard as it is, spaces and Korean names included. When the browser refuses the clipboard,
  a notice shows the path selected, to copy by hand. (#5289)

### Machine mesh

- While **Connect a device** is open, a computer, a browser or an assistant that asks to join is answered in that dialog,
  in view as it arrives. **Add this computer** shows its six digits and the field for them together.
  (#5563, #5581)
- In the desktop app, **Connect a device** in Settings > Machines opens on **Computer**. (#5563)

### Phone

- Escape pressed in the moment a menu opens now closes it. The key went to the terminal behind it before, and the menu
  stayed open. (#3946)
- A draft of several lines sent from the phone's input card reaches the program as one paste followed by Return, so a
  shell or an agent takes it as one prompt instead of one command per line; where paste protection asks first, Return
  waits for its Paste. (#2773)

### Web app

- A file viewer has a Reload button that reads the file again in place: text keeps its scroll and an image its zoom, a
  PDF opens again at the page and zoom it was at, and a file that did not change is left as it is on screen. (#5216)
- The "Waiting for input" card no longer quotes an agent's working-status border such as omo's
  `── • Working (4s • esc to interrupt) ────` as the question. (#5572)

### Known issues

- If you open Devices or another view right after you start a terminal, the terminal can take the screen back once it has
  started. Open the view again. (#4923)
- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, such as most virtual machines, dragging over text while the terminal is printing or updating usually copies nothing, and can copy more than you dragged over. Hold Shift while you drag. (#5153)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.163 - 2026-12-28

### Phone

- When you go back to your computer after typing on the phone, the phone now shows the terminal at the computer's size.
  Before, wide lines left copies on its screen until you touched it. Typing on the phone takes the size back. (#2976)

### Pairing

- When a device's pairing is gone, Join a mesh no longer says that iOS or the browser cleared its data, since Doriterm can't
  know that. When Doriterm removed the pairing itself, because its key was missing, it says so. (#5238)

### Workspace

- Fit, actual size or a zoom key pressed right after a trackpad pinch on an image is no longer undone. (#4900)

### Machine mesh

- A machine attached to another member is listed again once your own entry for it is removed. (#4878)
- A machine that is slow to answer no longer delays the system and version shown for the others, or puts an old version
  back. (#4896)

### Reliability

- Cancelling a connection that has not opened yet, by switching machines or retrying, opens no further connections to the relay. (#4823)
- The host keeps running when `hc` is missing or being replaced while it waits for join requests. (#4916)

### Known issues

- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, such as most virtual machines, dragging over text while the terminal is printing or updating usually copies nothing, and can copy more than you dragged over. Hold Shift while you drag. (#5153)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.162 - 2026-12-28

### Terminal

- With **Draw omo natively** on, Enter now answers omo's question with the choice marked on the card, or sends nothing and says why; before, it could send the first choice instead of the one picked. The arrow keys mark a choice on the card, an own answer shows while it is typed, and a page opened after omo asked shows the question. This applies to newly opened omo sessions. (#5503)
- Holding Enter, or pressing it twice, answers the question once; a half-typed message in the composer is not sent with it. (#5503)
- A natively drawn card with several questions or several choices still cannot be sent as one; the card now says how to send the picks. (#5503)

### Web app

- A page opened just as a new version is deployed no longer shows the error screen while the new version is still being served: it says it is loading the new version, keeps trying for about a minute and a half, and opens when the files arrive. (#4995)

### Reliability

- The host starts again after a power loss that left its state lock file full of zero bytes, instead of restarting over and over. (#5556)
- The host also starts again when a power loss damaged its state lock file in another way than with zero bytes: a lock that names no process is taken over after five seconds. (#5557)
- The host writes its state lock to disk before using it, so a power loss no longer leaves a damaged one. (#5557)

### Machine mesh

- A permission question, a plan or a sign-in in a terminal is answered by a person, also when keys or text come from another machine by a command; several keys go in one by one. The app's card answers an agent on another machine through the terminal it has open. This holds on machines whose host is up to date: update every machine of the mesh. (#5532)
- A notification about an agent on another machine opens its card in the app, where you answer it. (#5532)
- A terminal started on another machine types no notes into the terminal that started it: wait for it with `hc wait`. (#5532)

### Agent SDK and skill

- A permission question, a plan or a sign-in in a terminal is answered by you: `send`, `keys`, `dt.agents.answer()` and the fleet client's writes, also to a program it started, look at the terminal first and say `person_only` there. A whole question to choose from still takes keys. (#5532, #5546)
- Several keys or lines given at once go in one by one, each after its own look. If a question comes up in between, the error says how many went in. Long input takes about 0.1 s more for each line. (#5546)
- A password, passphrase or code that another program asks for, such as `sudo`, `ssh` or `gh auth login`, is not recognized. (#5546)
- `dt.agents.answer()` reaches the question of an omo session only while an omo from 18 December 2026 or later has that session loaded and no later question waits in it. Otherwise the question waits for you. (#5510)

### Known issues

- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, such as most virtual machines, dragging over text while the terminal is printing or updating usually copies nothing, and can copy more than you dragged over. Hold Shift while you drag. (#5153)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, if the connection drops twice in a row without a page signal, pressing Enter after picking a choice can still send the first choice. (#5503)
- With Draw omo natively on, a card with multiple questions or multiple selections cannot be sent in one press. (#5504)
- The Enter fix for Draw omo natively applies only to newly opened omo sessions; existing open sessions keep the old behavior until reopened. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.161 - 2026-12-28

### Voice input

- Once all your computers and devices run this version, a saved Soniox key stays in your mesh vault when a device's clock
  is wrong and when a computer that was away comes back. Saving a key says so when no computer could store it.
- Once all your computers and devices run this version, different keys saved on two devices while their computers were
  apart both stay in the vault until you save a new one.
- When you replace a saved Soniox key, the sheet reminds you to revoke the previous one with your provider.

### Known issues

- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, such as most virtual machines, dragging over text while the terminal is printing or updating usually copies nothing, and can copy more than you dragged over. Hold Shift while you drag. (#5153)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, when omo asks one question, pressing Enter after picking a choice can send the first choice instead. Use the Submit button in the card. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.160 - 2026-12-28

### Desktop window

- An agent can hand you the page it drives, for a sign-in or a last press that pays or publishes. The page starts anew, and the pane says what to do and has Give back. Until you press it no agent can use any browser pane, also when the pane is closed or Doriterm starts again: a row at the top of the window then asks you, and says which site it is and since when you have it. (#5510, #5526)

### Workspace

- An agent can ask you one question with buttons, and one press on any of your devices answers it. The card names the agent that asks, leaves the keyboard in your terminal, and tells your other devices what was answered. (#5510)

### Phone

- On a phone, a long permission question shows its command and choices on the card. The yes rows open once the whole command is unfolded. (#5532)
- The yes to a long change of a file opens once the whole change is unfolded on the card. (#5532)
- A question the app cannot show whole is answered in the terminal: its card has Esc and the arrows, and no Enter. (#5532)
- Questions to choose from and plans of current Claude Code versions show their rows on the card again, and a plan or a list taller than the screen says so. (#5532)

### Terminal

- Permission questions of current Claude Code versions show their command and choices on the card. (#5532)
- Through `dt.agents.answer()`, another agent's permission question or sign-in is answered by you in the app. (#5510)

### Notifications

- A notification offers a yes only beside a command it shows whole. (#5532)

### Joining a mesh

- Pairing a second computer right after the first one no longer stops with "This pairing link doesn't match this host". (#5529)
- When a browser cannot use its own key while it pairs, it says so and no longer calls the link or the code wrong. (#5529)

### Machine mesh

- Over MCP, a permission question, a plan or a sign-in in a terminal is answered by a person, in the app or in that terminal. A whole question to choose from takes keys. A terminal started over MCP types no notes into another one, and hc's send and keys are given as commands of the tool, not through exec or run. (#5532)

### Agent SDK and skill

Runs on macOS and Linux; reaches Windows computers over the mesh.

- `dt.agents.wait({ for: "any" })` waits for news of any of an agent's children and `for: "all"` until all are done, on every machine. It says for each child what happened and what to do next. A wait that was cut off misses nothing when it is run again with the cursor of the last answer. (#5510)
- `dt.agents.start("claude", task)` starts Claude Code, Codex, omo or a template with its first task and tells whether the agent was seen at work on it. (#5510)
- `term.conversation()` tells which conversation the agent in a terminal is in, and `term.send` with `expect: { conversation }` types nothing once that changed, as after `/new`, `/clear` or `/resume`. It works for Claude Code, omo and a Codex that shows its thread id in its title; for others it says that nobody can tell. (#5510)
- The skill's command line prints its own guides, with no network and no running core: `guide` lists them, `guide mesh` prints one, and `guide browser.open` describes one call with its input and an example. Agents connected over MCP get the same as a tool. (#5510)
- `dt.browser.handOver(pane, reason)` gives a browser pane to the person, for a sign-in or a last press that pays or publishes, and `dt.browser.waitForReturn(pane)` tells when they gave it back. Meanwhile no agent can act on the page, read it or take it back. (#5510)
- `dt.ask.person(question, choices, { key })` puts one question with buttons on the person's devices, and `dt.ask.wait(key)` brings the answer, also after a restart. An agent can take a question back with `dt.ask.withdraw(key)`. (#5510)
- A read, and a write that is safe to repeat, now waits up to 10 seconds for a core or host that restarts and is sent again. Any other write is never sent twice: its error says that nothing was sent, or which read shows what happened. `connect({ restartWaitSeconds: 0 })` turns the wait off. (#5510)
- A core whose socket this process may not open is no longer reported as stopped: the error says so and does not ask you to start it. (#5510)
- A keyed send that never reached the core leaves its key free, so the retry is typed. (#5510)
- `dt.agents.handOut(task, ...)` gives work to an agent on any machine of the mesh, the agent reports completed, blocked or failed with a summary and paths, and `dt.agents.result(task)` reads that also after a restart. Without a report it says what is known: the worker ended, never got the task, went quiet, or nobody can tell. A report is believed only when it was made with the task's ticket, and only the user and machine that handed the task out can read it. (#5510)

### Known issues

- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, such as most virtual machines, dragging over text while the terminal is printing or updating usually copies nothing, and can copy more than you dragged over. Hold Shift while you drag. (#5153)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, when omo asks one question, pressing Enter after picking a choice can send the first choice instead. Use the Submit button in the card. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- On Windows, an agent cannot use the Doriterm agent skill's SDK, command line or MCP tools for the computer it runs on. (#5534)
- If your bash prompt is wider than the phone screen, the last line of output can be erased when the phone disconnects. Reloading does not bring it back. (#5551)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.159 - 2026-12-28

Pairing something new takes one more step: the new phone, browser, computer or AI assistant shows six digits, and you type them on your computer. Then it connects.
Everything that is paired or joined already stays connected, and you are asked nothing about it.
For seven days, your devices show what was paired and which computers joined.
Update a phone or a computer before you add it.

### Before you update

- **To pair a phone or browser from the app:** open **Settings**, **Machines**, **Pair a device** and scan the QR code with the
  phone. Check on the phone that the host's key is the one the app shows, and tap **They match**. The phone then shows six
  digits. Type them in the same window on your computer and choose **Let it in**. The QR code, the link and the code last two
  minutes.
- **Who shows digits:** every phone, browser, computer or AI assistant that you add, the first one too. Only a script's
  `pair --auto` and `mesh pair --auto` connect without them. You can also type them on another device that is connected
  already: the question stands over the workspace and in **Settings**, **Machines**.
- **Who does not:** whatever is paired or joined already, the desktop app on its own computer, and what a script connects with
  `--auto`. Anything that connected without digits is marked in the apps, with a button that disconnects it or a word on where
  to do that.
- **If the digits are wrong** you have three tries. After that nothing connects, and you make a new invite.
- **An older Doriterm on the phone** cannot show the digits. It says "Update Doriterm on this device, then use this invite
  again." Update the app there, or reload the page, and use the same link. If its time is over, make a new one.
- **In a terminal,** `doriface-host pair` now stays open and asks there for the digits. Its link lasts ten minutes. It needs a
  terminal: started without one, it opens no invite and says so.
- **Scripts:** `doriface-host pair --auto` connects one device without digits, for the setup of a new host. It works only while no
  device and no other computer is connected and the Doriterm app does not use that host, and for two minutes. It prints the
  path of a private file; read the link from there. The host deletes the file once the link is used or has run out. Otherwise
  it is refused: run `pair` in a terminal.
- **Scripts that join computers:** `doriface-host mesh pair --auto` still lets each computer in without digits. It too prints the
  path of a file in place of the link; `doriface-host mesh join --from-file <path>` takes such a file.
- A host updated from an earlier version refuses `pair --auto`. Use `pair` in a terminal, or pair from the app.
- **To add a computer** with the one-line command or **Add this computer,** update Doriterm on it first if it has v0.1.158 or older.
  Under **Connect a device** > Computer, run the line in a terminal on the new computer itself. It shows the digits there, or in
  its app; type them where you made the invite. A computer on v0.1.158 or older is
  refused, and the invite stays good until its time is over.
- **`mesh pair` and a browser that joins your computers** work the same way: type the digits that the joining side shows, then
  confirm there once this side says approved.
- If your `doriface-host` runs by itself, update it together with the app, and update the computers you add others from: the app
  shows an invite only from a host that asks for the digits, and tells you to update an older one. If the app says "This
  computer's host did not start" right after an update, update the app. An older `doriface-host pair` command beside an updated
  host prints its link without saying that the digits are needed; update the command, or type the digits in the app.
- The host does not start when a folder above its state folder may be written by everyone, or by a group with other people in
  it, and is not sticky (as `/tmp` is). The message names the folder and the `chmod` that closes it.

### What was paired and who joined

- When a computer, phone, browser or assistant joins your connected computers, every one of them shows for seven days who
  joined, who let it in and the fingerprint of its key. (#5353)
- A phone, browser or assistant that you pair with one computer is shown for seven days in Devices on every device that is
  connected to that computer or to another one of its mesh. What a script connected with `--auto` is shown for as long as it
  stays connected. Each device puts a notice away for itself. (#5353)
- The notice of a computer that joined offers to disconnect it, where the app can do that. (#5353)
- `doriface-host mesh joins` lists every join of the last seven days; `mesh status` and the apps show the newest 32. (#5353)
- When a computer's record of joins is damaged or missing, `mesh status`, `devices list` and the apps say so until you have seen
  it: "I have seen this" puts it away on that device, `doriface-host devices seen` in a terminal for all of them. (#5353)
- `doriface-host` also writes who came in to the log of your system: the time, the name and the key's fingerprint.
  `doriface-host mesh joins` compares it with the host's own record and names what is missing there. The system keeps its log
  only as long as its own settings say, and on macOS only an administrator can read it.

### AI assistants

- A new assistant shows six digits too. The question names what it asks for, and says that `act` runs commands as you: with it,
  an assistant can do whatever you can do on this computer, and from there on your connected ones.
- What an assistant may do over MCP holds for the computer it is paired with, reading included.
  Until v0.1.158, reading also covered the computers connected to that one. To let it work on them too, pair it again with `machines`: run `doriface-host pair --mcp machines` (or `act,machines` and so on)
  on your computer, then `doriface-host connect --mcp <link>` where the assistant runs. An assistant that asks about a connected
  computer is told the same. Assistants added with `doriface-host mcp join` keep working as they do.
- Without `act`, an assistant sees which program runs in a terminal, not its whole command line.
- You let a computer or a browser in from the app or a terminal, not over MCP. An assistant with `mesh` can invite a computer and
  turn a join down.
- The agent skill's `mesh.invite()` and `mesh_invite`, and the setup tool's `invite`, return the path of the private file that
  holds the link. `invite` takes no `--out` any more.

### Known issues

- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, such as most virtual machines, dragging over text while the terminal is printing or updating usually copies nothing, and can copy more than you dragged over. Hold Shift while you drag. (#5153)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- With Draw omo natively on, when omo asks one question, pressing Enter after picking a choice (on the keyboard or on the "Waiting for input" card) can send the first choice instead. Use the Submit button in the card. (#5503)
- On a Mac, after a brew upgrade while Doriterm is open, Restart to update does not restart the app. Quit Doriterm and open it again. (#5525)
- Now and then, pairing a second computer right after the first fails with an error about the link or the mesh identity. Open a new link on the second computer and pair again. (#5529)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.158 - 2026-12-28

When the connection stalled or broke, a command you type right behind Ctrl+C is now kept apart from the half line before it, or is not sent and a notice says so. Known issues lists what this does not cover yet.
A double-click takes the whole word also while a program keeps printing, and on Linux and Windows the second Ctrl+C stops the program again.
After too many attempts to connect, Doriterm now says that it takes a minute, instead of asking you to pair the device again.
Update Doriterm on all your computers: a machine you added by hand needs this version on the computer that added it.

### Before you update

- On Linux and Windows, Ctrl+C now lets go of the selected text once it has copied it. Press Ctrl+Shift+C if you want to copy the same text more than once. (#5109)
- A machine you added by hand refuses input that arrives late only when the computer that added it runs v0.1.158. Update that computer too. (#5286, #5342)

### Terminal

- Typing a command quickly that starts with `clear` no longer leaves some of its letters on the next prompt line for up to
  a second. (#3294)
- On Linux and Windows, Ctrl+C copies the selected text once and lets go of it, so the next Ctrl+C reaches the program.
  Until now it copied again each time, and a program could not be stopped while something was selected. (#5109)
- A double-click selects and copies the word under the pointer, and a triple click its line, also while a program keeps
  writing. Until now they mostly selected nothing then. (#5109)
- With WebGL, a selection moves with its line at once when output scrolls it, instead of marking another line for up to
  5 seconds. (#5109)
- A terminal ended from outside (killed by a signal, lost, or no longer running after a restart) now leaves one line
  in the workspace, on desktop and phone, naming the terminal, when it ended and why; it stays until dismissed.
  Program exits, Ctrl+C and closing a terminal stay silent. (#5285)
- In omo's native view, the input of a tool call shows a program or a patch on its own lines. Before, it was one long
  line with a `\n` for every line break. (#5347)
- When the device of the terminal you type in leaves the workspace, the next terminal waits until you stop typing, and a
  notice says that the device left.

### Reliability

- While herdr-core is frozen, the host no longer leaves more and more `hc connect` processes behind. (#5027)
- A host run from source that cannot tell whether its service started it now reports a startup error with its exit code,
  instead of the usage text as for a wrong flag. (#5187)
- For a machine that another of your computers added by hand, that computer now refuses a key or a pasted command that
  arrives more than 10 seconds late, and the terminal says so. Update that computer for it. The line from there to the
  machine itself is not covered. (#5286)
- "Typed input may have arrived late" no longer appears for keys that reached the terminal just before the connection
  stalled, when the stall was longer than about 11 seconds and the computer kept running. This needs v0.1.157 or later on
  the computer where the terminal runs. (#5286)
- When the line to another computer stops right behind the terminal's last output, "Typed input may not have arrived"
  comes after 10 to 11 seconds. It could take 20 before. (#5286)
- With a host from before v0.1.157 the web app warns of a key that slept through 45 seconds or more on its way as
  "Typed input may have arrived late". (#5375)
- When the web app gives up a connection that fell silent, the host keeps the session, so it goes on over the next one.
  After a sleep of 45 seconds or more a terminal could say "Typed input may not have arrived" although the input had
  run. (#5375)
- "Typed input may have arrived late" is also said when the web app and the computer it is connected to slept together, as
  on a laptop with the host in a virtual machine, while a key was on its way. (#5375)
- When the web app reconnects while another of your computers is away, a terminal that was already open there keeps its
  picture. Now and then it was built anew and said "This terminal didn't open" until that computer was back. (#5416)
- Opening a computer that runs this version no longer starts an extra process on it for every connect, and no longer waits
  for it. (#1271)
- With herdr-core 0.1.22, a program that Doriterm brings back after herdr-core restarted could stay away until the next
  device connected, when one connected in the moment of the restart. It comes back at once now. (#2996)
- When the connection stalled or broke, a command typed right behind Ctrl+C no longer runs by itself together with the
  half line that Ctrl+C was to clear. It runs separately, or it is not sent and a notice says so. (#5328)
- When typed input may not have arrived, a terminal on a machine added by hand over ssh or with a command now says that
  the input may still run later, and to check the terminal before typing again. (#5322)

### Connection

- A screen reader now also hears why a connection is not back yet, on a computer and on a phone, without opening the
  details. (#2617)
- With several computers connected to each other, the web app asks each of them about every 15 seconds whether a device
  wants to be restored. These connections now stay within the limit of the relay. With four or more computers, such a
  request can take up to about half a minute to appear. (#5414)
- When a connection attempt failed, Doriterm could open more connections in a minute than its own limit allows. It now
  counts every one of them. (#5414)
- Connecting to another computer after opening the page takes one round trip less: the first relay connection that opens
  is used, without a second check of which one is nearest. (#1271)
- After too many attempts in a short time Doriterm says so and that it takes a minute. It no longer advises to pair the
  device again, or to check whether the computer is on. (#5414)
- With several computers, the one you look at connects again within a few seconds after a short network outage. It could take up to a
  minute before, since attempts to all the others had used up the connections Doriterm may open. (#5381)

### Workspace

- Spaces without a name of their own that are called after the same program, such as two "PowerShell", are told apart by a
  number: "PowerShell" and "PowerShell 2". A name you gave a space never changes. (#2663)
- A new device no longer writes the names it shows to your terminals when it opens Doriterm for the first time. It could
  replace a name you had just given on another device. (#3616)
- A commit message typed in Changes stays in the box when it could not be saved. Until now the last saved draft took its
  place. (#5120)
- A localhost address typed into a browser pane belongs to the computer it was typed on; typed over another computer's
  localhost, it stays that computer's. Another computer that shows the pane says whose address it is and does not open its
  own. (#5143)
- Closing a tab when another has the same id, or none, removes only the tab picked, from its close button, its menu, a
  middle click, the keyboard shortcut and Close other tabs / Close tabs to the right. Closing several closes all of
  them only while every picked tab still matches what was shown; otherwise nothing closes and the app says why.
  Closing such a space removes only the space picked too. (#5388)
- Closing a tab or a space removes only that one. Until now, another tab or space stored with the same id, or with no id,
  was removed from the saved layout with it. (#5407)
- Two terminals opened right after each other are two tabs of the same space. The second one could land in a new space
  with the same name. (#5426)
- A new space takes its name from the folder also when macOS reports that folder under `/System/Volumes/Data`, when it is
  the root user's home, and when its name contains a backslash on macOS or Linux. (#5453)

### Phone

- In Connect a device, the tabs stay where they are when the invite arrives. Before, they moved up on a phone at that
  moment, and a tap on "Computer" or "AI agent" could be lost. (#3265)
- Cancelling a dictation that began while the keyboard was up brings the keyboard back over the terminal, so typing
  goes through again. Before, the focus went to the mic and typing stopped until the terminal was tapped. (#2638)
- On a phone in landscape with the keyboard open, the key row and the input field stay clear of the camera and the rounded
  corners. (#706)
- On a phone keyboard, a number typed behind a space or another sign is no longer sent twice when a letter or a Korean
  syllable follows it: `404가` arrived as `404404가`. (#5466)

### Pairing

- If the page has to reload once to fetch a file that failed to load, it goes on with the invite it was opened with. The
  invite is not left in the address bar or history, and a second reload or going back does not use it again. (#5384)
- After a device pairs, the "Pair a device" window keeps showing the paired device's name even when the next invitation
  is already open. Before, the window could say that the offer had expired although pairing had succeeded. (#5394)

### Joining a mesh

- The join command on a computer where Doriterm runs its own host no longer leaves a service that fails again and again:
  the service waits and takes over when you quit Doriterm, and the installer says so. (#5263)
- A computer that left its mesh and joined another one shows its machines at once, without a restart. (#5263)
- A join refused because the computer has a mesh of its own, as after Use this computer, says so and names the command
  that leaves it. (#5263)
- Running the join command again on a computer that is in that mesh already ends as a success, and says that a computer
  disconnected from that mesh while offline should run mesh leave and join again, with the command to run. (#5263)
- An app that is paired with another computer can now add the computer it runs on: Connect a device, Computer, Add this
  computer. It installs herdr-core if it is missing, and your other machines stay. (#5262)
- Doriterm starts this computer again at its next launch when it is one of several machines in your mesh. (#5262)
- If this computer is in the mesh already, adding it says so and shows the host's own command to leave the mesh first. A
  refusal that carries the host's leave command shows it on its own line with a copy button. On Windows the leave
  command is written for PowerShell, and the card and refusal say so. (#5262)
- Add this computer names the computer that invites and shows the fingerprint of its key. (#5262)
- A computer that has just joined shows up within about 20 seconds instead of about 30, and no longer stays away for good
  now and then on macOS.

### Desktop app

- Soniox dictation can use the microphone: the desktop app no longer answers it with "Microphone access is off".
- When this computer's state folder is in a path too long for its control socket, the app says so and names the way out:
  set DORIFACE_HOST_STATE_DIR to a shorter one. The host logs the same message when it starts. (#5390)
- When you start the desktop app with `DORITERM_PROFILE`, opening another machine's port uses that profile's own
  herdr-core. On Linux the app now also finds a herdr-core that listens in the system's runtime folder. (#5366)
- A download of an update that stalled shows its progress again as soon as it goes on. Until now Settings kept saying
  that it made no progress until the download was done or the next check. (#5451)
- The app connects to a doriface-host that already runs on this computer, whichever of the two was started first.

### Settings

- The voice input key's status no longer goes back to an older state when the connection drops or you switch machines while it is being read. (#4970)
- Disconnect on a computer that is not in the mesh the app shows no longer fails with "herdr-core was not found": it says
  that this computer is not in the mesh, and on which computer to disconnect the machine. A computer that is in a mesh
  that does not know the machine says the machine may already be disconnected, or this computer is in another mesh,
  instead of calling this computer outside the mesh. (#5259)
- Disconnect names the machine by its id, so it can no longer reach a machine of the same name in another mesh. (#5259)
- In Machines, the computer this app is connected to is no longer called "this host". (#5259)
- Doriterm finds herdr-core also where it is installed without the short name `hc`. (#5259)
- Escape clears the search field in Settings in Safari too. Until now the text stayed there. (#5408)
- A terminal opened while Usage analytics is off is no longer counted when its computer answers just after the setting is
  turned on again. (#5425)

### Known issues

- After a dropped connection, and now and then on an uneven one, a command typed right after Ctrl+C or Ctrl+Z may not be sent. The line before it can still be there, so check it before you type again. On Windows this can also stop a command that would have run correctly. (#5328)
- In fish, the button Send Ctrl+C, then type on does not always clear the old line. Check the line before you type. (#5328)
- On Windows, after the notice, the next command you type can still be cut off. Check the line before you press Enter. (#5328)
- On Windows over the relay, and on a real Windows 10 or 11 PC, this was not checked in the app: after a break, the new command can still join the old line. Check the line before you type on. (#5328)
- After such a break, "Type on" (F8) sends nothing: if the old line is still there, your next command goes on with it. "Send Ctrl+C, then type on" clears it first. (#5328)
- An assistant or a script that sends Ctrl+C and a command itself is not covered, and neither is a command typed while a paste of more than 16 KB or a file is still on its way: it can run joined to an older line. (#5328)
- In PowerShell on Windows, the start of a command typed right behind Ctrl+C can get lost while a program prints. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run later after the connection to it stalls. That holds for a machine added over SSH on this computer, over SSH on another of your computers, and with a command. Doriterm tells you, but cannot stop it there. Check the terminal before you type it again. (#5322)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If the connection stalls for about 9 to 11 seconds just after you typed, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a long break the notice can say that input may have arrived late although it was not sent. Look at the terminal. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If the computer goes to sleep within about a second of Enter, the notice that typed input may have arrived late can appear although the command ran in time. (#5375)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- If you have six or more computers and reload the page twice in a few seconds, the others can take up to about a minute to connect again. The one you look at is back at once. (#5414)
- If the connection between your computers drops right after you have joined several of them, it can take up to a minute before they reach each other again. (#5404)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On a computer without a graphics card, such as most virtual machines, dragging over text while the terminal is printing or updating usually copies nothing, and can copy more than you dragged over. Hold Shift while you drag. (#5153)
- On a computer without a graphics card, scrolling is slower while text is selected: about 400 ms between two frames instead of 200. (#5483)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)

Update all your computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

## v0.1.157 - 2026-12-26

When a connection breaks or stalls, Doriterm now refuses what you typed if it would arrive late, or tells you about it.
This works on the computer you are connected to and on your other computers. Known issues lists what it does not cover yet.
On a phone, Doriterm now tells you when letters may have been lost because the connection between two of your computers broke.
A space without tabs opens again, and one damaged space no longer hides the others.
Update Doriterm on both computers: a computer with an older version does not refuse late input.

### Before you update

- If you update straight from v0.1.154, read "Before you update" of v0.1.156 as well: most AI assistants, also those you
  paired before, can only read until you pair them again.
- If your computer or phone sleeps or loses its connection for more than 10 seconds while a large paste is being sent, Doriterm may no longer send the rest by itself, as v0.1.156 did. It tells you. Check the terminal before you press Enter, then paste only what is missing. (#5286)
- In the agent SDK, a call refuses an option it does not know, with the kind `usage`. A misspelled one used to be
  ignored, so a misspelled `dryRun` could start programs or enroll a machine. (#4851, #4854, #4866, #4881, #4994, #5013,
  #5068)
- In the agent SDK, `dt.sessions.restore` and `dismiss` need the person's own words in `asked` for a terminal the
  person opened. An `asked` without words is refused. (#5064, #5174)
- On the agent skill's command line, `sessions restore` and `machines exec` exit 1 when they failed on any session or
  machine, and reading a file that is not UTF-8 text exits 2, not 1. (#5022, #5041, #5083)
- In the agent SDK, some errors have another `kind`: `wrong_state` for a message the terminal refused,
  `outcome_unknown` for a `dt.bunshin` command that may have run, and `usage` for reading a file that is not UTF-8
  text. (#4831, #4832, #4939, #4948, #5083)
- In the agent SDK, `box.git.discard` keeps everything in `saved` itself, files git did not track yet included. A
  script that restores them from `<saved>^3` must use `<saved>`. (#4821, #4825)

### Terminal

- After a long break in the connection, the older output of a terminal is there again when you scroll back, also in a
  terminal that is new or had only a few lines. When some of it may be missing, a note says so. Before, lines could be
  missing or appear twice without a word. (#5290, #5293, #5296)
- Shift and a drag now select the same characters as a plain drag. The last one used to be left out when the pointer
  was already past its middle. (#5184)
- While you type, a character's echo no longer waits up to 16 ms behind a small answer of the host. (#5286)

### Reliability of input

- When the connection breaks or stalls, a key that would reach the terminal more than 10 seconds late is no longer typed.
  A pasted command that a stalled connection delivers that late is not typed either. This also holds when only the
  connection between two of your computers stalled. The computer the terminal runs on needs v0.1.157. Known issues lists
  the exceptions. (#5286)
- The terminal then says that your input was not sent, or that it may not have arrived. It takes nothing more until you
  press **Type on** or F8, so the rest of a line never runs without its beginning. Before, the rest of a paste could be
  lost without a word, and what you typed next went in right behind the gap. Ctrl+C is still sent while you are connected.
  (#5183, #5286)
- If the start of your line did arrive, you can also press **Send Ctrl+C, then type on**. While the computer cannot take
  it yet, the notice says that it waits. If it was not sent after 10 seconds, the notice says that too. (#5286)
- When the connection between two of your computers breaks while you type in a terminal on the other one, the terminal
  says that your input may not have arrived. Before, letters could go missing from the middle of a word without a notice.
  This also works on a phone and in a narrow pane. (#5286)
- "Typed input may have arrived late" appears when the connection stood still for about 9 seconds or more after you typed
  or pasted. A slow paste or a busy page does not bring it up. (#5286)
- When a program restarted while the connection was away for a moment, a command you typed for the old one is no longer
  lost without a word. (#5183)
- After a break, the first thing you type goes out one round trip later than before. (#5183)

### Phone

- With the keyboard open, a tap on an answer, a button or a row that omo draws over the terminal now works, and the
  keyboard stays. Before, the keyboard closed, the rows moved, and the tap could miss. The rows of omo's slash-command
  menu are also taller, so you can tap one without hitting its neighbour. (#4687, #5307)
- A tap or a click in the text of a document you edit in omo's view over the terminal places the caret there. Before, it
  ended the editing, also on a desktop. (#5307)
- Tapping a state in the command palette, such as Needs you, no longer raises the keyboard over the list it just
  filtered. (#1810)
- A pairing link to the address you have open, typed by hand into the code field without `https://`, is no longer looked
  up as if it were a code. The same goes for a `doriface://` link. (#1817)

### Workspace

- One space with a damaged name no longer hides all spaces of that computer. You can open, rename and close it like any
  other. (#5378)
- On the desktop, you can select a space without tabs. It offers a new tab, which opens in that space, or closing the
  space. (#5378)
- When the saved tabs of a computer cannot be read, Doriterm says which computer and why, on the desktop also while other
  tabs are open and on the phone's Spaces screen. The notice goes away once the tabs are read. (#2446)
- While the connection is down, New tab, both splits, Show inspector, Restore and the other controls that open a terminal
  wait. Each says why when you press it, starts nothing later, and comes back by itself. Without a network they wait at
  once. The press leaves the keyboard in the terminal. (#5085, #5135, #5152, #5294)
- When the connection is down, the machine lists and the status bar stop saying Connected, for this page's own connection
  and for the one to another computer. (#5135, #5314)
- The menu of a space on an offline machine says why Rename and Close wait. It also says how to remove a machine that is
  gone for good, together with its spaces. (#5264)
- A split, a file you open or a folder you move to in Files is no longer lost when you reload the page right after.
  (#5050)
- In Changes, on a slow connection, an earlier draft that is still being saved no longer replaces the commit message you
  are typing. (#5120)
- Coming back to the window twice on a slow machine no longer puts an older file list or older git marks over the newer
  ones. (#4858)
- After you drag a row in a list, the first Enter on a row opens it. Before, that Enter did nothing. (#5123)

### Settings and notifications

- Changes to the keys bar, shortcuts and terminal settings in one window no longer undo those made in another. From this
  version on, a window left open during an update also keeps what a newer version saved. (#5122, #5138)
- A change to the keys bar whose save failed is saved when you make it again. (#5121)
- When the browser closes the web app's storage, the next change opens it again. You no longer need to reload. (#4943)
- Turning notifications off while the app switches machines keeps them off, and opening their settings during a switch no
  longer brings the old machine's notifications back. (#4946)
- Asking Doriterm to forget your usage data no longer waits forever when the server stops partway through its answer.
  (#4972)

### Desktop

- The changes to updates below apply from the first update after v0.1.157: the version you have now installs this one.
- macOS: while an update is installed, the version you had stays beside the new one as "Doriterm (previous)" until the new
  one has started. If Doriterm is gone after an interrupted update, open it: it puts Doriterm back. If the new version
  does not start, open it too: it can go back to the version you had, and does not install the failed one again.
  (#5076, #5125)
- When **Restart to update** comes back on the old version, Doriterm says that the update was not installed. (#5188)
- Windows: when the installer of an update does not start, Doriterm stays open and says why, and you can press
  **Restart to update** again. If that happens as you quit, the next start says it. (#5309)
- Linux, installed from the deb: when you cancel the password prompt of an update, Doriterm says so and does not ask a
  second time. (#5070, #5099)
- When the system refuses an update, Doriterm no longer restarts by itself later to try the same one again. You can still
  choose **Restart to update**. (#5168)
- When the check for an update gets no answer, for example because the network is not up yet, Doriterm checks again after
  a minute, then after growing pauses. Before, it waited four hours. (#5274)
- After you choose another update channel, a release of the channel you left is no longer downloaded or offered. A
  release already offered stays offered. (#5167)
- When the disk is full, the desktop app keeps the settings it saved before. Until now the setting it was saving could
  fall back to its default at the next start. (#5364)

### Machine mesh

- A terminal on another computer that could not open while that computer was away opens by itself once it is back. You no
  longer have to press "Try again". (#5286)
- A device that joins your mesh shows up for approval at once, and the desktop app joins its own computer's mesh in about
  a second. Before, both could take ten seconds. (#5237)

### Host

- The host keeps running when herdr-core cannot be started for a moment, when a notification cannot be prepared, or when
  the program that reads its log goes away. Before, each of these ended it and dropped every connected device.
  (#4912, #5025)
- A host that is stopping always finishes, and starts nothing for a device that connects at that moment. (#4918, #4978)
- A terminal started right after the host connects to its core comes back after a core restart like any other. (#5029)
- Doriterm does less work in the background: for the status of a large mesh, for the git status of several terminals in
  one repository, and for the status bar. (#4913, #5028, #5332)

### Agents and MCP

- Updating Doriterm leaves its omo extension alone when the extension has not changed. When it has changed, the update
  waits until no omo session is open, so an open session no longer reloads it in the middle of its work. To apply it at
  once, press Update in Settings or run `doriface-host skill install`. (#5249)
- An assistant's file commands stay out of the state folders of the host and of herdr-core on every system.
- An assistant neither reads nor writes the documents of your mesh, its joins and its invites. `["mesh","status"]` lists
  the members and the waiting joins.
- On Windows the host keeps one copy of its log of remote calls at the first start.

### Known issues

- If the connection drops or stalls while part of a command is on the line, Ctrl+C may not clear it, and the next command you type can run joined to it. After a break, check that the line is empty before you type the next command. (#5328)
- If you paste several lines while the connection is away, they can still run by themselves when it comes back, even much later (and without a notice on an older Doriterm host). After a break, check the terminal before you type on. (#5183)
- If the connection breaks in the middle of a large paste, its beginning can stand at the prompt, and the next Enter runs it. Doriterm tells you. Press "Send Ctrl+C, then type on", then check that the line is empty before you type the next command. If that computer still runs an older Doriterm, the whole paste can arrive late without a notice. (#5183)
- On a machine you added by hand, what you typed, Enter included, can still run late after the connection stalls. Doriterm tells you, but cannot stop it there. After a break, check the terminal before you type on. (#5286)
- On a computer added by hand, pasted lines can still run after the connection between the two computers stalls and comes back, even when the notice says they may not have arrived. Check the terminal before you paste again. (#5342)
- On a computer added by hand, a large paste may arrive only in part or not at all if the connection stalls for 45 seconds or more. Doriterm tells you. Commands that did arrive have run. The last one may be cut and wait at the prompt: clear it before you press Enter. (#5286)
- On another computer, Doriterm may say input may not have arrived although it ran late. Check the terminal before you type it again. (#5286)
- After a large paste, Doriterm can say it may not have arrived although all of it did. Check the terminal before you paste again. (#5286)
- If you typed within about a second before the connection stalls for about 9 seconds or more, Doriterm can say "Typed input may have arrived late" although it arrived in time. (#5286)
- After a break of about 7 seconds or more, what you typed at its start may not be sent. Doriterm tells you. (#5286)
- If you type just as the connection to another of your computers goes silent, Doriterm can take about 20 seconds to tell you. (#5286)
- If another of your computers is a virtual machine that gets paused, or runs its host in WSL on a laptop that sleeps, what you typed just before, Enter included, can still run late. Doriterm then says so. Check the terminal before you type on. (#5371)
- If your computer sleeps while something you typed is still on its way to a doriface-host in WSL on the same computer, it can run after waking up. Doriterm may say nothing, or say that the input may not have arrived although it did. Check the terminal before you type it again. (#5375)
- In Firefox, the status bar can show nothing during an outage. Settings, Machines shows Reconnecting. (#5402)
- On Windows, the app can't use a doriface-host that already runs by itself. It asks you to quit that host first. (#5370)
- Joining a computer can fail with "handshake failed" when Doriterm was opened on the inviting computer after the link was made. Create a new link with the app already open there, and use that one. (#5398)
- On a Mac, a computer you have just joined can take about half a minute to appear. Sometimes it is still missing after more than three minutes. This was seen when `doriface-host` runs by itself on the computer that made the link, for example as a service: restart it on either of the two computers. (#5404)
- A computer whose name is longer than 64 characters can't be connected as an AI assistant. The message speaks of a wrong key. Give the computer a shorter name first. (#5344)
- The very first terminal after "Use this computer" can stay empty or close by itself. This is rare and older than this version. Quit Doriterm and open it again. (#5210)
- On your own computer, if the network stalls without breaking, Doriterm can keep showing Connected for up to about 45 seconds. It can take longer, sometimes over a minute, to tell you that your last input was not sent. (#5149)
- After a long stall, the notice can say that the start of your line arrived when nothing did. Look at the terminal. (#5286)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your settings and open terminals are kept when you install it again. (#5077)
- If you change a commit message back to an earlier wording while it is being saved, the newer wording can come back. Check the message before you commit. (#5120)
- If you have six or more computers and reload the page twice in a few seconds, it can take about a minute to connect again. It can then ask you to pair this device again. You do not need to: wait a minute and it connects by itself. (#5414)

Update both computers; a host before v0.1.157 does not refuse late input and may not show a notice for late pasted lines.

### Agent SDK and skill

#### Terminals, agents and browser panes

- Sends racing with one `key` type the text once. A send that was refused before typing, or had a wrong argument, can be
  sent again with the same `key`. (#4835, #5058)
- `term.kill()`, `term.close()` and `dt.agents.stop()` no longer fail on a terminal started with `removeOnExit`, and two
  `term.remove()` calls at once both succeed. (#4833, #5059)
- `exec_command` no longer returns an older command's output and exit code when a machine's terminal ids started over.
  (#4845)
- A command that finished while the machine's disk was full is reported with its result instead of hanging, and a failed
  large write no longer leaves a hidden partial file. (#4996)
- A command whose terminal was closed from outside keeps the output it had printed. (#4997)
- Following a command's output no longer garbles Korean and other multibyte text, and very long typed text arrives
  undamaged. (#4982)
- `dt.events()` always yields a `snapshot` after `missed`, and a script that ran one long synchronous command keeps its
  event stream. (#5006)
- `dt.agents.answer()` types its answer into a blocked terminal, and tells a program's next question apart from the one
  it answered. (#4870)
- An agent whose tool or sub-agent needs you reads `blocked`, and one that never reported reads `unknown`, as in the app.
  `dt.agents.waiting()` lists the blocked ones, each once, also when `on` names a machine twice. (#4889, #5133)
- `dt.agents.stop()` no longer leaves an agent running when a sub-agent was started with `removeOnExit`, and it ends
  siblings together. (#4879)
- `dt.browser.stream()` waits while a person has the pane focused, wherever the script runs, for up to `focusWaitMs`. It no
  longer keeps a script alive for minutes. A failed `dt.browser.connect()` gives the pane back. (#5007, #5066)
- Writing to a browser pane that the person closed fails at once. It used to hang, or to report a half-sent message as
  sent. (#5057)
- `box.stats()` still reports load and memory when `docker` or `omo` hangs for good, and a stream that times out no
  longer keeps the script alive. (#5024)
- `machines.fanout({ timeoutSeconds })` and a browser's `focusWaitMs` and `answerMs` no longer end at once when they are
  longer than 24.8 days. (#5082)

#### Files and git

- `files.glob` no longer misses files beside a large subfolder or in a linked one, and `files.grep` returns its matches
  with a `skipped` list instead of failing over one unreadable folder. (#4980)
- `files.list` lists 20,000 files in under 0.1 s instead of about 30 s. A listing too large for one reply is now an error
  instead of being cut without a word. (#4931)
- `files.readBytes` and `files.fetch` answer `file_changed` when a file was replaced while it was read, small files
  included. They used to return a mix, or the wrong version. (#4981, #5081)
- `files.fetch` no longer hands over a corrupt file after an earlier fetch was killed, and fetching the same file several
  times at once works. (#4936)
- For a file that is not text, `files.read` names `files.readBytes` as the call to use. (#5083)
- Two worktrees of a repository that call `box.git.discard` at the same time both keep every change. (#4825)
- `git.status` takes 0.04 s instead of 11 s with 5,000 untracked files, counts renamed and first-commit files, and
  `git.diff` takes every path it lists. (#4960)
- Git writes work again once a core that was down is back, without a new machine handle. (#4959)
- A host file or organize config that cannot be read, or lies in a folder that cannot be entered, is the error
  `file_unreadable` with its path. (#5137, #5156)

#### Window, spaces and panes

- Many window changes made at once all land, also from several agents, instead of failing with `conflict`.
  (#4893, #5101)
- Undo takes the newest window change back first, also when two sessions changed the window at once, and two undos at once
  take back two changes. (#4883, #5018)
- Undoing a pane move between two tabs no longer shows the pane twice or drops it. Undoing a hide never shows a terminal
  twice, and undoing a shown tab keeps the panes you added to it since. (#4874, #4875, #5018)
- A change made to the person's own terminal on their words can be undone in full. (#4874, #5174)
- A session that stalled no longer brings back a journal lock another session had released, which held up window history
  for a minute. (#4899)
- `workspace.show` refuses a terminal another space already shows and names the `move` that takes it there. It used to add
  a second tab. (#4904)
- `workspace.show`, `panes.open` and `split` refuse a terminal that has ended. They used to show it. (#4909, #5088)
- `viewer.scrollTo` refuses a position that is not finite, and the Files calls accept a path with a doubled slash after
  the folder. (#5088)
- Opening a file or page again after zooming, turning a page or going to a line keeps its pane. It used to add a second
  one. (#4897)
- A palette action given a pane address runs in that pane's window and tab, a split starts its shell on that pane's
  machine, and `palette.run` opens in the `space` it is given. An unknown `side` of a split is refused, and `beside` works
  with a pane on another machine. (#4882, #5018, #5113)
- A refused palette split or New tab, and `workspace.open` calls that race for one folder, no longer leave a shell running
  that no tab shows. (#4910)
- A lane hidden by one session and shown by another at once keeps the labels of where it is. `organize` still finds a
  lane's space after its tab was renamed: the space it was started for is kept in a `dori.space` label. (#4895, #4905)
- A space can be renamed, moved or removed by its id, so unnamed spaces can be told apart. Opening a pane in a space whose
  name two spaces share is refused. It used to pick the first one. (#5061, #5306)
- A space or tab name, or a space folder, that is not text is refused before anything is written. (#5383)
- `dt.files` calls keep the folder you last had open on each machine, and `dt.files.reveal()` always shows its file.
  (#5060)
- Repeating `viewer.select` or `files.expand` writes nothing. Each repeated select used to take an undo entry. (#4906)
- Two `git.show` calls at the same moment leave the diff pane and the Changes list on the same file. `git.show` and
  `panes.open` leave a diff pane beside the person's own terminal alone without their words. (#5136, #5155)
- A page shown through another machine is not taken for the local page. (#5155)
- Refused window calls name the right machine and value. (#5137)

#### Stopped sessions

- `dt.sessions.restore` returns a result for every address. One failed start no longer hides the programs that did start.
  (#4880)
- `dt.sessions.restore` starts a stopped session once, also when it is named twice, runs again, or another caller is
  starting it. The row then says `already_restored` and names the terminal. (#5117, #5132)
- `dt.sessions` finds and restores the pane in this window that shows another machine's stopped terminal. (#4894)
- `dt.sessions.restore` starts a stopped xonsh, elvish, ion, PowerShell or cmd again, as the app does. (#5067)
- `dt.sessions.dismiss` of a record that is already gone counts as done. (#5117)
- `dt.sessions` calls refuse a machine the core does not know, and `dt.sessions.list()` names a stopped session without
  terminal control sequences, as the app does. (#4854, #5170)

#### Mesh and host status

- Enrolling two machines, at once or one after the other, works: each waits for the other's invite to be used, and neither
  call returns the other machine or fails with `ambiguous`. (#4998, #5039, #5087)
- A Mac whose `python3` cannot run can be enrolled. (#5039)
- Enrolling a machine no longer leaves a temporary entry in the machine list without saying so when the connection to hc
  drops. (#5000)
- A mesh revoke preview shows the host's warnings, and `mesh.previewRevoke()` takes a hostId that another member has as
  its name. (#4994, #5040)
- Leaving a mesh while the others are offline reports the result instead of a timeout. (#4994)
- `dt.mesh.status()` and `dt.mesh.enroll()` report the host's own reason when its mesh state cannot be read.
  (#5001, #5074)
- `dt.host.status()` reads the relay state from the log of the service that is installed on Linux, and says when the host
  is running but does not answer. It still answers when the machine is busy, has no `journalctl`, or its log cannot be
  read. (#5002, #5003, #5038, #5113)

#### `dt.bunshin`

- A running client reaches a renamed machine by its new name, and `dt.bunshin.events()` names the right machine after two
  machines swapped names. (#4824, #5035)
- A command that may have run is never reported as safe to retry, also with a limit above 600 seconds on a busy machine.
  It could run twice before. (#4939, #4948, #5032)
- A command that passes its time limit returns what it printed, and `wait({ until })` and `status()` return all of a
  command's output. Output from more than 10 seconds before the end used to be missing. (#4961, #5014)
- On a machine without Bun, `status()` after `kill()` keeps the last output, also after a second `kill()`. (#5037, #5079)
- Commands may run longer than an hour. One without a time limit is waited for until the machine ends it. (#5012, #5034)
- 16 commands at once on one machine all run. More than 8 used to fail. (#4988)
- A fanout target that is reported as timed out no longer starts its command afterwards. (#4964)
- A task that runs one step name more than once can be driven again with its own journal. A step refused by a busy machine
  can be driven again at once, and a full disk neither turns finished work into a failure nor ends the program that runs
  the steps. (#4967, #5033)
- An argv runs its own program instead of a shell builtin, and one interrupted message no longer blocks its topic.
  (#5012)
- Writing the same large content to several files on one machine at once works. All but one of the writes used to fail.
  (#4989)
- `files.read` in a task refuses a file that is not text (`usage` / `not_text`) instead of returning changed characters,
  and reads and edits keep a file's byte order mark. Reading a file above 10 MiB says that a task reads at most 10 MiB and
  how to read it instead. (#5083, #5142)
- `files.glob` and `files.grep` take a `limit` above 10,000, as `dt.machines` does, and a limit that is no count is
  `usage`. (#5134)
- A script that listens to `dt.bunshin.events()` keeps running, with a warning, when one machine stops or has no Bun. It
  ends as soon as it closes, and any number of listeners use one exec slot per machine. (#5015, #5016)
- A long-running client keeps working after a newer SDK version cleaned up the code it had installed on a machine, and one
  call from an older version no longer moves a machine's worker back to old code. (#4986, #5036)
- Updating the skill while a script runs no longer breaks the next new machine, and an update that does not touch the
  remote program no longer reinstalls it. (#4987)
- The SDK starts about a quarter faster: `dt.bunshin` loads when a script first uses it. (#5017)

#### Skill, command line and MCP server

- The skill gives a new agent its first task at launch, so it is no longer lost while the agent boots. (#5013)
- A message to a waiting agent no longer makes the documented loop interrupt its worker, and the job examples close only
  the jobs the run started. (#4992)
- The teardown example refuses to remove a home folder, a parent of one, or a folder it cannot check. (#4846)
- The checkout example no longer says that an existing file is missing, and the skill no longer says that the app marks the
  lines `dt.viewer.select` keeps. `gotoLine` and `find` show a person where to look. (#5069, #5171)
- On the command line, flags take the plain values their help shows, and `--pick` says when a field does not exist.
  (#5020, #5041)
- In the MCP server, cancelling a call ends its command, `mesh_invite` works with a scope, `mesh_member` exists, and
  `viewer_select` with only one line is refused. (#5010, #5021)

## v0.1.154 - 2026-12-24

### Workspace

- Swapping panes or moving a divider just as the connection closes is no longer undone or doubled after the reconnect.
  When another device changed the layout meanwhile and Doriterm cannot tell whether your change was saved, it says so. The notice about
  a moved machine says so too. (#4826)
- With many terminals open, an agent that starts or finishes working no longer makes every terminal draw again.
- The command palette opens sooner: opening it no longer draws the whole workspace first.

### Machine mesh

- A machine that is online but answers no new connection connects to the relay again by itself after about a minute, as
  long as nothing else is connected to it. Devices that had been failing to reach it for minutes then come back by
  themselves. If that does not help, it waits longer each time. (#4095)

### Pairing from a phone

- A computer you pair in one window stays paired when another open window saves its own settings. (#4814)

### Phone

- Opening a tab from a space no longer draws the space's screen again underneath it.
- Opening an agent from a long list answers the tap sooner: the list it covers is no longer drawn again.

### Desktop app

- On a Mac, the microphone and speech recognition prompts no longer promise that audio never leaves the Mac. For a
  language macOS can't recognize on the Mac, dictation can use Apple's servers, and Doriterm asks you first. (#5250)

### Known issues

- **The very first terminal after "Use this computer" can stay empty or close by itself.** This is rare and older than
  this version. Quit Doriterm and open it again. (#5210)
- If the connection drops while a large paste is being sent, part of it can be lost without a notice (#5183). After a
  large paste, check that it arrived in full.
- If the connection is cut while a large paste is being sent and you keep typing, the paste can arrive shortened with
  your keys right behind it, without a notice. Check a large paste before you press Enter. (#5183)
- When a machine that had stopped answering connects again by itself, the rest of a large paste that was on its way to it
  is missing, without a notice. Check the paste before you type on. (#5183)
- When the network changes without the connection being reported as lost, for example on a laptop that leaves its Wi-Fi,
  it can still take up to 45 seconds until typing reaches the terminal again. (#5149)
- If an update is interrupted, the app can be missing afterwards. Download it again from this page and install it. Your
  settings and open terminals are kept when you install it again.

## v0.1.153 - 2026-12-24

### Terminal

- Typing no longer waits while a file is sent to a terminal of the computer you are connected to, and the file still
  arrives when the connection drops for a moment. Sending a large file takes longer over a distant connection. A file for
  a terminal on another machine still goes in one piece. (#5063)

### Desktop app

- The first screen comes after two seconds at the latest, also when the app's own storage does not answer. Before, the
  window could stay empty. (#5208)
- The question about diagnostics comes with the first screen of a new installation. Before, it opened a moment later over
  "Use this computer", which you may just have been pressing. (#5210)

## v0.1.152 - 2026-12-24

### Terminal

- What you type while the connection is away is no longer lost without a word when it stays away for more than a minute:
  it goes to the new connection if that opens within ten seconds, and otherwise a notice says that it was not sent.
- When the connection is lost just after you typed, a notice says that the last keys may not have arrived. They are not
  sent a second time, and nothing typed after them reaches the terminal without them.

### Desktop app

- After the app was ended by force (a crash, Task Manager) just after "Use this computer", its next start opens this
  computer's terminals again. Before, it could say "Cannot reach your host" at every start. An app that is already in that
  state recovers when you start it. (#5208)
- The background program the app starts for this computer ends with the app, also when the app is ended by force. (#5208)

## v0.1.151 - 2026-12-24

### Terminal

- A dictation started in the first terminal of a new workspace goes on when its tab is saved. Before, it could stop without
  a word. (#5193)
- With "Trim trailing spaces" off, copying a selection keeps the blanks after each line again.

### Browser

- After a page in a browser pane has closed itself, the pane opens the next address you type and Doriterm quits as usual.
  (#5175)

### Host

- The host keeps running when the core stops or restarts while a paste or a file is on its way to a terminal. Before, it
  could exit, and every device lost its connection.

### Pairing

- The code in Pair a device stays valid while the app adds its own window to your mesh in the background. Right after the
  start it could be replaced a moment after it was shown. (#5180)

## v0.1.150 - 2026-12-24

### Terminal

- A file path no longer stays underlined when Cmd or Ctrl is released before the file has been found. (#4830)
- A link or file path after an emoji on the same line is underlined and opens on its own characters, no longer shifted to the right. (#4937)
- Copying several selected lines keeps each on a line of its own, without the blanks after it. Until now they came out as
  one long line. (#5163)
- Dictated text, a picked emoji or a suggested word ends the terminal's
  selection, as typing a key does. (#5160)

### Workspace

- When another device closes the terminal you are typing in, or its program crashes, the rest of your keys no longer go
  to the next one. A notice says so, and the next terminal gets the keyboard once you click it or pause. (#5151)
- A new tab whose terminal takes a while to start no longer takes the keyboard while you type in another terminal; it
  opens behind. (#5150)

### Phone

- Holding a finger on an emoji in a terminal selects the whole emoji, so copying it no longer gives a broken character. (#4944)

### Web app

- Copying a terminal selection that holds only spaces leaves the clipboard as it was. It used to empty it. (#5103)
- Selecting part of a link that holds Korean, Chinese or Japanese text or an emoji now highlights just the selected
  characters. The highlight used to cover the whole link, or to miss the part you selected. (#5102)

### Desktop updates

- Homebrew: `brew upgrade` and `brew install` now say to quit and reopen Doriterm when it is open. Homebrew never closes the app, so the old version stays until then. (#3360)

## v0.1.149 - 2026-12-24

### Web app

- Sending a file to a terminal on another machine no longer says the file was not sent when the line to that machine drops. It says the file may not have been sent, and that it is worth checking before sending it again. (#5071)
- Select all and a block selected with Alt+drag now show in the terminal like any other selection, with the text readable. On a graphics card nothing was marked, and without one the text was covered. (#5127)

### Desktop updates

- Windows: when the downloaded installer cannot be opened, for example because another program has locked it, Restart to update says so and works again when you retry. Before, Doriterm quit without a word and stayed on the old version.

## v0.1.148 - 2026-12-24

### Web app

- A page opened just before or during a release keeps working, instead of showing "Doriterm stopped drawing" when it needs a part of the app that the release replaced.

### Desktop updates

- Switching between stable and beta while Doriterm is already checking for an update now checks the channel you picked.
- A finished update download is kept when the network drops just before it is checked, instead of being downloaded again.
- Linux and macOS: when an update cannot be installed, Restart to update now says so and works again when you retry. On Linux that happens, for example, to an AppImage in a folder you cannot write to. Before, it did nothing until the next launch.

### Reliability

- In the agent SDK, a message with a `key` that was refused because the program was still starting is typed when it is
  sent again. It used to be answered as a `duplicate` and never typed. The error is now `busy` / `still_starting`, not
  `unreachable`. (#5104)

### Desktop app

- Connect a device, AI agent: once the agent has used its invite, the dialog says that it waits for your approval. Before, it said that this computer's host did not answer.
- Windows: when an update that installs without a window, such as when you quit, did not fit on the disk, Doriterm says so once at its next start, with the space it needs and the space that was free. Before, it was refused without a word.

## v0.1.147 - 2026-12-24

### Terminal

- A `localhost` link of another machine opens a small menu that names the machine, with **Open on this device anyway** and **Copy link**.
- On a phone, the menu of a link stays above the key bar.

### Workspace

- Renaming a tab that shows its agent's title starts with that title, selected, instead of an empty field. Left unchanged, it
  is not saved, so the tab goes on following its agent. Thanks to @jidankim for the report. (#5026)
- A split or a closed tab is no longer lost when you make it just as a longer connection drop ends and the layout is being read again. "The layout was not saved" no longer appears then either, also when you changed nothing. (#5098)

### Web app

- With Copy on selection on, double-clicking a Korean word in a terminal no longer empties the clipboard, and a double-click always copies the whole word that is highlighted. Paths, addresses, names with a hyphen and mixed text used to be cut short. (#5103)
- When the connection drops while a file is being sent to a terminal, the warning now says the file may have arrived. It used to say the file was not sent, which could be wrong.

### Reliability

- In the agent SDK, a `dt.bunshin` task that edited a file can be driven again: the edit answers its stored outcome. (#4968)
- In the agent SDK, the folder limit of a task's capability token covers every file operation.
- Sending a file to a terminal through the relay no longer fails or reconnects when something was sent shortly before.
  (#5062)
- A terminal stays open when the relay connection drops while you type or while output is on its way. Before, the app sometimes had to open it again. Large files, or many at once, can still fail when the connection drops while they are being sent. (#5089)

### Desktop app

- Windows: a first install that does not fit on the disk is refused before anything is changed, as an update already was. It needs about 1.3 GB of free space while it installs. Before, it stopped half way and left a folder behind.

### Browser

- A `localhost` link opens on the machine it belongs to; otherwise the browser pane names that machine.

## v0.1.146 - 2026-12-23

### Workspace

- An agent's approval card is shown only with its own terminal. (#4974)

### Web app

- A Markdown file in the viewer shows images from its own project. (#4958)

### Reliability

- When a stopped terminal is restored, a shell script or a shell command waits at the prompt for you, in the Sessions pane and in the agent SDK. (#4848)
- In the agent SDK, `mesh.join()` takes the whole `doriterm join …` command, a quoted link or a web link. (#4857)

### Desktop app

- Linux: an AppImage update that fails while it is installed no longer deletes the app. While an update is being installed, the version you had is kept beside the app in a file whose name ends in `.previous.AppImage`. It goes away once the new version has started.
- If the app is gone after an update on Linux, macOS or Windows, download it again from the release page. On Linux this can still happen with the update to this version; later updates keep the version you had.
- Windows: an update that does not fit on the disk is refused before anything is changed. The installer says how much space it needs, and the version you had stays and starts again. Before, a full disk could leave you without the app.
- Windows: an update needs about 790 MB of free space. With less, it is skipped and the version you had stays. An update that runs when you quit is skipped without a message.

## v0.1.145 - 2026-12-23

### Workspace

- The Changes panel no longer says that agents need your OK for git when the connected herdr-core cannot check that. It now says that they can change the repository without asking you. (#5052)

### Settings

- A question about a speech engine no longer starts anything once you have picked another engine. (#5030)
- The speech engine you choose now holds in every open tab. A dictation another service is hearing ends at once, and the
  words it already heard are offered to edit.
- Appearance and link choices are no longer undone by another open tab.

### Browser

- **Open through mesh** is offered only when herdr-core can open another machine's page. No released herdr-core can yet, so
  the browser pane says that instead of showing a button that does nothing.

## v0.1.144 - 2026-12-23

### Terminal

- A second browser that only loads a terminal, with nobody using it, no longer takes the terminal's size, so the text in
  the app does not shrink. Thanks to @uhoyeun-code for the report. (#4794)

### Phone

- The last line stays at the bottom when a font finishes loading as you unfold a phone and quickly fold it back. (#4816)

### Desktop window

- Reloading the window while herdr-core is being installed and starting the install again joins the one that runs, and shows
  its steps to the end, instead of starting a second install beside it. (#4768)

### Notifications

- Notification settings no longer stay busy forever when a machine stops answering. (#4977)
- After a reconnect, notifications about the pane you are looking at are held back again. (#4990)

### Browser

- A site typed into a new browser pane that was set to another machine's localhost now opens. The pane used to load
  this computer's own localhost instead. (#4984)

## v0.1.143 - 2026-12-23

### Terminal

- Editing a copy of a blank cell no longer changes empty spaces in other terminals. (#4812)

### Workspace

- Swapping panes or moving a divider as the connection drops for a moment is applied once, not twice. (#4811)

### Reliability

- In the agent SDK, a stream closed right after a write delivers all of it. Writes no longer mix, opening one
  has a deadline, and an error thrown in `onData` reaches the caller. (#4805)

## v0.1.142 - 2026-12-23

### Terminal

- The native omo composer's caret now shows, and blinks, only in the focused pane. It used to appear in every pane that
  had a composer open, so with several panes side by side each one looked like it was taking input. (#4788)

### Website

- The README, the getting-started guide and get.doriterm.com offer the ARM64 app for Windows on ARM. (#4744)

### Reliability

- In the agent SDK, `box.stats()` still reports load, memory and disk when a machine's docker daemon
  hangs, and answers about 45 ms sooner. (#4799)
- In the agent SDK, large command output and large files arrive faster: 8 MB of output in 155 ms instead
  of 242 ms. (#4800)
- In the agent SDK, a call whose connection drops before the answer is now `outcome_unknown` and says to read
  the state first. It used to say "retry", which could start the same program twice. (#4804)

## v0.1.141 - 2026-12-23

### Terminal

- Submitting a question card with one single-choice question in a natively drawn omo session now answers the question.
  Other cards still leave the picked text in the composer. (#4777)

### Phone

- A phone that joined its mesh with a release from before 27 November and has not opened the app since says that its keys
  cannot be read right now, instead of showing Join a mesh, when it starts while it cannot read them. It opens the mesh
  again once they can be read. (#4784)

## v0.1.140 - 2026-12-23

### Terminal

- An unrecognized APC command (private message, status report, or application APC) carrying UTF-8 text no longer
  leaks fragments of its payload onto the grid as literal characters. A continuation byte in the C1 range (0x80-0x9F,
  common in multibyte text such as Korean) ended the APC string early, and everything after it until the real
  terminator printed as plain text; the native omo surface's own DSP protocol hit this whenever a reply carried
  non-ASCII content. A raw 0x9C (8-bit ST) no longer ends an APC, PM or SOS string, which already matches how OSC and
  DCS behave here; the 7-bit `ESC` followed by a backslash still does. Thanks to @rhdtl78. (#4772)
- Quitting omo in a pane that draws omo natively, on a remote machine's tab too, no longer leaves the terminal's last
  reply typed at the shell prompt. (#4779)

### Machine mesh

- A computer whose connection to the relay hangs while opening tries again after 10 seconds and logs why. It used to stay
  unreachable for up to 75 seconds, for example right after an install or a network change. (#4770)

### Phone

- A phone that cannot read its saved keys for a moment, as can happen while it is locked, keeps its mesh and opens it
  again once the keys can be read, instead of deleting the pairing and asking for a new invite. (#4755)

### Windows

- On Windows on ARM, the ARM64 app opens the computer's own terminal: it brings a herdr-core built for that processor. (#4744, #4782)

## v0.1.139 - 2026-12-23

### Workspace

- Installing herdr-core on a new computer no longer stays on an early step when the last ones arrive with its answer.
  (#4765)

### Desktop window

- Windows: dictation also loads on a PC without the Visual C++ runtime. (#749)

## v0.1.138 - 2026-12-23

### Terminal

- On Windows, Ctrl+C or another Ctrl+letter chord pressed in the middle of a Korean syllable reaches the program
  once. It arrived twice. (#748)

### Website

- The README's download section links only to get.doriterm.com and says how to go on when a download stops in Safari. (#4732)
- The README, the getting started guide and get.doriterm.com recommend the x64 installer on Windows on ARM: its app opens the
  computer's own terminal there, which the ARM64 app cannot do yet. (#4744)

### Desktop

- On Windows, dictating in a language without an offline recognizer, such as Korean, now says plainly that it doesn't work
  on this PC and that you can dictate in English. (#749)

## v0.1.137 - 2026-12-23

### Terminal

- Turning on "Draw omo natively" now takes effect in an omo session that is already running, instead of the next time omo
  starts. Thanks to @rhdtl78. (#4681)

### Phone

- A phone in landscape shows terminal lines above the keys while the keyboard is open: the header makes room for them and
  comes back when the keyboard closes. (#4745)

### Native apps

- The Android app no longer logs an error at every start, and saving notification settings works while notifications are
  off. (#4740)

### Windows

- On Windows on ARM, **Use this computer** in the x64 app no longer reports a failed install when only the clean-up of
  its download failed. The ARM64 app, which cannot run terminals there yet, says so and links the x64 setup. (#4744, #4746)

### Website

- get.doriterm.com shows the Homebrew command that installs the Mac app: `brew install --cask code-yeongyu/tap/doriterm`. (#4737)
- The README and get.doriterm.com say that Doriterm cannot open the computer's own terminal on Windows on ARM yet. (#4744, #4748)

### Desktop

- Dictation in the Windows app starts. Every attempt used to end with "Speech recognition is turned off", whatever the
  language. How well it hears a real microphone is still being tested, and Korean is not available there yet. (#749)
- When the computer's speech recognizer fails to start, the app shows the recognizer's own message instead of saying that
  speech recognition is turned off. (#749)

## v0.1.136 - 2026-12-22

### Machine mesh

- Ending a session on another machine finishes sooner: its removal is sent together with the kill instead of after it,
  once that machine runs this version too. (#1271)

### Windows

- Dictation is in the Windows app for the first time: every earlier release was missing the part that recognizes speech.
  Speech stays on the computer. It is tested with recorded speech, not yet with a microphone. (#749, #4734)

## v0.1.135 - 2026-12-22

### Desktop window

- On first start, the app no longer shows a "wants to join" card for itself for a moment. Another device that asks to join
  still shows one. (#4731)

### Windows

- Known problem: dictation does not work in the Windows app, because the part that recognizes speech is missing from this
  build, as it was from v0.1.133 and v0.1.134. The repair is planned for the next release. (#749)

## v0.1.134 - 2026-12-22

### Workspace

- With Doriterm open in two tabs, changing a sidebar choice in one (a space colour, a folded machine or agent, the sort
  order) no longer undoes what the other tab changed. Thanks to @Akarshkushwaha. (#4716)

### Reliability

- Reduced background process creation in the host by reusing one persistent `hc connect` connection for git-facts polling instead of spawning a new child every 5 s. Thanks to @jidohyun. (#4661)
- Reduced background process creation in the host by reusing one persistent `hc connect` connection for mesh status publishing instead of spawning a new child every 10 s. Thanks to @jidohyun. (#4662)

## v0.1.133 - 2026-12-22

### Desktop window

- When the app disconnects from the host on the same computer on purpose, the host now sees a normal close instead of one
  without a reason. Thanks to @Akarshkushwaha. (#4718)

## v0.1.132 - 2026-12-22

### Desktop window

- On a computer without herdr-core, **Use this computer** now installs it and opens the workspace, with the steps on screen,
  instead of showing an error and asking for a second click. (#4720)

### Settings

- Settings > This device > Build no longer shows the last release's number for a newer build of the web app: it now says,
  for example, `0.1.130-dev` with the commit. (#4697)

## v0.1.131 - 2026-12-22

### Terminal

- The dock's tok/s meter no longer dips right after a new assistant message starts; it keeps the prior message's
  final rate until the new one finishes and computes its own. Thanks to @rhdtl78. (#4679)
- A long stat in the dock (a cost, a tok/s rate) at a narrow phone width now moves whole to a new line instead of
  squeezing in place and breaking its own text mid-word. Thanks to @rhdtl78. (#4680)
- Sending `/model` or `/thinking` in the native omo composer opens Doriterm's own picker instead of a panel that only the
  plain terminal view could show. Thanks to @rhdtl78. (#4683)
- The model picker's provider group list always shows an icon now - an unrecognized provider mark falls back to a
  neutral glyph instead of a blank space. Thanks to @rhdtl78. (#4685)
- A finished turn's own prompt and reply stay visible now; only a run of tool calls between messages folds, and
  only once it is no longer the live turn. Thanks to @rhdtl78. (#4688)
- An assistant reply's GFM table (a header row, a `| --- |` separator, then body rows) now renders as a real table
  in the native omo composer instead of the raw pipe-and-dash syntax. Thanks to @rhdtl78. (#4694)
- A new terminal no longer shrinks to 80 columns and 24 rows when its view opens before the machine has confirmed the
  start: the page now opens one connection per new terminal, at its real size. (#4695)

### Workspace

- Dragging the line between two panes now shows both sides' shares, and the line lands on halves, thirds and the lines
  of neighbouring rows and columns when it comes near them, so a 2x2 grid lines up. Hold Alt to move it freely. (#4703)

### Desktop window

- Dictation keeps the words it showed while listening when the recognizer ends with an empty result, instead of dropping
  them with "Didn't catch anything". Thanks to @iamwoosunglee-boop. (#4706)

## v0.1.130 - 2026-12-22

### Terminal

- The native omo composer's slash-command menu no longer stops at 8 matches: it sends every matching command and
  scrolls vertically (with arrow keys, wheel, and touch), keeping the highlighted command in view. Follow-up to
  #4676 by @rhdtl78. (#4684)
- A pasted image in the native omo composer now shows as a labeled square card in a row above the input, instead
  of sitting as bracket noise (`[Image #1]`) in the middle of the message; click a card to drop that one attachment. Thanks to @rhdtl78. (#4676)
- The native omo composer now offers a slash-command menu: typing `/` and a few letters opens a live, filtered list
  of omo's own commands and the session's own registered commands, navigable with the arrow keys and accepted with
  Enter, Tab or a click. Thanks to @rhdtl78. (#4676)

### Web app

- Fix render-time ref mutations, repeated Popover document listener re-subscriptions, unmemoized list context values, and O(n^2) selection lookups in DSP components, and add fast-check property-based tests for terminal stream parsers and output pacing. Thanks to @jidohyun. (#4665)

## v0.1.129 - 2026-12-22

### CI

- `Update the Homebrew cask` in `release.yml` now skips the cask update with a visible warning and a summary note
  (`cask NOT updated`, #4653) when `vars.HOMEBREW_TAP_APP_ID` is not configured, so published releases end green
  while staying fail-closed once the tap app is configured. (#4677)

## v0.1.128 - 2026-12-22

### Terminal

- The native omo surface's transcript is quieter: a finished turn (a prompt and the assistant's full reply) folds to
  one line, reopening on click; a running tool call or an in-progress Thought stays expanded and collapses on its own
  once it finishes. The always-shown Goal row is now a small badge, visible only while a goal is active, with its
  text in a popover on click; a new badge shows the count of the session's own subagent tool calls still running,
  with each one's status in a popover on click. Thanks to @rhdtl78. (#4664)

## v0.1.127 - 2026-12-22

### Terminal

- The native omo composer's cursor is visible again (a missing `--color-term-cursor` token had left it invisible),
  and a pending question now surfaces as a card you can answer by picking a choice (it fills the composer; send it
  to answer) or by typing your own reply. (#4660)

## v0.1.126 - 2026-12-22

### Settings

- Desktop Settings ("Other devices", pairing offers, MCP clients, and mesh management) now talk directly to an already-running `doriface-host` service over its peer-uid-guarded control socket instead of failing with `already-running` or opening unused single-use pairing offers. (#4669)

## v0.1.125 - 2026-12-22

### Terminal

- The native omo composer now tracks the real editor cursor position instead of staying pinned to the end of the text, and renders live Hangul and CJK IME preedit text inline at the cursor while composing. (#4658)
- The terminal cell width probe now snaps sub-layout-unit (`2^-16 px`) rounding noise to the 1/64 px layout grid before storing `--term-cell-width`, keeping DOM preedit overlays aligned with the native WebGL atlas cell width. (#4667)

### Reliability

- Reduced background CPU and process-creation load in the host's resume watcher by checking owner processes in a single batch without spawning `lsof`. (#4656)

### CI

- `From zero` and `CI` now share the same core-bounded Playwright worker budget (`e2eWorkers`), `From zero` shards its clean-room contributor Web e2e suite across four parallel runners, and `direct-path.test.ts` decouples its direct-routing check from the 300 ms wall clock. (#4667)

## v0.1.124 - 2026-12-22

### Machine mesh

- Shared the mesh log's 256-slot removal reserve across top-level invitation lineages (up to 32 slots per lineage) and
  let removals fit wide concurrent heads once the open log is full. (#4122)

## v0.1.123 - 2026-12-22

### Desktop window

- In light mode the lowest window opacity no longer washes out text: at 20% the sidebar, tab bar and terminals stay
  93% opaque over the vibrancy or Mica, and higher settings scale up to fully opaque at 100%. Dark mode keeps the full
  20% to 100% range, and the saved setting is the same in both modes. (#4617)

### CI

- Switched `Update the Homebrew cask` in `release.yml` from `HOMEBREW_TAP_TOKEN` to a short-lived GitHub App token (`actions/create-github-app-token`, scoped to `code-yeongyu/homebrew-tap` with `contents: write`) and omitted `--target` on `workflow_dispatch` in `Draft release`. (#4654)

## v0.1.122 - 2026-12-21

### Terminal

- A program can now describe a panel in the Doriterm Surface Protocol and the pane draws it over the terminal instead of
  as terminal cells: text, cards, tables, lists, tabs, trees, images, forms and icons, with clicks, picks and form
  values sent back to the program. A `flow` surface sits in the scrollback on rows its program reserved. omo draws its
  conversation this way, and the surface comes back after a reload or a reattach. It is off by default; turn on "Draw
  omo natively" in Settings, then start the program again. (#4638)
- Doriterm now installs the omo extension that makes omo draw this way, as `doriterm-dsp` under `~/.omo/agent/extensions`,
  whenever it installs the agent skill and omo is set up on the machine. A running host updates it with itself, leaves
  a copy you changed alone, and Settings lists it as "omo extension". (#4638)

### Desktop updates

- Show available updates as a thin, dismissible top banner on launch and connect with the version, an update action,
  and a "Don't show again" option for that version. (#4056)

### Settings

- Added a Line loading limit setting under Terminal → Behavior to control how many scrollback lines load per batch when opening a terminal. (#4069)

### CI

- Supported Windows in `pre-push` and `check:fast`. (#4121)
- Moved the Homebrew cask bump into each stable release workflow run. (#4596)
- Omitted `--target "$GITHUB_SHA"` on tag pushes in `Draft release` so merging a workflow PR (such as #4596) during a release does not trigger GitHub's workflow-scope 403 (#4650). (#4651)

## v0.1.121 - 2026-12-21

### Terminal

- A terminal panel that slides by a fraction of a pixel, as when a phone opens an agent, no longer re-measures its
  font and restyles every row. (#4594)

### Testing

- Bound the shared `afterEach` cleanup hook in `machine.hc.test.ts` to `CORE_EXIT_BOUND_MS + DIAL_MARGIN_MS` instead of Bun's 5 s default. (#4578)
- Reported the paired decision statistics directly in the web perf verdict table. (#4595)

### CI

- Enforced `import/no-cycle` in the standalone `skills/doriterm/scripts` oxlint configuration. (#4643)
- Bumped `actions/setup-node` from v7.1.0 to v7.2.0 in the release workflow. (#4645)

## v0.1.120 - 2026-12-21

### Desktop

- Rejected in-app render benchmark samples that record fewer than two frames instead of reporting 0 ms intervals. (#4640)
- Detached the in-app render benchmark's CDP session in `finally` when a pane run fails so subsequent runs do not inherit a stale session. (#4644)

## v0.1.119 - 2026-12-21

### Testing

- Probed browser IndexedDB key-storage behavior directly in `mesh-join-browser.e2e.ts` instead of guessing from browser name. (#4635)
- Waited for the sidebar `ResizeObserver` `refit:end` mark before ending the CDP trace in `sidebar-refit-cost.e2e.ts`. (#4636)

## v0.1.118 - 2026-12-21

### Web app

- Moved shared row layout classes out of `settings-layout.tsx` into `row-classes.ts` so class-only callers do not load Settings layout code. (#4581)
- Stopped the web render benchmark sampler from requesting animation frames outside active measurement windows. (#4598)

## v0.1.117 - 2026-12-21

### CI

- Batched TLA+ model checks run through a standalone worker file so argument handling stays identical under Bun and Node. (#4563)

### Web app

- Removed the unused `isAgentKind` alias in workspace agent-kind parsing. (#4588)

## v0.1.116 - 2026-12-21

### Terminal

- Selected text stays readable when a theme or Ghostty configuration sets a selection colour close to the text's own.
  (#4622)

### Desktop window

- An unfocused split pane keeps its card header in the macOS and Windows 11 desktop app instead of turning into a dark
  band, and at 100% window opacity the workspace looks exactly as it does without the window material. (#4628)

## v0.1.115 - 2026-12-21

### Terminal

- Drawing plain text creates less temporary data as output scrolls. (#4585)
- Expanding tool results with inline PNG images in apps such as OmO now shows the images and the text that follows them sooner. (#4539)
- Tabs and their drop targets now match the corners of terminal panes. (#4544)

### Workspace

- A slow Git refresh no longer switches a workspace back to an older branch or change count. (#4562)
- The "an agent opened" offer is now a solid card, so the terminal's text no longer shows through its
  title. (#4624)

### Machine mesh

- Stopping the host now keeps a pending machine retry from starting another check after shutdown. (#4589)

### Web app

- The PDF viewer uses PDF.js 6.5. (#4615)
- The code and diff viewers run on @pierre/diffs 1.7.3. (#4618)

### Desktop window

- The desktop app is built on Electron 45.8.2. (#4615)

### Settings

- The selection slides between options without moving their labels. Theme names have more room, and switches stay round. (#4544)

### Reliability

- The host gateway runs on Hono 5, and the handshake, mesh and vault code use the 2.5 releases of the @noble
  cryptography libraries. (#4615)
- The post-quantum half of the handshake uses @noble/post-quantum 0.8.0, which does the same key exchange several times
  faster; devices and hosts on older builds connect as before. (#4618)

## v0.1.114 - 2026-12-20

### Terminal

- Expanding tool results with inline PNG images in apps such as OmO now shows the images and the text that follows them sooner. (#4539)
- Tabs and their drop targets now match the corners of terminal panes. (#4544)

### Workspace

- A slow Git refresh no longer switches a workspace back to an older branch or change count. (#4562)

### Settings

- The selection slides between options without moving their labels. Theme names have more room, and switches stay round. (#4544)

## v0.1.113 - 2026-12-20

### Terminal

- Lines an agent redraws in place, as after its pane was resized, no longer run into the line above them when copied
  or after the next resize. (#4543)

### Desktop window

- On macOS and Windows 11 the window's vibrancy or Mica now shows through the whole workspace, not only the sidebar:
  the tab bar, the status bar and the terminals let it through at one opacity, while colours a program draws stay
  solid. Settings > Appearance > Window opacity sets it from 20% to 100% (72% by default) and keeps it for the next
  launch. The setting appears only in a window drawn over the material, so not with Reduce transparency or high
  contrast on. (#4548)

### Desktop updates

- Pressing Restart to update twice starts one installation. A late check or a repeated download notification no longer
  dismisses a verified update. (#4545)
- Turn on Install updates automatically in Settings to restart into a downloaded update after 15 minutes away.
  Press a key or move the mouse during the one-minute warning to postpone the restart. The switch starts off. (#4546)

### Telemetry

- A tab that still sees yesterday no longer replaces today's usage counts, and a late write cannot resend a daily summary. (#4541)

## v0.1.112 - 2026-12-20

### CI

- The WebKit QR camera cancellation test starts its capture when requested, avoiding a false timeout before the first detector frame. (#4466)

## v0.1.111 - 2026-12-20

### Workspace

- The selected tab keeps keyboard focus when a split finishes opening in a background tab. (#3970, #4342)

### Desktop updates

- The Windows updater now uses full installers without logging a web installer warning. (#4089, #4338)

### Render benchmark

- The release report compares paired measurements from the same runner so a change in runner speed is less likely to
  flag a rendering slowdown. (#4538)

## v0.1.110 - 2026-12-20

### Desktop performance benchmarks

- On Windows, the benchmark now checks which processes belong to the app before quitting, so the detached terminal core can keep running. (#4411, #4412)
- In the Linux 50-pane benchmark, narrow panes now keep the full readiness marker visible even when it wraps across both rows. (#3939, #4412)

## v0.1.109 - 2026-12-20

### Workspace

- Screen readers now announce the new position of a machine when you reorder the list, even when the move saves immediately. (#4534)

## v0.1.108 - 2026-12-20

### Mobile

- Phone keyboard controls keep their placement measurements with the shared placement rules. (#4344)

## v0.1.107 - 2026-12-19

### Terminal

- Terminals that print a little at a time send fewer messages to acknowledge output. (#2398)

### Build

- Browser and core Sentry SDKs are aligned, with a typed transport fixture. (#4440)

## v0.1.106 - 2026-12-19

### CI and host

- The Windows installer uses the refreshed NSIS and 7-Zip components. (#4521)
- Local-only hosts stay offline during startup and do not contact the signed core release mirror. (#4523)
- Agent-native mesh invites and remote localhost forwarding open in the embedded browser viewer with a visible route. (#4524)
- Web e2e workers leave capacity for Chromium, host, and herdr-core processes during the full suite. (#4526)

## v0.1.105 - 2026-12-19

### Terminal

- On macOS, typing consecutive Korean syllables with the 2-Set keyboard keeps the initial consonant of the next syllable. (#2734)
- Terminals sharing a relay connection can send background output and flow-control updates in fewer messages. Keyboard input still goes out immediately. (#4490)

## v0.1.104 - 2026-12-19

### Terminal

- Copying selected text in remote Codex now puts it on the clipboard of the device viewing the terminal. (#4494)

## v0.1.103 - 2026-12-19

### Terminal

- Releasing a split divider while resizing the window sends each terminal its final size once, avoiding an extra redraw. (#4477)
- Escape returns the keyboard to New tab after a click on a disabled menu item. (#4479)

- Cmd+C with no terminal selection reaches programs using the Kitty keyboard protocol, so they can copy their own selection. (#4487)
- Drop code into a terminal to paste it. Paste protection now also asks before a trailing newline can run a command. (#4487)
- Copy on selection uses the final drag position even when you release outside the pane. (#4487)
- Doriterm uses less CPU when several Codex sessions update their titles or a machine reconnects. (#4491)

### Host install

- Building from source, running host setup and using the Doriterm SDK now require Bun 1.5.0 or newer. (#4433)

## v0.1.102 - 2026-12-19

### Web app

- Safari opens Machines after a mesh join instead of reloading the invite screen when navigation cancels a script download. (#4446)

## v0.1.101 - 2026-12-19

### Workspace

- The command palette now uses a native dialog and returns focus to the terminal when you click outside it. (#4319)
- The inspector shortcut now waits for the same editing controls as the toolbar. (#4320)
- Filtering the sidebar waits for a machine’s layout before showing its tab count. (#4325)

### Phone

- Swiping back from Settings keeps the sheet moving offscreen even while another animation is running. (#4322)

### Settings

- Removing or saving a terminal setting keeps the drafts and error messages in other entries, even when they have the same saved value. (#4324)

### Web

- Text in a local terminal wraps as you drag a divider or the sidebar edge. The program receives the final size when you let go. (#3741)

## v0.1.100 - 2026-12-19

### Terminal

- If a terminal ends before its tab is ready, a later tab close no longer takes you back to the previous screen by mistake. (#4309)
- The terminal keeps its size until the sidebar finishes moving, even if you reverse the motion. (#4310)
- Return now submits the line when a Korean input method commits the final syllable without sending a composition-end event. (#2734)
- The Go notice now disappears when another device closes the pane that an agent asked you to open. (#4311)
- Reordering panes on a phone now keeps each preview button with its pane. (#4312)

## v0.1.99 - 2026-12-19

### Terminal

- Characters typed just after reconnecting no longer linger on the next shell prompt. (#4387)

### Web app

- Generic waiting status no longer clips desktop terminal output. Touch controls refresh their prompt from the cursor area during streaming output. (#4379)

## v0.1.98 - 2026-12-19

### Web app

- The first page downloads less JavaScript before you open a terminal. (#4308)
- Keyboard skip links now point to the terminal area and the active sidebar, including the control that restores a hidden sidebar. (#4135)
- When a tablet window crosses into or out of the phone layout, the new view fades into place once. Reduced motion keeps the switch immediate. (#3581)

## v0.1.97 - 2026-12-18

### Host

- A mesh connection now exits if the calling process goes away while output is still waiting for a reader. (#1829)

## v0.1.96 - 2026-12-18

### Terminal

- Restoring a window now applies buffered output on both sides of a terminal resize before the first paint. (#4337)

### Web app

- Restoring a wide window from a tablet rail now resizes each terminal once instead of once per sidebar animation frame. (#3581)
- Mermaid diagrams in Markdown previews show clearer outlines around nodes and groups in light and dark themes. (#4358)
- After a hardware keyboard is detected on an Android tablet, tapping a terminal keeps the on-screen keyboard down. Show keyboard still opens it. (#2639)

## v0.1.95 - 2026-12-18

### Terminal

- With a herdr-core that offers ordered size control, a URL the terminal wrapped before a reconnect, a reload or a switch
  of devices opens whole with Cmd/Ctrl+click from any of its rows and copies as one line, and a view's grid and whether
  it sets the terminal's size follow the core's own word in order with the output. (#3009, #4098)
- Keys typed while another computer reconnects wait until its terminal is ready to receive them. (#4113)

### Phone

- The arrow pad has a grabber above it: drag it with one finger anywhere on the screen, and press the padlock beside it
  to pin it there. The place and the lock are kept on that device, so the pad opens where you left it. A drag sends no
  key and keeps the keyboard up. (#2616)

### Web app

- A tab that asks for an outdated script after a deployment reloads once to pick up the current app. (#4345)

### Agent skill

- `box.terminals.list()` and `box.terminals.get(id)` work alongside `box.terminals()`, `dt.terminals.list` guides callers
  toward `{ on }` when given a string or `{ machine }`, and `SKILL.md` shows the machine filter up front. (#4348, #4349)
- Fixed `herdr-bunshin` binary `m.files.read` (now refuses with `not_text` instead of returning U+FFFD), made
  `m.spawn`/`machines.find`/`machines.fanout` option validation reject asynchronously, and updated `hc.md`, `sdk.md`,
  `recipes.md`, and `bunshin.md` to match `hc` 0.1.23. (#4359, #4361)

## v0.1.94 - 2026-12-18

### Terminal

- A terminal that starts while the workspace is still switching layouts now opens its tab in the layout on screen. (#4129)
- Finishing an End request during a phone screen switch now leaves the terminal still on screen. Pane and space actions also follow the visible workspace while a switch is pending. (#4139)
- Switching away from a phone tab before it opens no longer keeps a hidden copy of that screen. (#4150)
- A key pressed while switching panes now sizes and predicts input for the terminal still on screen. (#4154)
- After reconnecting, an agent row refreshes its task progress even when the agent’s status stayed the same. (#4177)
- Closing the join dialog stops its pending retries even when two connection updates failed at once. (#4183)
- Hidden terminal loading screens no longer watch for changes to motion settings. (#4188)
- A completed approval card clears from the visible terminal even while the next screen is still loading. (#4210)
- Relative links use the working folder of the visible terminal while a screen change is pending. (#4222)
- Opening and closing many tabs at once takes less work, especially with several machines connected. (#4225)
- Screen readers now announce the selected shortcut pack as a pressed button on phones. (#4232)
- Cancelling a phone divider drag returns both panes to their previous sizes. (#4238)
- A screen reader receives the new machine position with the saved list order. (#4252)
- A pane waiting to close while its machine reconnects no longer redraws the workspace just to keep its place in the queue. (#4253)
- If the connection changes while checking a pending End request, only the current connection can start ending the session. (#4259)
- Scrolling and Find reuse their state without allocating a new store or match cache on each render. (#4271)
- Opening a new session question no longer briefly shows an error or busy state from the previous one. (#4273)
- When this computer reconnects and goes offline again, an earlier host restart can no longer block the next restart or show an outdated error. (#4281)
- Hangul and other wide characters keep the correct width when composition updates overlap. (#4296)
- A hidden pane’s late visibility report can no longer pause output in its replacement. (#4303)
- On a phone, a selection made by holding a finger while the keyboard is up stays selected when the lift lowers the keyboard, and Copy copies it. (#4317)

### Workspace

- With more than one machine, a machine's header in the sidebar no longer shows 0 tabs before that machine's spaces have loaded; it shows no number until they do. (#4123)
- While the next view loads, tab actions and drag gestures still apply to the view on screen. (#4130)
- Escape returns the keyboard to New tab even after a click on a disabled menu item. (#4143)
- The command palette hands typing back to search when you click a status filter, leaving clicks on empty space alone. (#4163)
- A broken image address in a Markdown preview leaves the other images readable. (#4168)
- When another app takes over a browser pane, the previous app releases its local connection. (#4198)
- A browser pane opens the address that reached the screen, even when a page change was interrupted. (#4204)
- Ending a wait as its delay changes clears the previous loading indicator. (#4206)
- A PDF scroll or a pane resize during a screen switch now follows the viewer still on screen. (#4219)
- Refresh in Files keeps reading the folders you see until the switch to another folder or machine finishes. (#4235)
- A middle click on a tab closes it, as in a browser; a pinned tab stays open. Thanks to @StableFluffy. (#4241)
- A commit message typed in Changes can no longer be saved to another space or folder while you switch views. (#4244)
- Screen readers identify the file when you Tab into its changed lines. (#4250)
- The Worktrees tab checks a refreshed checkout before offering Remove, even when you already have the confirmation open. (#4287)
- After a partial Restore all failure, retrying starts only the sessions that have not yet started. (#4289)

### Keys

- Shortcuts keep working on the visible screen while the next screen loads. (#4142)

### Phone

- The terminal key bar draws its edge fades without rendering the row again. (#4134)
- A terminal that becomes ready during a screen switch waits for its keyboard claim before raising the keyboard. (#4162)

### Web app

- The web app now links to its public guides and Doriterm skill from its document index and catalog. (#4136)
- A new browser downloads less code before showing the invite field. (#4260)
- Changing a PDF search starts at the first match. Image zoom and rotation settle in one update when saved. (#4285)
- When the first connection fails, the heading stays in place as the retry controls appear. (#4286)

### Settings

- A phone or browser connected to a computer over the relay or the local network now sees that computer's paired
  devices in Settings and Devices, as the desktop app on it does. Revoking a device stays with that computer's desktop
  app or terminal. (#2002)
- When you choose a second Ghostty config or keybindings file, its preview stays open even if the first file finishes reading later. Settings tells you if a file cannot be read. (#4132)
- You can close and reopen the Soniox editor during a save. When the save finishes, the editor stays open with the saved model and a blank API key field. (#4144)
- Machines keeps the installed skill version on screen when an older status check finishes late. (#4156)
- Reopening Pair a device now waits for a new code before showing an offer. The previous pairing result no longer appears while you wait. (#4169)
- New home-screen invites skip reconnecting machines. An open invite stays on the machine you are using, even if a previous machine comes back. (#4180)
- Machines and Connections now explain why a reconnect failed while the app keeps trying. (#4189)
- A new restore request starts with a blank comparison field, even if someone else answered the previous request while you were typing. (#4223)
- Reordering the key bar while an earlier edit is being saved no longer brings back a removed key. (#4246)
- When you import two themes in quick succession, both stay in your library and the last one you chose stays selected. (#4261)
- MCP session details stay open when another device disconnects. A reconnecting host stops showing the previous connection’s round-trip time. (#4297)

### Notifications

- Opening a notification only requests its terminal once, even if the workspace mounts twice. (#4302)

### Website

- The public document index links directly to the guides, skill and privacy notices. (#4131)

### Desktop

- Closing and reopening Find no longer lets an earlier keyboard request select text in the new field. (#4301)

### Pairing

- Stop scanning releases the camera even while a QR code is being read. A result that arrives later is ignored. (#4199)
- Desktop setup uses the full reading column on narrow windows. The join screen follows the app's text size when sizing its explanation. (#4284)
- A delayed browser storage read can no longer restart an older join or replace the latest error when you return to the page. (#4288)

### Agent skill

- The Doriterm SDK is part of the `doriterm` skill: installing `doriterm` gives an agent the `hc` manual and the SDK
  (`~/.agents/skills/doriterm/scripts/sdk.ts`) in one skill, with state and rules under `~/.local/state/doriterm` and
  `~/.config/doriterm`. The website's skill download carries the SDK too. (#4339, #4340, #4343)

## v0.1.93 - 2026-12-18

### Web app

- Finding text in a PDF right after turning pages keeps the matched page and highlight in view instead of jumping back
  when an earlier page save finishes. (#4084)

## v0.1.92 - 2026-12-18

### Machine mesh

- The mesh vault keeps the key it first saw for each member. If a member's vault key later changes, your devices keep
  sealing to the old one until you confirm the new key in the desktop app, which shows short fingerprints of both.
  Revoking the member and adding it again starts over. (#4094)

### Web app

- When a member's vault key change is waiting, Settings says so and the web app keeps using the old key until a
  desktop confirms it. (#4094)

### Connections

- A machine that stays connected to the relay but stops answering no longer makes the app redial it every few seconds:
  its redials now back off the way they do for an offline machine. (#4097)
- Reconnecting to the relay opens one connection instead of three: the app reuses the route that answered fastest last
  time on the same network, and races all three again when that route fails or the network changes. (#4100)

## v0.1.91 - 2026-12-18

### Web app

- An agent's waiting card no longer shows a bare prompt sign such as `>` as the agent's question, or output above a
  framed input box. (#4055)

### Desktop window

- The desktop app opens on a machine where the host already runs as a service (installed with the install line)
  without failing with "another doriface-host is already running" and without starting a second host: it pairs with
  that host as a device, so it shows in that host's devices list and can be revoked there. The app never receives the
  host's client token, and quitting the app leaves the service running. (#4078)

### Host install

- The host takes control requests on its socket (pairing, revoking devices, mesh changes) only from its own user: a
  process of another user that reaches the socket is refused and logged, and the host no longer starts in a state
  folder that other users can open. (#4079)

### CI

- A push to dev cancels the From zero run of the dev head it supersedes instead of waiting behind it, and the merge of a
  release pull request always finishes its own run. (#4090)

## v0.1.90 - 2026-12-18

### Terminal

- A terminal reopened over a slow link no longer scrolls through its history from the top when its first output is late to arrive. (#4085)
- New tab's menu stays open when a terminal you just started finishes connecting while the menu is open. (#4061)

### Security

- In the desktop app, only the app itself decides which devices receive the key that opens your saved keys. A page
  script can no longer have it sealed to a device of its own, and the app keeps the vault only for a mesh this
  computer's host belongs to, or one you confirm in its own dialog. (#4075)

## v0.1.89 - 2026-12-17

### Reliability

- Nothing changes for users: this release is v0.1.88 rebuilt with a test-only fix. (#4073)

### CI

- The split write failure test counts only the split's own layout writes. (#4073)

## v0.1.88 - 2026-12-17

### Web app

- A link drawn as a button, such as Connect a machine on the first screen, is a plain link again and no longer logs an
  error in the browser console. (#2885)

## v0.1.87 - 2026-12-17

### Terminal

- Terminals take less work to read a program's output before drawing it while output streams in. (#4047)

## v0.1.86 - 2026-12-17

### Machine mesh

- Every exec, file read, write or edit, new terminal, terminal input and MCP tool call another machine or a paired
  device makes on a host is recorded in an owner-only audit log on that host, with only the first words of the command,
  redacted, and never its input, output, environment or file contents. `doriface-host audit status` shows where the log
  is and whether any record could not be written. (#4031)

## v0.1.85 - 2026-12-17

### Terminal

- Closing a split below a terminal that follows live output no longer briefly shows older lines. (#4048)

### Phone

- On an iPhone, in Safari and in the home-screen app, a tap on the status bar takes the list in view (Agents, Spaces,
  a space's tabs, Settings) back to its top, as in any iOS app. (#2533, #4038)

## v0.1.84 - 2026-12-17

### Terminal

- Terminals avoid unnecessary layout work while preparing wide characters during continuous output. (#4036)
- Resizing a window takes less work when the terminal font and display scale stay the same. (#4037)

### Workspace

- A device keeps its open tab, the tab each space last showed, its space colours and the agents it has already looked at
  when it reaches the other machines through a different machine (#2537). They used to be kept per machine the app went
  through, so a reconnect through another machine could lose the open tab or change a space's colour. What a device kept
  before is carried over the first time it opens; space colours saved before are taken as the colours of the machine
  the app goes through on that first opening.
- New tab stays available on a connected machine whose layout is still loading or cannot be read by this version: the
  new terminal opens and stays on screen until the layout takes it. New tab waits only while the machine is offline past
  its reconnect grace, and the palette's New tab follows the same rule. (#2569)
- Doriterm starts loading the setup screen or workspace sooner when you open the app. (#4033)
- Updating terminal titles and agent status takes less work in spaces with many terminals. (#4035)
- On a phone, Back after the connection moves to another machine (a new gateway in Settings, or a reconnect through
  another machine) opens the same space and terminal as before, instead of one of that machine's own or the list; the
  finishes this device has already looked at stay with the route they were seen through, so none is taken for another
  terminal's. (#4041)

### Machine mesh

- The machine order is one order for every device, whichever machine the app reaches the others through (#2531). It is
  kept on every machine and the newest arrangement wins, so a phone and a laptop list the machines the same way, and a
  reconnect that goes through another machine no longer reorders the list or puts that machine on top. Orders each
  machine kept before are merged into one the first time a device opens. Before you arrange them, machines are listed by
  name, and that first order is saved so every device starts from the same one. Settings no longer lists the machine the app goes through as a fixed first row, the status bar
  and the phone's Spaces status line name no machine when no terminal is in view, and a folded machine stays folded
  whichever machine the app reaches. The command palette's Hosts lists every machine.
- On a phone paired with several machines, a reconnect while a terminal or space is open keeps the phone on that
  machine, with Reconnecting shown, instead of moving to another machine; a page the browser reloads at that terminal or
  space waits for it the same way. A failure no retry can help still moves on (#2532).
- A machine that drops again while no view watches it waits the usual few seconds before its reason and Try again show,
  instead of showing them at once. (#2592)

### Phone

- When one agent reports a change, the space screen refreshes that pane's preview without rereading the others. (#4034)

### Settings

- Turning off notifications from a machine now holds whichever host the page goes through, and a muted added machine's
  agents no longer notify; mutes set before are kept. The machines are listed in your machine order. (#4042)

## v0.1.83 - 2026-12-17

### Terminal

- A tab you switch back to shows its current output from the first frame, instead of the screen it had when it was
  hidden for a frame or two. (#2391)

### Workspace

- When the saved tabs cannot be read after a reload (a slow or dropped connection), the workspace says so and tries
  again by itself, instead of showing "No terminal open" as if there were no tabs; they come back as soon as a read
  works. Pins, panel state and the machine order are read again the same way. (#2443)
- Buttons, tabs, titles, rows and cards no longer select or highlight on a click, a drag or a long press, on the desktop
  and the phone; the terminal, code, file viewers, error details, and codes and commands to copy still select. (#3966)
- An agent whose tool or sub-agent reports that it is working is listed under Working, not Idle, and an agent that has
  sent no status report is listed under Unknown instead of Idle. (#4024)

### Machine mesh

- On the Devices map, this machine's node, its terminal count and its name keep clear of the "This device" hub, and
  no link line runs through the "This device" label. (#4023)

### Web app

- A disabled button or row with no fill of its own (a ghost or secondary button, "New space there", a menu item) now
  draws its label about twice as faint as when it is enabled, so an unavailable action reads as unavailable at a
  glance in the night theme too. It still holds 4.5:1 on every surface. (#4029)

### Settings

- A Mac reached through a mesh keeps the Mac keys in the key bar while it is unreachable, even when its name does not say
  Mac. (#2385)

### Typing on Android

- With Samsung Keyboard, the first character typed into a password prompt (or any prompt that does not echo) is no
  longer sent twice: `1q2w3e4r` arrives as `1q2w3e4r`, not `11q2w3e4r`. (#3948, #4026)

## v0.1.82 - 2026-12-16

### Terminal

- Copying terminal text (copy-on-select, Ctrl/Cmd+C or the menu's Copy) lights the copied cells once and fades them, so
  you can see what was copied. (#3979)
- A terminal opened on an added machine while its layout was still loading now closes its tab when its program ends or
  its tab is closed, instead of leaving a tab that stays open with nothing in the sidebar. (#3993)
- A wheel scroll in the moment after new output arrives, before it is drawn, scrolls into the history instead of being
  lost and pulled back to the bottom, with WebGL drawing. (#4008)

### Workspace

- Pinned tabs: a "Close tabs to the right" or "Close other tabs" question whose tabs were all pinned on another device
  no longer comes back when one of them is unpinned, and a pinned tab always shows in front, even in a layout an older
  version saved with it further along. (#3985)
- A split whose pane closed while its terminal was starting opens that terminal in a new tab behind the tab you picked
  in the meantime, instead of switching to it, and says so in either case. (#1763)
- On this computer's workspace with the network gone, a terminal on an added machine now says Offline, with the
  offline icon, instead of "Reconnecting to" that machine with a spinner; this computer's own terminals still say
  nothing, since they need no network. (#2283)
- When closing a tab or pane fails to end its sessions, the notice names each session with its own reason, and a
  session whose program stopped but could not be removed is no longer said to keep running. (#3974)
- A new terminal started on an added machine whose layout was still loading keeps the view you typed into once its tab
  is saved, instead of showing it again in a new view and losing the screen you were typing on. (#4017)
- A terminal that keeps printing now sends far fewer acknowledgments through the relay: automatic acknowledgments wait for 64 KiB of output or one quiet second instead of going out every 100 ms. Output still arrives immediately. (#2398)

### Machine mesh

- An added machine whose host already lists it under another name is now moved only when its line reached the core
  its card names; a line that reached a different core, or whose core is unknown, removes nothing and says which
  cores it saw. (#3969)

### Pairing from a phone

- When the network drops while you type a pairing code and comes back before you press Pair, the first Pair tries the
  relay again instead of showing the old "cannot be reached" message; a code the relay refused is still not asked for
  again until Pair is pressed a second time. (#3972)

### Web app

- The app starts on less code: the first download is about 113 KB smaller (gzip), since tooltips, the removed-membership
  screen, join requests and restore notices now load when they are first shown. (#3980)

### Desktop window

- On macOS the workspace sidebar shows the system's sidebar vibrancy, and on Windows 11 (22H2 and later) the
  window's Mica backdrop. Windows 10, Linux, Reduce transparency and high contrast keep the solid background. (#3977)

### Notifications

- A desktop notification no longer shows when you turn notifications off, or bring its pane into view, while its
  terminal is still being looked up. (#1929)
- A slow host no longer delays a notification: the host waits at most 1.5 s to name the terminal, then sends it with
  the machine name alone, and it reads the terminal once for a permission or a question. (#1929)
- Invisible characters such as soft hyphens and zero-width spaces are removed from notification text, and a name made
  only of them is left out. Emoji joined into one picture keep their joiner. (#1929)

### Reliability

- On Windows, the host no longer fails now and then to open its private state files with "NtCreateFile failed (Windows
  error 161)": the file name it passes to Windows stays alive for the whole call. (#4002)

### Performance

- Opening an agent on a phone no longer restyles the whole page each time its terminal measures itself: the open
  restyles about 2,000 elements instead of about 40,000. (#3983)

## v0.1.81 - 2026-12-16

### Phone

- In the switch sheet, the Needs you number matches the rows it lists: a split tab with two waiting panes counts once.
  (#3973)

## v0.1.80 - 2026-12-16

### Workspace

- When closing a space ends some of its sessions but not all, the panes of the sessions that ended disappear right away
  instead of staying as dead panes until a reload. (#3967)

## v0.1.79 - 2026-12-16

### Machine mesh

- A removed browser or phone can hold only one session at a time on the host to read that it was removed; a second one
  is refused until the first ends, including when the first one's connection drops. (#3964)

## v0.1.78 - 2026-12-16

### Desktop window

- The desktop app runs on Electron 45.7.0 (Chromium 156.0.8078.129, Node.js 24.23.0), which follows the system's
  contrast setting and carries the upstream graphics and JavaScript engine fixes released since 45.2.1. (#3494)

### Fixes

- Android with Samsung Keyboard: the first character of a password typed into a no-echo prompt, such as zsh's `read -s`, no longer arrives twice when the keyboard's prediction holds it until the next key. (#3948)

## v0.1.77 - 2026-12-16

### Reliability

- Terminal output no longer stalls or vanishes when a send is queued while the connection is closing or lost; the send now reports failure instead of hanging. (#3952)
- Dragging a sheet is no longer disturbed by a second finger or stylus touching it, and repeated interruptions can no longer leave hidden drag listeners behind. (#3953)

### Performance

- Removing a member from a mesh whose membership log is full no longer stalls for over a second while the mesh recomputes who is a member. (#3957)

### Fixes

- Android with Samsung Keyboard: the first key typed after the terminal takes focus, such as a password's first character, no longer arrives twice. (#3948)

## v0.1.76 - 2026-12-16

### Terminal

- On Android with Samsung Keyboard, each letter you type reaches the terminal once. Letters used to arrive twice
  (`1q2w` became `1qq2ww`), every time in password prompts and now and then in vim or an agent's prompt. (#3950)

## v0.1.75 - 2026-12-16

### Reliability

- The desktop app opens a direct connection only to an address it set up itself for one of your machines, and
  refuses any other host or port before connecting.

## v0.1.74 - 2026-12-16

### Terminal

- A tab whose shell you close with Ctrl+D or `exit` now goes as soon as the shell ends, even in its first five
  seconds and whatever status it exits with. Only a program that ends before you have typed into it keeps its pane for
  those seconds, so an error from a launch that failed stays readable. (#3844)

## v0.1.73 - 2026-12-16

### Terminal

- On Windows, a terminal streaming Korean or other wide text no longer makes the whole machine stutter when a mouse,
  clipboard or accessibility utility is running: the hidden text that screen readers and selection read is rebuilt
  after output pauses, not every second while it streams. (#3941)
- The app host no longer starts git in every terminal's folder every 5 seconds on Windows and macOS: it reads a
  folder's branch and changes again only after something in it changed. (#3941)

## v0.1.72 - 2026-12-15

### Terminal

- Streaming Korean or other new characters, or a spinner ticking in one row, sends the GPU only the new glyphs and
  the rows that changed, instead of a whole band of the glyph atlas and every row of the terminal on each frame. (#3936)
- With many panes open, terminal scrollbars no longer make the browser composite a pane-sized layer each, so busy
  panes draw with less work. The bar is drawn in the pane's right margin; a press on the last sliver of text room left
  of it now goes to the terminal. (#3937)

### Reliability

- The desktop performance probe measures each render bench pane count from the same starting state, so the 15-pane
  bench no longer comes up blank when the 1-pane bench ran first in the same launch. (#3938)

## v0.1.71 - 2026-12-15

### Workspace

- The host reads a space's git facts (branch, changes, ahead and behind) without starting any filter program a
  repository's own configuration names; git-lfs and git-crypt keep working, and filters from your own git config run as
  before. A file under a filter only the repository itself defines can show as changed until your next git command. (#3916)

### Machine mesh

- Removing a machine from a mesh always works, even when the mesh log is already full. (#3912)

### Phone

- On Android, a phone restored from a backup or set up by device-to-device transfer starts as a fresh install and is
  paired again from a host or desktop, or joins through a mesh invite, as a new phone does; settings kept in the app's
  web storage start at their defaults on that phone. (#3910)

### Web app

- A Markdown preview shows images from inside the file's project, or for a file outside any repository its
  top folder, and no others. (#3900)

### Desktop window

- Ctrl/Cmd+Click in Files opens only known document types in their default app. Launchers, shortcuts, installers,
  disk images, macro-enabled Office files and any type not on the document list are shown in their folder instead, and
  a link is judged by the file it points at. (#3908)
- The installed desktop app always starts as itself: it loads only the app it shipped with and no longer runs as Node or
  opens a Node debugger when the command line or environment asks it to. (#3922)

### Desktop updates

- A downloaded update is installed only after it matches its release's signed checksum list, on every OS. (#3918)

### Host install

- The installer checks the release's signature itself, with the release key it carries, before anything it downloaded
  runs. (#3904)
- A host never takes an update manifest older than one it has already verified on its channel. (#3920)

### Linux

- The AppImage runs with Chromium's OS sandbox from every launch path wherever the machine allows it, including when it
  is started from an installed desktop entry or a doriface: link; where neither user namespaces nor the setuid sandbox are
  available it starts as before and says so in one line on the terminal. (#3923)

### Documentation

- `doriface-host --help` and the architecture overview recommend passing a known token through `DORIFACE_HOST_TOKEN`
  rather than `--token`, whose value other local users can read in the process list. (#3906)

### Host

- The host answers `/healthz` and `/v1/suite` only when the request's Host is an IP address, `localhost`, the name it
  listens on or this computer's own name (403 otherwise), and opens `/v1/e2ee` from a browser page only for the
  desktop app, a loopback page or the Doriterm web app. (#3909)

### Desktop

- On macOS, the name of a space in the collapsed sidebar now opens to the right of its avatar instead of covering the
  window's close and minimize buttons. (#3926)

### Relay

- Relay usage counted since the last save is no longer lost when the host stops cleanly. (#3884)

## v0.1.70 - 2026-12-15

### Terminal

- On hosts that track output positions, a reconnected terminal can pick up at the last byte it received, even after you just opened the tab. (#3303)
- Korean typed on an Android tablet's hardware keyboard reaches the terminal as whole syllables, not one jamo at a time.
  (#3715)
- If the browser misses a key release, the next keystroke clears stuck Shift, Ctrl, Alt or Meta keys. (#3876)

### Machine mesh

- A browser that joined a mesh names the machine it is attached to by its mesh name everywhere, so one machine no longer shows two names, and it keeps that name after the browser re-attaches through another machine. (#1902)

### Settings

- Each online machine in a browser's mesh shows its measured round trip. The value disappears when its connection closes or is replaced. (#1601)

### Host

- Stopping the host no longer leaves the revocation watch running: a devices.json change after the stop resolved
  no longer runs closeRevoked against the stopped host's closed stores. (#3873)

### Desktop

- In Settings → This device, you can check for a signed herdr-core update and confirm the restart. Doriterm checks that your terminals are still listed after the update. (#2739)

## v0.1.69 - 2026-12-15

### Settings

- In Settings, Machines, a machine whose session is being carried on after its connection dropped reads
  "Reconnecting", as the status bar does, instead of "Online". (#2423)
- In Settings, a machine whose session is being carried on after its connection dropped reads "Reconnecting" in the
  Connections list too, and is not counted in "machines online" until it is back. (#2425)

## v0.1.68 - 2026-12-15

### Workspace

- A Markdown preview has a Full width button beside Source, Split and Preview: pressed, the page fills the pane instead
  of its 65-75 character reading measure, and the pane remembers it. (#3813)

## v0.1.67 - 2026-12-14

### Workspace

- A tab's status sits where its close button shows, and the close button takes its place under the pointer, so a
  working or finished tab no longer draws its status beside an empty close slot. With a finger, the selected tab shows
  its close button there until the mouse is used again, and the other tabs keep their status. (#3848)
- The host reads the git state behind a space row's branch with one git process per terminal folder every few seconds
  instead of two, so a machine with many terminals open starts about half as many processes while it sits idle. (#3825)

### Host

- Stopping the host no longer waits out the core handshake deadline when the core never answers the hello: the
  stop aborts the in-flight resume handshake at once and closes its link. (#3852)

## v0.1.66 - 2026-12-14

### Workspace

- The command palette's Agents group lists the same agents as the sidebar's Agents list: a shell at its prompt is no
  longer listed there, and stays reachable through its space. (#3820)

### Machine mesh

- With one terminal open, the Devices map's stats line reads "1 terminal", not "1 terminals", as the status bar
  under it does. (#3819)

## v0.1.65 - 2026-12-14

### Web app

- The PDF viewer closes a security gap when opening untrusted documents. (#3838)

### Reliability

- Security fixes cover desktop WebSocket connections and the XML reader used to open vaults. (#3840)

## v0.1.64 - 2026-12-14

### Workspace

- Every tab keeps a place for its close button, which shows while the pointer is over the tab, so selecting or hovering a
  tab never resizes it or moves the tabs after it; a tab is never narrower than one titled "1" and no wider than the
  selected tab was before. A click on a tab's close button always closes it, never renames it. (#3812)
- Beside the open sidebar the first tab starts where the panes below it start. (#3812)
- The sidebar's Spaces and Agents titles sit on their buttons' line, and Spaces starts right under the titlebar. (#3812)
- The sidebar toggle and Command palette icons draw one even line weight. (#3812)

## v0.1.63 - 2026-12-14

### Reliability

- Nothing changes for users: this release is v0.1.62 rebuilt with test-only fixes (#3724, #3380, #3379).

## v0.1.62 - 2026-12-13

### Phone

- A space's New tab is the + in its header, where the lists keep theirs, instead of a large button over the tabs.

## v0.1.61 - 2026-12-13

### Workspace

- New tab's menu stays open when it is opened right after choosing an item in a tab's menu, instead of closing as that
  menu hands the keyboard back to its tab. (#3801)
- New tab's menu stays open, and New tab keeps the keyboard, when a tab's menu finishes closing just after New tab was
  focused or opened, instead of that menu taking the keyboard back to its tab. (#3805)

### Machine mesh

- MCP connects to each machine through the relay. If one machine goes offline, calls to the others keep working. (#3774)
- Address a terminal as `machine/t7` in MCP. Running `mcp join` again refreshes the machine list without restarting the client. (#3775)

### Phone

- The bottom tab bar (Agents, Spaces, Devices) stays on screen inside a space, so the count of agents that need you is
  one tap away from anywhere. A space switches between Terminals, Files and Changes with a segmented control under its
  title, and Devices is no longer a tab of the space.
- Devices looks like the other tabs: a large title with + (Pair a phone, Add machine) and Settings, the list first with
  machines grouped by what they need from you, and the map one tap away. Switching between List and Map slides with the
  selection, and the machine rows have more room and clearer type.
- Every screen inside a space uses one header: Back names where it goes, the title names the folder or file, and a
  Markdown file's Source, Split and Preview views sit in a menu instead of cut-off tabs.

### Reliability

- When usage analytics is enabled in multiple browser tabs, sending a batch in one tab no longer drops a usage record another tab just queued. (#3731)

## v0.1.60 - 2026-12-13

### Workspace

- Dialogs and the command palette open from the control you used. Drawers slide back to their own edge. (#3792)

### Joining a mesh

- Run `doriface-host mcp join <paired-hostId>` to enroll an MCP client in the paired machine's mesh. (#3773)

## v0.1.59 - 2026-12-13

### Settings

- Settings keeps the screen you were viewing behind it as it opens and closes. On desktop the dialog opens from the control you used. (#3791)

## v0.1.58 - 2026-12-13

### Terminal

- Continuing to type after a period no longer repeats the last Korean syllable, as in `반가워요.요가` for `반가워요.가`. (#3789)

### CI

- The terminal search test waits for the last line of output before searching scrollback. (#3782)
- The phone keyboard tests wait for the Switch session menu to stop moving before tapping a session. (#3784)

## v0.1.57 - 2026-12-13

### Terminal

- The "Waiting for input" card no longer jumps the terminal to the top of its history, and the rows an agent draws under
  its cursor (an input box's border, a status line) stay visible above the card. (#3696)

### Workspace

- An agent on another machine can be dragged from the sidebar onto a pane, so one tab shows terminals of several
  machines side by side. Closing such a pane leaves its terminal running on its own machine. (#3695)

## v0.1.56 - 2026-12-13

### CI

- The web approval tests now select the agent from the Agents list so they no longer click the terminal tab’s
  Close button by mistake. (#3770)

## v0.1.55 - 2026-12-13

### Terminal

- On macOS, idle terminals release spare canvas memory after output stops. (#3745)
- When a terminal's box changes size, such as the window being resized or a divider let go, its text is drawn at the new
  size in that same frame, instead of one frame later at the old one. (#3746)
- A program's redraw after a pinch, or after another device resizes a terminal you are watching, appears at once instead
  of over several frames. (#3746)

## v0.1.54 - 2026-12-13

### Workspace

- With git set to detect copies (`diff.renames=copies`), the Files tree no longer marks an unchanged file as changed
  because its name ends a copied file's source name (`api.ts` from `v1_api.ts`). (#3738)

## v0.1.53 - 2026-12-13

### Workspace

- From a terminal in a folder inside a repository, the Changes view shows each changed file's diff instead of an empty one
  or "no such file in this repository", and a new file's line count is no longer 0. (#3737)

### Settings

- Relay usage shows a count just under a million of a unit as 1.0 of the next (999,950 bytes reads 1.0 MB, not
  1000 kB), in Settings and in `doriface-host relay usage`. (#3739)

### Website

- You can open Doriterm from the homepage header on a phone, pause the demos, and read the command examples without scrolling sideways. (#3751)

## v0.1.52 - 2026-12-12

### Terminal

- Making a pane taller while it reconnects no longer leaves the bottom of the terminal blank or skips lines. (#3756)
- When you scroll up in a terminal and switch tabs, you keep your place even if more output arrives. (#3759)

### Machine mesh

- In the desktop app, after another machine joins, the sidebar's + starts a new space on this computer again. A
  joined machine that answered first while this computer's host was starting no longer stays in view in its place.
  (#3633)

## v0.1.51 - 2026-12-12

### Terminal

- A terminal drawn with WebGL uses less CPU while text it has not shown before appears, such as output streaming in or a
  scroll through new lines. (#3736)
- A terminal that is printing output no longer goes blank for a moment after its pane or the window is resized. (#3710)
- A terminal printing a lot of output while another pane has the focus no longer goes blank for a moment when its
  history reaches the scrollback limit. (#3710)
- The line just under a pane's header no longer disappears for a moment after the pane or the window is resized. (#3710)

### Workspace

- While you drag the line between panes or the sidebar's edge, a terminal on another machine keeps its size until you let
  go, as before, and now shows "Resizing…" over it when the wait lasts more than a moment. (#3744) (#3747)
- Dragging a pane divider or the sidebar edge stays smooth with several terminals open, and the terminals take their
  new size sooner once the drag ends. (#3710)
- The panes no longer wobble back and forth while the sidebar is dragged or slides in and out. (#3710)

### Phone

- Three-dot buttons from Agents and Spaces no longer appear over the map or list in Devices. (#3754)

### Devices

- The Devices button opens its tab on the first click right after the app starts, instead of doing nothing until this
  machine's layout has loaded. (Fixes #3354) (#3721)

## v0.1.50 - 2026-12-12

### Terminal

- A pane following output no longer gains blank space below its last painted row when it grows during a redraw.
  (Fixes #3618) (#3722)
- After splitting a terminal whose tab is still being saved, pane shortcuts act on the pane that has the keyboard,
  without waiting for the save to finish. (Fixes #2743) (#3727)
- Page Up and line-up shortcuts scroll from the rows on screen even when new terminal output is waiting to be drawn.
  (#3733)

### Desktop

- When this computer loses its mesh connection, Try again waits for the replacement host to report that it is still
  offline. Clicking it can no longer interrupt a host that is still starting. (#3720)
- Try again remains available if this computer's first mesh join is interrupted and its replacement host cannot
  reconnect. (#3725)

## v0.1.49 - 2026-12-11

### Workspace

- After an update, a skill update that went fine on your machines no longer shows a popup per machine; only copies
  an update could not reach are announced, as one notice for every machine, once. (#3709)
- Switching tabs and opening or closing Settings no longer make the whole window lay out again an extra time. (#3697)
- The window no longer redraws itself every 10 seconds when the list of machines has not changed. (#3697)

### Terminal

- After you stop typing, the terminal stops redrawing once no typed character is still waiting for its echo, instead of
  redrawing at the display's rate for 11 seconds. (#3697)
- A terminal at the end of its output keeps following it when the keyboard comes back from the command palette, the
  sidebar or its filter: only your own scroll, with the wheel, a touch, the scrollbar or the scroll keys, takes it off
  the end, and one you scrolled up keeps its line through a new font size. (Fixes #3618) (#3698)
- The Jump to bottom button stays solid when hovered or pressed, in light and dark, instead of going see-through over
  the terminal's text. (Fixes #3711) (#3712)

### Settings

- Settings no longer ticks a clock every second for pairing dialogs that are closed. (#3697)

### Phone

- The Waiting for input keys no longer show while a terminal is still opening or reconnecting; they come back once its
  session and screen are. (#3702)
- Opening Settings slides it in over the screen you were on, which moves aside and dims, instead of over an empty page. (#3708)
- Devices in a space's bottom bar is now a tab of the space: the screen and the bar stay put instead of jumping to another screen. (#3706)
- Switching tabs keeps each tab where you left it (its scroll and state), and Back goes to where you came from instead of stepping through tabs or landing on Agents. (#3706)
- The Devices tab of the lists no longer shows a Back to Agents or a Close button. (#3706)

### Devices

- The list of machines and paired devices uses the same grouped rows as Settings, and each state shows as a dot with its name. (#3708)

## v0.1.48 - 2026-12-10

### Terminal

- Terminals that print many different colors use less memory, and the memory they used goes to new terminals once
  they are closed. (#3621)
- The desktop app's helper processes use less memory with several terminals open. Terminals drawn with WebGL share a
  drawing surface only as large as the terminals on screen need, which shrinks when nothing draws; each font's glyph
  atlas grows with the glyphs drawn and is freed once no terminal uses that font while another terminal is open; and a
  terminal drawn with WebGL keeps no second canvas of its cell colors. (#3645)
- A terminal left in a background tab, or in a pane hidden by a zoom, gives back the memory of its drawing surfaces a
  few seconds after it leaves the screen and draws them back when it is shown again; switching back and forth between
  tabs keeps them, so a quick switch costs nothing extra. (#3649)
- A terminal drawn with WebGL no longer paints its text rows a second time beneath the WebGL frame. (#3649)
- After the link comes back, lines that scrolled past while it was down appear once. Before, output that landed during
  the reconnect could make the last lines read back appear twice. (#3655)

### Workspace

- A scroll area's hidden scrollbar, as in the sidebar's lists, no longer makes the window hold an extra layer as large
  as the window in GPU memory. (#3645)
- Swiping sideways on a trackpad over the tab strip scrolls it with your fingers instead of switching tabs and making
  the strip jump; a mouse wheel's notch still selects the next or previous tab. (#3672)
- The sidebar's Spaces and Agents lists fade the edge that hides more content instead of cutting a group heading at
  the pane's divider (seen at iPad landscape 1180x820). (#3684)
- On a touch screen the sidebar's Spaces and Agents header icons sit on their title's line again and keep a 44 px tap
  target (at iPad landscape 1180x820 they sat 13 px above the title). (#3677)

### Settings

- The first-run privacy dialog now starts with usage analytics and crash reports both off, and a headless host prints
  the one command that turns usage analytics on. (#3651)
- Usage analytics and crash reports can now be turned on from the first-run dialog. Nothing is sent until you choose,
  both switches start off, and `DO_NOT_TRACK=1` or `DORITERM_DISABLE_TELEMETRY=1` still turn them off. (#3652)
- With usage analytics on, Doriterm now also reports where first run stops, why a connection never opened, how an
  agent's question was answered (the kind only, never the text) and one row of counts per day; a host reports its own
  day. Nothing is counted before you turn it on, and turning it off deletes the day's counts. (#3656)

### Connection and offline wording

- With usage data on, a session's "connected" event also says which key exchange it used (X25519 or the hybrid
  post-quantum one), so we can see when every device has moved to the hybrid exchange. (#3648)

### Website

- The Browser section's heading now says what its scene shows: an agent opening a page in a browser pane beside its
  terminal and driving it. The other sections' copy was rewritten to read plainer. (#3662)

### Documentation

- The telemetry notice lists the events the next release can send with usage analytics on, such as first-run steps and
  daily counts, and says what those numbers can and cannot tell us. Nothing new is sent yet. (#3653)

## v0.1.47 - 2026-12-09

### Terminal

- In a program that reads the mouse, a quick spin of the wheel scrolls as far as macOS's wheel acceleration says, and
  Scroll sensitivity scales it as it scales history. (#3608)
- On macOS, in a program that reads the mouse, a trackpad flick slows down as its momentum does instead of scrolling
  at one steady pace until it stops. (#3608)

### Phone

- A phone turned on its side gives its terminal the new width at once, instead of showing it at the upright width for a
  moment first. (#3588)

### Connection and offline wording

- Devices and hosts now agree a hybrid post-quantum key exchange (X25519 with ML-KEM-768) when both are updated. Once a
  device has connected to a host this way, it never falls back to the older exchange with that host. A device that is
  not updated yet connects as before. (#3643)
- A host started with `--require-pq` accepts only the hybrid exchange. Turn it on only after every device that uses the
  host is updated: a device that is not is refused. (#3643)

## v0.1.46 - 2026-12-09

### Fonts, Korean text and the terminal

- A Korean syllable still being typed at the end of a row is drawn exactly where it lands once committed, also when
  the browser measures the font a hair under a whole pixel. Before, every column drifted a fraction of a pixel. (#3630)

### Connection and offline wording

- Hardens session resume key handling. A reconnect between an updated and a not-yet-updated side opens a fresh session
  instead of resuming the old one; once both sides are updated, reconnects resume as before. (#3634)

### Website

- The landing page no longer shows a download count under the hero, and it fetches nothing from another site.
  (#3624)
- The Pause animations button is gone: the page's animations simply play. A system that asks for reduced motion
  still gets still frames. (#3624)
- The Browser section shows an agent opening a page beside its terminal, then clicking and scrolling it, with the
  pane's header saying the agent drives it. (#3627)
- The page ends on a line that links to dori.bot. (#3627)
- The landing page's loops (the relay's typing caret and ciphertext streams, the pairing QR's scan line) play whenever
  they are on screen. The live app mockups no longer scroll the page back to themselves as they load. (#3632)

## v0.1.45 - 2026-12-08

### Terminal

- A terminal drawn with WebGL now shows its text through the page while the graphics context is lost (display sleep, a GPU switch), and draws with WebGL again once the browser restores it, instead of staying on the slower path until a reload. (#3619)

### Workspace

- A tab renamed from another device while this one is opening for the first time keeps that new name, instead of
  going back to the name it had saved here. (#3208)

## v0.1.44 - 2026-12-08

### Terminal

- Idle WebGL terminals now rebuild their glyph slots before focus, blink, or selection redraws after another tab clears the shared glyph atlas. (#3600)
- Coalesce manual `consumed()` terminal flow-control credits in the web/desktop renderer into 64 KiB steps (or a 100 ms quiet flush) to match `autoCredit` streams and cut per-frame `CREDIT` relay traffic. (#2398)
- Direct WebGL redraws that overflow the shared glyph atlas now render live DOM rows immediately, and shared WebGL tiles flush via microtask so tab-switch ResizeObserver draws never defer past the drawing buffer. (#3600)
- Gate manual terminal credit quiet flushes on `requestAnimationFrame` while the page is visible so no delayed `CREDIT` frame leaves after drawing pauses (#560, #3605).
- Flush coalesced manual terminal credits synchronously when `OutputPacer` drains its queue instead of polling `requestAnimationFrame` or `setTimeout`, keeping idle terminals at zero frame callbacks while preserving 64 KiB burst coalescing and `#560` backpressure.
- Eliminate scroll-time main-thread CPU spikes under active multi-pane agent output by removing React state re-renders on synchronized output toggles, caching terminal scroll and wheel row geometry across resizes, skipping unchanged scroll-overlay notifications, and removing unnecessary pointer/scroll DOM work and listener churn (#3611).

### Workspace

- In the sidebar a sub-agent's tree line hangs from its parent's state glyph and turns into its own, and an agent's
  name stays whole while what it said can still give way to its five characters. (#3374)

### Machine mesh

- Your phone or browser can always reach a computer in a large mesh: when 32 sessions are already open on it, the
  newest connection from another machine makes room and reconnects on its own once there is space again. `mesh status`
  shows how many open sessions are your devices and how many are other machines. (#3509)

### Settings

- See how much your computer sends and receives through the relay: Settings > Machines > Relay usage shows the last
  24 hours by device and purpose (terminal, mesh sync, notifications, ...) and a daily total for up to 35 days, and
  `doriface-host relay usage` prints the same. Your computer counts only the size of the encrypted traffic, never what
  it says, and keeps the numbers to itself. This works on a single computer as well as in a mesh, and a computer that
  keeps no relay connection says so. (#3496)

### Host

- Raise the mesh offline-member probe backoff ceiling (`DIAL_LIMITS.probeMaxMs`) from 5 minutes to 15 minutes while keeping instant presence wakeup, cutting 24/7 `PROVEN_HOST` offline-probe relay wakes by 3x (`doriface-relay#85`).

## v0.1.43 - 2026-12-07

### Terminal

- Mobile and foldable PWA views watching a terminal led by a wider PC viewer now scale the rendered `.term-grid`
  (DOM rows and WebGL canvas together) to fit inside the terminal's content box across folded cover screens, unfolded
  inner screens, fold/unfold transitions, and PC resizes without clipping right-edge glyphs, restoring native 1:1 scale
  before re-measuring when input starts or the PC leaves; watching touch views also keep following the PC's PTY on bare
  focus without stealing or desyncing the PTY, unfolded touch devices reclaim on visibility return after starting input,
  and wterm measures font probes directly on `.wterm` so fit scaling never distorts cell metrics. (#3406)

### Workspace

- Terminal output and machine events still arrive immediately. The client now batches automatic acknowledgments to reduce relay traffic. Terminals that acknowledge output after drawing still do so on the draw schedule. (#2729)
- On desktop, splitting, closing and zooming a pane now moves the panes over 200 ms instead of snapping; each terminal keeps its grid while the panes move and resizes once when they land, a second click mid-move turns the pane around where it is, and nothing moves with Reduce Motion on (#3514)

## v0.1.42 - 2026-12-07

### Terminal

- Desktop split panes that sit unfocused or reattach in the background while another viewer leads the PTY now draw at
  the PTY's grid instead of wrapping full-width TUI footers into ghosted rows, restore and reclaim their own box on
  focus or once the other viewer leaves, and keep hold-release resizes synced after reattaches; narrow split panes also
  reserve right-edge clearance past the scrollbar and card border, drop the redundant inner radius on `.wterm`,
  invalidate cached cell metrics on explicit `fit()` / `adjust-cell-width` changes, and guard column counts against
  device-pixel rounding overflow. (#3594)

### Phone

- Swiping back from the left edge of a phone terminal on iOS (Safari, Home Screen app, and iOS app) now steps back one screen to its space instead of popping twice to the list. (#3593)

## v0.1.41 - 2026-12-07

### Terminal

- Scrolling inside a program no longer switches the terminal away from its GPU-rendered frame. (#3415)
- Opening the pane of an agent that is waiting on a permission prompt shows its card at once, instead of a short flash
  of the Enter/Esc keys strip, and its announcement, while the pane is still loading the screen. (#3583)

### Workspace

- Retry on "The machine order was not saved" now moves the machine once another device has fixed the order, even if
  this page has not yet heard about the fix. (#3583)
- Toggling, collapsing to the icon rail, or resizing the sidebar now holds the terminal grid until the motion settles,
  eliminating mid-slide vertical row and scrollback jumps, aligns the tab strip to the 44 px macOS titlebar, and keeps
  the Doriterm wordmark, sidebar toggle, and traffic-lights safe zone cleanly separated without clipping or overlap.
  (#3586)

### Reliability

- While a machine's host stays offline, its devices wait longer between tries, up to a minute, instead of trying again
  every few seconds; coming back to the window, the network returning, or selecting the machine still tries at once.
  (#3585)

## v0.1.40 - 2026-12-06

### Terminal

- Jump to bottom pressed just as new output arrives now lands on the true bottom and follows output again, instead of
  stopping a couple of rows short of it until more output came. (#3580)

### Workspace

- On an iPad in Split View, Slide Over or Stage Manager, and in a desktop window dragged by its edge, a live resize keeps the layout and the terminal's grid until it stops, then settles once: the program gets one resize instead of one per step, and the sidebar no longer animates its width on the way. (#3498)
- Hover follows the pointer in use, not the device: an iPad with a trackpad now shows hover, and a finger on a touchscreen laptop leaves none behind; splits and pane moves animate for a finger and snap for a trackpad or mouse. (#3498)

### Joining a mesh

- Safari and every iPhone browser on WebKit 27 join again: Join and They match no longer stay greyed out forever,
  because a device key WebKit stores but will not read back is now kept as bytes. (#3574)

### Connection and offline wording

- A host with several terminals open sends their output to the relay in fewer messages: what they write within the same
  8 ms leaves together, and a single keystroke's echo still arrives within one screen refresh. (#3576)

### Reliability

- Terminal output nobody is typing into, such as an agent streaming or a TUI repainting at 20-50 Hz, now leaves the
  host as one encrypted record per 75 ms instead of one per read, so unattended sessions send far fewer relay
  messages; output within half a second of a keystroke still goes out at once. (#3572)

### Pairing

- Pair a device in the desktop app keeps the offer it shows: the app's own request to join this computer's mesh no longer replaces it seconds after it opens, so a phone that scans the QR code pairs instead of being told the link was used already or replaced. (#3520)

## v0.1.39 - 2026-12-06

### Terminal

- An idle terminal no longer wakes the page: the cursor blinks on the compositor instead of a timer that restyled,
  repainted and, with WebGL, redrew the whole terminal twice a second (also while the window was hidden), and a hidden
  window stops asking its machines for git facts, pane previews and the round-trip time. (#3508)
- Replace the terminal `Opening…` center pill and spinner with a pill-free, theme-native inward-converging cipher field that pulls into the center focal core and dissolves smoothly into the live terminal on attach, adapting live across Nord, Light, Dark, and all themes while rendering a clean static single-frame fallback (zero rAF) under `prefers-reduced-motion` and `Animation: Off`. (#3557)
- Programs that ask whether the terminal theme is dark or light (`CSI ? 996 n`, mode 2031), such as editors that pick
  their colors from it, now get an answer, and hear about it when the theme switches.
- Box-drawing corners and T-junctions meet the line they join instead of overshooting it by half a stroke.

### Workspace

- Avoid layout thrash, subtree animation scans, and idle 3-second polling across navigation, roving focus, overlay focus restoration, scroll restoration, and interaction timing. (#3472)
- Answer cards, join requests and other entering cards now ease in from their first frame instead of jumping
  most of the way at once. (#3490)
- A pane dragged onto the tab strip now glides into its new tab. In production builds that arrival played
  instantly: it read its duration from the stylesheet, which the build minifies from 240ms to .24s, and took that
  for 0.24 ms. (#3490)
- Dragging the line between panes no longer reflows the terminals at every step: each keeps its grid while the line
  moves and redraws once at its new size when you let go, and Escape puts the line back without resizing anything.
  (#3493)
- Rows in the sidebar, tabs, menus, file lists and Settings light the moment the pointer arrives and fade out over 120 ms instead of snapping off; a selected row keeps its look under the pointer, and small icon buttons answer only where they are drawn and no longer shrink when pressed. (#3536)
- Give the phone bottom tab bar's active pill breathing room below the top hairline border and center it on the icon across both the 3-tab Home bar and 4-tab Space bar. (#3551)
- Style the terminal `Opening…` loading overlay with terminal-paired foreground and background tokens inside a high-contrast pill so it stays legible on dark terminals in light mode. (#3551)
- Rename user-facing `sub-agent` / `sub-agents` disclosure labels and screen-reader annotations to `child session` / `child sessions`. (#3551)
- Unify bottom tab bar transitions across the Home 3-tab and Space 4-tab bars with persistent bars, `MOTION.layout` pill travel, synchronized icon/label color transitions, and a lightweight opacity-only panel settle that respects `prefers-reduced-motion` and Animation style (`Natural`, `Snappy`, `Off`). (#3551)
- Fix the browser pane toolbar overflowing vertically on mobile and tablet touch viewports so the URL address field and Back/Forward/Reload controls sit cleanly inside the toolbar row. (#3553)
- Keep PC-parity Spaces above Agents/Needs you on iPad (dockable rail in landscape, crisp slide-over sidebar in portrait), auto-hide the touch keybar when an external keyboard is active with a status-bar toggle fallback, and make the portrait/Split View workspace and inspector drawers mutually exclusive with zero overlap.

### Machine mesh

- Reduce cold mesh view allocations and cache lookups across DAG evaluation, cutting 512–4096 record evaluation time by 38–47% and peak test RSS by 44%. (#3460)
- Fix a mesh view ancestry check that could reuse a stale answer after new records arrived. (#3461)
- Removing a machine from a mesh always works, even when the mesh log is nearly full: its last 256 places are kept for
  removals. A removal applies on the machine that made it at once, and mesh status warns once the log is past half
  full. (#3502)
- A computer that wakes from sleep shows as connected again within seconds, instead of up to about a minute later. A phone or browser that was open on it carries on where it was, without redrawing the screen. (#3503)
- A phone or browser paired with a machine stays connected while that machine joins a mesh: it no longer drops and redials
  its session each time the mesh's member list is refreshed, and a machine it reaches through the mesh is no longer
  redialled because its own name differs from its mesh name. (#3524)

### Phone

- A terminal opened again on a phone whose web app was closed or reloaded fills its pane at once. It no longer keeps
  the shorter size of the phone's earlier visit, with blank rows below, until the first key. (#3491)
- The bottom tab bars (Agents, Spaces, Devices, and a space's Terminals, Files, Changes, Devices) now feel like a
  native tab bar: a tap shows on the tab in the very next frame (a Material press layer on Android, a dim and shrink
  elsewhere), a pill behind the current tab's icon glides to the tab you tap, and tapping again mid-glide turns it
  round from where it is instead of jumping. With Reduce Motion on, the
  pill moves without travel. Long-press no longer selects a tab's label or opens a callout.
- A swipe that grabs a screen while it still springs back from the last swipe now follows the finger from where the screen is drawn, and the screen under it stays; a running move that a new command interrupts turns around where it is instead of jumping (#3512)
- Calibrate the phone tab bar retargeting e2e step check against each animation frame's elapsed delta on the 200 ms `MOTION.layout` curve so a single dropped frame no longer causes false positives while still catching snaps and jumps.

### Web app

- Lazy-load the first-run pairing screen and dictation runtime so the initial page preload drops 71 KB raw (19 KB gzip) and terminal loads transfer 152 KB less JavaScript. (#3465)
- Replace Base UI's ScrollArea viewport with a native-scroll overlay thumb so scrolling does not mutate viewport CSS variables or restyle scrolled lists across Chromium and WebKit. (#3478)

### Desktop window

- A returning launch draws the workspace as soon as it can, instead of holding a blank window for about a third of a
  second first: on Linux the first prompt now shows about 0.5 s after the app starts, also on the first launch after an
  update, where it took about 0.75 s. (#3505)

### Settings

- Settings navigation rows no longer flicker, jolt, or drop clicks near edges when hovering and clicking between sections. (#3476)
- Add Settings > Privacy with independent toggles for usage analytics and crash
  reports, a one-click Turn off all switch, immediate local queue deletion on
  opt-out, a Delete my telemetry data action, and automatic sync to this
  computer's bundled host daemon. (#3477)
- Add the one-time first-run diagnostics consent modal (gated off by default
  until rollout) with zero network sends before a choice and closed-schema
  client event instrumentation. (#3477)
- Closing Settings no longer keeps the closed Settings in memory: about 600 page nodes and over 1 MB stayed alive until it opened again. (#3516)
- Settings › Appearance has an Animation choice: Snappy plays every motion in three quarters of the time, Natural
  keeps today's motion, and Off cross-fades instead of moving screens and panels. When the device's Reduce Motion is
  on, Animation stays at Off. (#3518)

### Host install

- Host setup now asks for Bun 1.4.5 or newer, the release with Bun's November security fixes for TLS, HTTP and DNS;
  an older Bun is refused with `bun upgrade` as the fix. (#3500)

### Website

- The nav shows the GitHub mark beside Open the app, on phones too, and that button now sits as a pill clear of the
  nav's rounded end. (#3479)
- The unlabelled pause button left the top bar; a Pause animations line under the live app does the same job. (#3480)
- The Dori links on the makers section and in the opening line go to dori.bot instead of sisyphuslabs.ai. (#3513)
- Publish the Privacy Policy (`/privacy/`) and the Telemetry & Diagnostics Notice (`/telemetry/`), linked from every
  footer, and document every field Doriterm can send in `docs/telemetry-and-privacy.md`, checked against the code in
  CI. (#3526)

### Reliability

- Crash reports: an error-only reporter that sends nothing until you turn crash reports on, scrubs terminal output,
  commands, tokens, ids and home paths from every report, and stops the moment you turn it off. (#3528)
- The desktop app now keeps its loopback host session open when own-mesh admission records the host id (including when
  the host was already published as a learned view member), preventing the workspace and browser panes from unmounting
  and dropping an agent's browser CDP connection.
- Browser pane agent grants now survive re-renders and remounts without leaking listeners or leaving stale dead ports,
  and `agent-browser-pane.e2e.ts` deterministically disposes its scratch `hc` core even on timeout.
- Hidden tabs now pause offline relay reconnect and session-resume loops instead of retrying indefinitely in the
  background, and resume immediately (0 ms) when the tab becomes visible, regains focus, or comes back online.
- Reconnect retries and post-`4404` offline probes now open a single relay socket (`bestOf: 1`) while keeping initial
  connects on `bestOf: 3` for lowest latency.
- Unselected offline mesh members now back off progressively (`30 s -> 60 s -> 120 s`) on `4404 HostOffline`, waking
  immediately when selected or when an online peer signals their presence.
- Added handshake-negotiated Noise-record batching (`"batch": 1`) that packs multiple 64 KiB Noise transport records
  into single binary WebSocket messages up to 512 KiB during bulk terminal bursts and session resume replays, while
  keeping 0 ms flush latency on keystrokes and control RPCs and 100% backward compatibility with older hosts and
  browsers.
- Coalesced rapid host terminal output bursts into full 64 KiB Noise frames on a leading-edge 16 ms cadence (0 ms delay
  when idle or typing), batched concurrent same-tick client JSON-RPC requests into a single write, and raised relay flow
  acknowledgements to 256 KiB to cut relayed WebSocket message volume without adding interactive latency.

### Host

- Add the shared OTLP/HTTP telemetry SDK (`@doriface/telemetry`, off by default), `doriface-host telemetry status|enable|disable|forget` CLI and loopback routes, `DORITERM_DISABLE_TELEMETRY` / `DORITERM_DISABLE_SENTRY` / `DO_NOT_TRACK` propagation from Desktop to the bundled host, immediate offline queue purge on opt-out, and `/v1/forget` deletion. (#3475)

## v0.1.38 - 2026-12-05

### Terminal

- Right-clicking a terminal opens its own menu: Copy, Paste, Select all, Find, Clear screen, Split right, Split down,
  New tab and Close pane, each with its shortcut. A program that tracks the mouse (tmux, vim, htop) still gets the
  click; Shift+right-click opens the menu there. (#3448)

### Workspace

- Tapping a PDF or another viewer beside a terminal on a touch tablet no longer resizes the split. (#3454)

### Keys

- A focused browser pane takes a browser's standard keys, from its toolbar and from inside its page: ⌘L / Ctrl+L,
  Alt+D, F6 select the address; ⌘R / Ctrl+R, F5 reload and ⇧⌘R / Ctrl+Shift+R, Ctrl+F5 reload past the cache;
  ⌘[ ⌘] ⌘← ⌘→ / Alt+← Alt+→ go back and forward; ⌘F / Ctrl+F find in the page and ⌘G ⇧⌘G / F3 Shift+F3 step
  through it; ⌘= ⌘- ⌘0 / Ctrl+= Ctrl+- Ctrl+0 zoom the page; Escape stops a loading page. Copy, paste, cut,
  select all, undo and redo stay with the page, and a focused terminal keeps every key it had. (#3450)

### Machine mesh

- Disconnecting from an attached machine no longer interrupts commands on other connections through the same host. (#3456)

### Website

- The website now lives at terminal.dori.bot: doriterm.com and www.doriterm.com send every page there. (#3447)

### Files

- Source files in the hosted app show keywords, strings and comments in the selected theme's colours. (#3453)

## v0.1.37 - 2026-12-04

### Workspace

- Files browses this machine and added machines with remembered folders, a compact breadcrumb path, and viewers opened on the selected machine. (#3436)

### Desktop updates

- The agent skills the app installs now carry their version, and update with the app. A skill you changed by hand,
  or copied in yourself, is left as it is, and a notice says what was updated and what was not, and why. (#3440)
- A skill with a file linked into it by hand, or installed into a folder named with `skill install --dir`, is
  now kept or updated with the app as it should be, and an update notice never shows twice. (#3443)

### Settings

- Machines shows each agent skill on its own line, including the SDK skill and a copy changed by hand. (#3440)

### Devices

- A machine that is offline or refused now reads as one short line, such as "Offline for 12h · Retrying in 4m", with
  the full reason, fingerprint and machine ID behind Details and a Copy button. (#3441)
- Disconnect… on a mesh machine's row asks first, then removes it from the mesh with the host's signed revoke; it has to
  be paired again to reconnect. (#3441)

## v0.1.36 - 2026-12-04

### Terminal

- Resizing a terminal, or opening one on a phone, with a full-screen program running draws the program's new screen
  in one go, instead of row by row from the top with the lower part of the view still blank. (#3432)
- Phone terminal previews stay readable in Light appearance when terminals use a dark theme. (#3433)

### Workspace

- Cmd+W (Close tab) with a Files, file, browser or other non-terminal pane focused beside a terminal closes that
  pane, as its own Close does, and leaves the terminal running; with a terminal focused it still closes the tab.
  This holds in the desktop app while a browser pane's page holds the keyboard too. (#3422)
- New tabs open at the end of their space, keeping the existing tabs in order. (#3428)

### Joining a mesh

- A Windows PC joins a mesh as a machine from the desktop app: Connect a device > Computer has a Windows choice that
  hands over the invite, and opening or pasting it in Doriterm on the PC offers Join this computer, which names the
  inviting host and its key first and keeps the app running in the background afterwards. (#3416)

### Fixed

- File links from a terminal try its machine first, then the same local path only when the remote file is missing, and show which machine served the file. (#3427)

## v0.1.35 - 2026-12-03

### Terminal

- Adjust how far a mouse wheel or trackpad scrolls through terminal history in Settings → Terminal. (#3401)
- An italic glyph's slant is drawn over the next cell instead of being cut off at the edge of its own. (#3407)

### Workspace

- Files opens as a pane, like a file, a diff or a browser: from the tab strip's + Files and the palette's Open Files, as a tab of its own, split, moved and zoomed like every pane. Each Files pane keeps its own folder, open folders, selection and filter, and a file opened from it shows beside it. (#3394)
- A file, image, PDF or diff pane that names no machine now reads its file on the machine whose window holds it, so
  it opens from every device instead of saying "no such file or folder" on another one. (#3398)
- Dragging the line between panes no longer shakes or lags beside a browser pane or a PDF: the page holds still behind
  a picture of itself until you let go, and PDF pages stretch with the pane without blanking, then redraw once sharp.
  (#3399)
- The Agents list shows only terminals running an agent: a shell at its prompt is no longer listed under Idle or
  counted there. It stays in its space's tabs, and a shell that started an agent is still shown above that agent.
  (#3409)

### Desktop

- A click inside a browser pane's page focuses that pane, as a click in any other pane does, and a pane, tab or agent
  dragged over a browser pane shows its drop preview there instead of under the page. (#3331)
- In a browser pane whose page holds the keyboard, the app's own keys (move between panes, close, split, zoom, the palette) act on the pane as they do in every other pane, instead of going to the page. The page keeps its zoom and text-selection keys. (#3356)

### Files

- In the desktop app, a file Doriterm cannot preview (a video, a binary, one over the preview limit) offers Open in
  default app and Show in Finder (Show in folder off a Mac), and Cmd+Click (Ctrl+Click off a Mac) on a file in Files
  opens it in its default app. An app, script or installer is shown in its folder instead of run, and a file on
  another machine says so instead of opening here. (#3412)

## v0.1.34 - 2026-12-02

### Terminal

- On a phone, the Korean syllable you are still typing is drawn exactly where and as large as it stays once it is
  committed: a terminal drawn with WebGL now centres wide glyphs in their cells, sets their baseline as the page does and
  no longer draws text a little smaller at zoomed sizes. (#3343)
- The phone's key bar has the input card's button again, pinned before the mic, whatever keys you saved. A bar saved with the short-lived "Type in a field" key loads without it, so the button is never drawn twice. (#3362)
- A mouse drag no longer makes the text jump and snap back on a terminal drawn with WebGL, and a selection is a solid
  block in the theme's colours (the window's colours inverted unless a selection colour is configured), shown during the
  drag, after the release and after new output. (#3378)

### Workspace

- The Changes diff is readable in the Day theme, a long line scrolls sideways instead of being cut off, and the
  summary shows how far the branch is ahead of or behind its upstream. (#3242)
- On a phone, Devices and Sessions open as panes, in the same frame as every other pane (Back, the pane's icon and
  title, Close pane) over the tab bar. Close takes the desktop's Devices or Sessions pane out of its tab when the layout
  has one. (#3330)
- Sessions' Peek opens the running terminal as a pane, beside Sessions on a desktop and as its own screen on a phone,
  instead of showing its last lines in a dialog. A stopped terminal is brought back with Restore. (#3330)
- A web link clicked in a terminal opens its page beside that terminal, as a file link does, instead of in a tab of its
  own; the next link reuses that page pane. Every kind now opens by one rule: from a pane, beside it; from the tab strip's
  +, the palette or the sidebar, as a tab of its own. (#3330)
- Who drives a pane is shown the same way for every kind: an agent chip with Take back in the pane's own header, in place of the browser's own bar and coloured border. A pane an agent drives shows its header even alone in its tab. (#3330)
- The tab strip's + lists every kind of pane as peers, each opening as a tab of its own: Terminal, File (pick from the space's files), Diff (pick one of the space's changed files), Browser in the desktop app, Devices and Sessions. A file picked from + or the palette's Open file now opens as its own tab, as a terminal does; a file or page opened from a pane (a link, Files) still opens beside it. (#3330)
- The tab strip's + File and the palette's Open file list the space's files to pick one, and open it as a file pane beside the focused pane, as Terminal and Browser open their panes; they no longer open the Files inspector. Quick open lists files git has not tracked yet too. (#3330)

### Machine mesh

- A host whose relay uplink is closed with 4403 (an answer that came too late, or a refused key) now redials with a
  backoff that grows to 30 s and answers a fresh challenge, instead of staying off the relay until it is restarted. The
  log and `mesh status` keep the relay's close reason, so a timeout and a refused key can be told apart. (#2671)
- The Devices map is one orbit you read at a glance: this device in the middle inside the Encrypted Relay, every
  machine and paired phone around it with its terminals as dots, its state in its ring's colour and mark. A link through
  the relay shows a lock where it passes through it; a direct link goes under it. The whole fleet fits the card on a
  computer and on a phone, where tapping a machine opens its one action. (#3334)

### Phone

- A compatible Home Screen app can use a passkey to ask to rejoin its mesh after its storage is cleared. The restore
  replaces the old device keys; other browser members can verify the request and see when the device rejoined. (#2969)
- Tapping a filter on the Agents screen answers sooner when it brings working agents back: their spinners no longer
  make the page work out its style once each. (#3322)
- Opening Settings no longer flashes the screen under it for a frame once its slide lands. (#3335)
- Opening a terminal does less work before it shows: the terminal measures its cell once for its font instead of once
  for every fit while it opens. (#3344)
- The agents list appears and filters a little sooner. (#3348)
- A phone terminal leaves an 8 px margin under its header and at both edges, so its text no longer sits on the header or the screen's edge. (#3363)
- In the phone's agents list, a session's name gets the whole first line; its space, machine, pin and age move to the line under it, so a name is no longer cut to a few letters. (#3363)
- Redesign phone sub-agent rows with curved tree connectors aligned under the parent tile, recessed child surface and subordinate tile/type scale, inset sibling dividers that leave the tree stem unbroken, and a pill-styled sub-agent fold toggle (#3371).

### Web app

- Join a mesh tells an iPhone's Home Screen app and its Safari tab apart: a Home Screen app added from a paired tab no
  longer says its storage was cleared, a Safari tab that iOS cleared after 7 days without use is sent to the Home Screen
  app (which keeps its own storage), and a tab next to a joined Home Screen app is told to open the app. (#3249)
- Fixed phone terminal header bottom and badge spacing under iOS safe-area insets, synced the Settings Key bar preview with the pinned "Type in a field" toggle, aligned phone AgentCard sub-agent disclosures with the bottom space/machine row, and tightened sub-agent tree-guide alignment. (#3359)

### Settings

- This device's own timings (first screen after a load, tap to next paint, tap to terminal drawn), kept per build on the
  device only, open from Settings > This device and copy from `/perf` into a report. (#3342)

### Web

- doriterm.com shows what Doriterm does today: browser panes, the file, image and diff viewers, the phone's Agents list,
  MCP with the one doriterm tool, and the Devices map, each drawn live by the app's own components. The MCP docs page
  now describes that one tool. (#3338)
- On doriterm.com the code in the live app pictures is drawn again instead of a security-policy error: the page's
  policy now lets the code highlighter compile WebAssembly, as the app's already does. (#3350)

### Desktop

- A click inside a browser pane's page no longer focuses the pane, and the app's pane keys no longer reach a browser pane while its page holds the keyboard: both are taken back for now while their desktop test is fixed, and return in one change. (#3331, #3356)

### CI

- A ready pull request that reaches the desktop app (apps/desktop, apps/web, apps/host or a shared input) runs Desktop and Desktop (macOS), so a desktop change is launched packaged on Linux and macOS before it can merge, not only after it lands on dev. (#3330)
- CI can be started by hand on dev (`workflow_dispatch`); that run takes the nightly's path: every macOS job, and the same runners as a dev push. GitHub fires the nightly schedule hours late or not at all when Actions is busy. (#3257)

## v0.1.33 - 2026-12-01

### Terminal

- A new phone's key bar is esc, ctrl, tab, ^C, ^D, the arrow pad, Paste, | and ~, and Paste can be moved like any key.
  A bar you never changed takes the new row; one you changed stays as it was. (#3189)
- The phone's mic moves to the end of the key bar, before the keyboard's button. (#3189)
- A terminal opens with less work: it reads its theme colors once, in one pass. (#3190)
- Scrolling back through a terminal's history does less work per frame on a phone. (#3200)
- A relative file path a terminal prints (`src/deploy.ts`, `./a/b.ts`, `a/b.ts:12:3`) is a link when a file is there,
  from the terminal's working folder; Cmd/Ctrl-click opens it in its viewer like an absolute path. A word that names no
  file is never underlined. (#3205)
- A file over 8 MB pasted or dropped into a terminal is no longer refused. A file already on the terminal's machine is
  pasted as its path, with nothing sent. One that another machine of your mesh holds stays there at any size, and the terminal gets
  a `doriterm://file/` reference that an agent fetches with the Doriterm skill. Only a file no Doriterm host holds
  (a browser's) is sent, up to 8 MB. (#3224, #3287)
- After a reconnect, output printed while the connection was down is read back into the terminal's history, so
  nothing scrolls away unseen. "Output may be missing" now shows only when it really could not be recovered. (#3228)
- When an agent clears its history and draws a shorter transcript (omo compacting its context), the terminal ends at its
  last line again: scrolling no longer goes on past it into blank space, and new output is followed. (#3236)

### Workspace

- Sessions lists the terminals a machine restart stopped, with their folder and command, and restores one or all of
  them; only a shell or an agent session re-runs, and any other command is typed at the prompt for you to run. (#3162)
- The command palette has a Files group: typing part of a file name finds it in the space, on whichever machine the
  space is, and opens it in a viewer. When the files cannot be listed, the group says a newer core finds them. (#3179)
- A text file opens with line numbers and syntax colours in the theme's own colours, drawn by Pierre's open-source code
  renderer and its fast Highlights engine, with its find bar (Cmd/Ctrl+F), wrap, Copy, and a footer naming the language,
  encoding, line ending and line count; a Markdown file opens rendered by Pierre's Words (headings, lists, tables,
  math, Mermaid diagrams, links, its images, highlighted code with Copy), as Source, Split or Preview. (#3202)
- An agent or a `path:line` link can steer an open text viewer: the pane's `scroll.line` brings that line into view and
  marks it, `wrap` wraps long lines, and the new `find` marks matches. (#3202)
- The hosted app's security policy lets the image viewer show the picture it read (`img-src` allows `blob:`, as the
  desktop app already did). (#3202)
- The tab strip's + opens Terminal and File; the agents you can start sit under Terminal. File, also Open file in the
  command palette and the Shell menu, opens Files with the keyboard in its tree, and the file you pick opens beside the
  pane you were in. (#3206)
- In the desktop app a web link from a terminal opens in a browser pane by default; add Shift to the click to open it in
  the system browser. A choice already made in Settings, Links stays. (#3206)
- Image, PDF and text viewers are framed as cards like terminals, open beside the focused pane with the row shared
  evenly, and a Cmd/Ctrl-clicked path opens beside like a file from Files, reusing that tab's viewer of the same kind.
  (#3210)
- An unreachable machine's pane says so and offers Reconnect and Open Devices; Remove stays in the machine's menu and in
  Settings, and the sidebar no longer repeats the warning while that machine's space is on screen. With the Devices panel
  focused, the status bar says how many machines are reachable. (#3214)
- In the desktop app the tab strip's + also opens Browser, and the command palette has Open browser: a browser pane with
  no page yet, ready for you to type an address. (#3217)
- A file's diff in the Changes view is drawn by Pierre's diff renderer: syntax colours, word-level changes, line numbers that a screen reader reads as "Added line N" or "Removed line N", coloured +/- counts in its header, wrap and Copy patch as in the file viewer, and Open file to show the working-tree file beside the diff. (#3222)
- The Devices hub no longer says a connected machine has 0 spaces while its layout is still being read: it shows the
  count this device saw last, or "Counting…" until one is known, and 0 only when the machine has no spaces. (#3227)
- The Devices hub opens on a map: this device in the middle, paired phones and browsers on one side and every machine
  on the other, grouped by how it is reached, each with a link whose style says whether it is in use, standing by,
  connecting, asking for a login or unreachable. A state change restyles its link in place and pulses once. Select a
  node for its one action (Open, Sign in, Reconnect); on a phone the map stands up and a tap opens it in a sheet. Find a
  machine, zoom, and Map | List (the rows as before), which the hub remembers. Motion pauses when the map is out of view
  and stops under reduced motion. (#3273)
- A tab dragged past the end of the tab strip no longer scrolls it on into empty space, a tab with several panes
  dropped onto a pane moves all of its panes, and a double-click on the line between two panes evens them out. Thanks
  to @StableFluffy. (#3277)
- The command palette finds a command from several words in any order, and lists your spaces and the Settings sections
  to jump straight to. Thanks to @StableFluffy. (#3279)
- A file opened in a viewer pane closes like a terminal pane: the × at the end of its header, or the close-pane key
  while it is focused, which no longer closes the terminal beside it. (#3311)
- The inspector has a Changes tab: the focused folder's changed files (edited ones with their added and removed lines,
  new ones marked New), its branch and how far ahead or behind it is, and a box to commit them all. Clicking a file opens its diff against HEAD as a pane, inline
  or split. Git runs on the machine that owns the folder. (#3128)
- The inspector has a Worktrees tab: every checkout of the focused folder's repository with its branch, its folder, and
  whether it is clean or changed and how far ahead or behind its upstream. A checkout opens as a new space, or switches to
  the space already showing it; a branch name makes a new worktree beside herdr-app's, and a clean one can be removed
  after a confirmation. Git runs on the machine that owns the folder. (#3209)
- Every pane is one kind of pane: files, images, PDFs, diffs, web pages, Devices and Sessions are drawn in the same
  frame as a terminal, with the same header in a split (Split right, Split down, Zoom, Close, drag to move), take the
  focus when clicked, and the pane keys act on them. The close-pane key in a page, a diff or Devices no longer closes
  the terminal beside it, and a tab showing a file or a page drags into another tab's panes like a terminal's tab. (#3330)
- Typing straight after choosing Terminal from the tab strip's + reaches the new terminal in full again, however busy the
  computer is; the first key was sometimes lost. (#3281)

### Machine mesh

- A device added to the mesh appears on every other device within about a second, on the connection it already has:
  phones and browsers follow their machines' membership instead of reading it once per connection, and a device that
  was offline catches up when it reconnects. Settings > Machines, Settings > Devices and Settings > Mesh now agree.
  (#3282)

### Joining a mesh

- Pasting an invite that traveled through a chat app now works: the escaped `&`, `<link|label>` wrapping, zero-width
  characters and stray `mailto:` a chat adds are taken back out before the link is read, and an invite a chat still
  damaged says to copy it from a code block or scan its QR code. (#3253)

### Phone

- Opening a terminal or a space answers the tap sooner: the list underneath is no longer
  restyled while the new screen slides in. (#3188)
- Swiping the key bar no longer makes the page lay itself out on every step. (#3191)
- Back tapped while a screen is still sliding in takes it off from where it is, and the screen underneath slides back
  from where it was, instead of both jumping first. (#3234)
- Swiping Settings away slides it off from where your finger let go, over the screen it returns to, instead of making
  it vanish over an empty page. (#3234)
- Inside a space the phone has its own bottom bar: Terminals, Files, Changes and Devices. Changes reviews the space's changed files, each diff under its row, and commits them with one button. A terminal's header shows the agent's name chip, its title over space and machine, and a split button, as in the design photo. (#3288)
- A terminal opened on the phone fills down to the keys at once: its grid no longer stays at the size its first attach
  was sent at, leaving blank rows over the keys until the first key, the input card or the keyboard. A stored key row
  equal to any default an earlier release shipped takes today's default; a row you changed stays as you set it. (#3312)
- With the keys docked over the home indicator, raising the keyboard no longer leaves a band of page between the
  terminal and the keys: the terminal ends at the keys at once, not only after the input card opens and closes. (#3139)
- Settings > This device shows which build the app runs (version and commit), and the top-edge readout adds a keys
  line with the terminal's bottom, the key bar's top and the page height, for checking the key bar's spacing on an
  iPhone. (#3139)
- A key bar still holding the default keys from before the scrolling strip now shows the current default (ctrl, cmd,
  shift, tab, esc, arrow pad, shift-tab, ...); a key row you arranged yourself stays as you left it. (#3139)
- A space lists every tab, also one that shows a file, a page, Devices or Sessions, and draws those panes in its tab map
  with their icon and title. A tap opens the pane as a screen of its own, the same way for every kind: Back to the space,
  its icon and title, Close pane. A file opened from Files uses the same screen. (#3171)

### Desktop window

- The Devices hub lists a phone or browser taken into the mesh while it is open, without reopening it. (#3282)

### Settings

- Settings > Keyboard is now Key bar: the bar as the terminal draws it, the keys in the bar's order with a grip on every
  row to drag them, Edit to remove one, and Add keys to put one in. (#3189)
- Searching Settings for skill, Claude, Codex or opencode finds the agent skill, and the desktop app's View menu opens
  the command palette. Thanks to @StableFluffy. (#3280)

### Connection and offline wording

- A short drop shows nothing at all: the page reconnects by itself. Only an outage past 10 s shows one small
  indicator beside the terminal, never over it, with no Try again buttons for what the page retries on its own. (#3230)
- A terminal whose machine goes offline keeps its last screen instead of being replaced by a notice, unless you need to
  act (sign in, pair again). (#3230)
- Typing that could not be sent is now a small note on that terminal, and layout changes made while disconnected are
  saved once the connection is back. (#3230)

### Files

- On a phone, a space's screen opens its Files: folders open one screen each, a file opens as its own screen with its path from the space and its change mark, and Back walks up the same way. The file opened last in the space's Files shows under the list with its change and when it was written. (#3182)

### Web

- The "Waiting for input" keys and the answer card show as soon as the agent's prompt is on screen: they are read from
  the page's own copy of the screen as output lands, where a Claude Code or Codex prompt the card could not read used
  to keep the keys hidden for about 2.5 s (3 s or more over the relay). (#3269)
- After you answer a card from this device, it goes as soon as the agent moves on instead of staying 4 s; an answer
  from another device still says who answered. (#3269)
- The "Waiting for input" keys are now an answer card like the approval card: a Needs you badge, the agent's own prompt
  line, Enter, Esc and the arrows as buttons that show the key you pressed, under the output on every layout and in one
  row on a phone. (#3269)
- An agent can show you a pane (the doriterm-ultimate skill's `dt.workspace.focus`): every device showing that window
  moves to it, except one where you typed or clicked in the last few seconds, which says "<agent> opened <name>" with
  Go instead, so an agent never takes the keyboard from you. A reload never replays an old request.
- Files: a filter field above the tree shows only the files whose name matches, and the folders above them. The filter
  is the space's, so another device or an agent (the doriterm-ultimate skill's `dt.files.filter`) sets it too; Escape
  clears it.
- Files: an open tree follows folders another device or an agent opens or closes (the space's inspector state, written
  by the doriterm-ultimate skill's `dt.files.expand` and `collapse`); a person's own toggle is never undone by its echo.
- A Codex approval card offers every option of the dialog: a row only the cursor reaches (an MCP request's "No, but
  continue without it") is kept and answered with the arrow keys, and a dialog with a row the screen cuts short shows
  the "Waiting for input" keys instead of a card missing that option. (#3194)

### Desktop

- macOS dictation keeps listening when the microphone changes before you speak, for example AirPods connecting just
  after you press the mic, instead of stopping with "microphone unavailable". A change after you have spoken still
  ends the dictation and keeps your words. (#869)
- Browser panes: the address bar matches the design, with back, forward and reload, the page's address without its
  scheme, and "via" the machine whose terminal opened it. A link to another machine's localhost no longer opens this
  computer's page under that machine's name; the pane says the port is only open there. (#3127)
- macOS dictation works in a language this Mac has no on-device recognizer for, such as Korean before its Dictation
  download is installed. Settings > Voice input says that language's audio goes to Apple's servers, and the first
  dictation asks once: Use Apple's servers, Choose Soniox, or Cancel. Once macOS has the language on the Mac, dictation
  goes back on the device by itself. A failed dictation now says why, with macOS's own error code where it has no
  named reason, and "Dictation is off in macOS" gets its own message. (#3262)

### Tablet

- On a touch tablet the terminal keys from the phone sit under the panes and type into the focused pane, and the sidebar lists the agents (Needs you, Done, Working) above the spaces, as in the design photo. (#3319)
- On a touch tablet in landscape the sidebar holds only its lists: the sidebar toggle leads the tab bar, search and a menu with Devices, Settings and Connect a device end it, as in the design photo. (#3319)

### Browser pane

- An agent can drive a browser pane in the desktop app when it asks for it: the pane shows which agent is
  driving, the agent reaches only that pane's page, and Take back ends its access at once.
- A browser pane keeps a page zoom of its own, set by an agent or on another device, and the page keeps it as it
  navigates.

## v0.1.32 - 2026-12-01

### Terminal

- A terminal whose stream ends while its first screen is still arriving is drawn as it stands instead of staying on
  its old screen. (#3172)
- On Windows, a terminal opens with its prompt and history again instead of a blank pane with only a cursor: the first
  screen a Windows host sends now ends where the view expects it to. (#3192)

### Workspace

- The Devices hub reads like the design: each machine says its system, architecture and how it is reached, a connected one its load,
  and every row has one Open action; a paired phone or browser shows what it runs in, what it may do and whether it is on now.
  (#3133)
- A pane whose machine cannot be reached says its terminals are still running there, when it was last in
  contact, and offers Reconnect and Open Devices; it never reads as if the work were gone.

### Joining a mesh

- A browser join no longer ends in "Not joined: The operation failed for an operation-specific reason" when Safari's
  engine refuses a new key once: the key is made again. (#3174)

### Phone

- The approval card for a waiting agent sits under the terminal output and above the key bar, as in the phone mockup,
  and neither it nor the "Waiting for input" strip resizes the terminal as it appears or goes, so the agent does not
  redraw under the answer. (#3165)
- In the installed iPhone app the key bar sits right on the keyboard again, with no empty band between the terminal, the bar
  and the keyboard: the home-indicator space is kept only while the keyboard is down. (#3139)

### Files

- Doriterm can list a folder and its git change marks on any machine, the base of the Files inspector. (#3123)
- A file opened from Files shows its path from the space folder, a Modified chip when it has
  changes and Read-only with its machine in the viewer header, with line numbers beside the text.

### Web

- The answer card for a waiting agent looks like the phone mockup: a Needs you badge, the agent's question as its title,
  the command, and the agent's own options as numbered rows. It grows before it scrolls, so a few short options all show
  at once on a phone. (#3184)
- On an iPad and on a desktop, too, the card and the "Waiting for input" strip sit under the terminal output instead of
  over it, and neither resizes the terminal as it appears or goes. (#3184)

## v0.1.31 - 2026-12-01

### Terminal

- Agent images drawn with Kitty Unicode placeholders appear at their cells instead of showing placeholder characters. (#2724)
- Terminals draw with WebGL where a GPU draws them, and fall back to the
  previous renderer on a software GPU or when WebGL is missing. Many busy
  panes now use about half the main-thread time. (#2831)
- Korean and other wide characters fill their two cells with WebGL, and a
  full-screen redraw on a phone keeps the view at the bottom. (#2831)
- A terminal opened over a slow link (a page reload, the app reopened after the system closed it, a phone opening a
  running terminal) draws the end of its history at once instead of scrolling through it from the top. (#3151)
- An image still arriving when a terminal is opened or reconnected is no longer cut by the cursor shape and drawn as
  base64 text. (#3152)

### Workspace

- Dragging a split pane up to the tab strip now shows a hollow "Move to new tab" tab where it will land, the new tab appears in that place with a short move, focus follows only a pane that had it, and a toast says it moved. (#3074)
- Drag a tab onto another space in the sidebar to move it there: the space shows a hollow slot where it lands, a space on another machine is dimmed and says why it cannot take it, focus follows only the tab in view, and a toast says where it moved. (#3077)
- A tab dragged over a space on another machine now gets a plain no: the space dims, shows no slot or highlight, the cursor turns not-allowed, and one line says why (#3087).
- Devices: one view of every machine this window reaches and every phone or browser paired to this computer, each
  with its state (Connected, Connecting, Needs login, Unreachable) and one action. Open it from the sidebar's
  Devices, the command palette (Open Devices) or the phone's Devices tab; agents open it with dt.devices.show(). (#3092)
- A Doriterm panel this version cannot show says so and offers Close panel, instead of naming herdr-app. (#3092)
- File paths a terminal prints (absolute or from ~) open with Cmd or Ctrl and a click in a read-only viewer pane on
  that terminal's machine: text as text, images as images, PDFs as pages, up to about 8 MB. (#3099)
- Panels share one contract: kinds, addresses, saved state and events, so Files, Changes, viewers, the browser and the
  Devices hub behave alike for people and agents. (#3130)
- A tab that shows one terminal goes by that terminal's name wherever it was renamed (the session menu, the Agents
  list, a phone, herdr-app or hc): the tab strip, the phone's lists and its header no longer keep an older name.
  Renaming from the session menu renames the tab too. (#3119)

### Machine mesh

- A host whose link to the relay died without a close (after sleep, a VPN or network change) notices within 75 s and
  reconnects, instead of staying offline to every other device until restarted. (#3082)
- The status bar says Mesh offline, with the reason, while this machine's host cannot reach the relay, instead of
  Connected while the other devices see it offline; `doriface-host mesh status` says it too. (#3082)

### Phone

- Opening a terminal, going Back and opening Settings on a phone run on the graphics chip again: the spring motion
  is a curve Safari hands to it instead of one it plays frame by frame, the screen underneath is copied and laid out
  once instead of twice, and it dims by a fading shade instead of a filter repainted every frame. The motion looks
  the same. (#3089)
- The search at the top of the Agents list now narrows the list in place as you
  type, instead of opening the command palette over it; the palette has its own
  button in the header. (#3106)
- Going Back from a space no longer leaves a dimmed ghost of its tabs on the screen: it no longer flashes over the
  Spaces list after Back, or under a space you open right after. (#3109)
- A tap no longer leaves a hover look on a row or button: hover shows only for a mouse or trackpad, and a Settings
  row's press fill now covers the whole row and follows the card's rounded corners. (#3107)
- When iOS or the browser clears an installed app's storage, Join a mesh now says so plainly: the device was paired
  before, its machines and terminals are untouched, and an invite joins it again. A device that was never paired, or
  left its mesh on purpose, sees no such notice. (#3116)
- Opening a screen or going Back does less work: the app reads the window's size once per resize instead of on
  every render. (#3145)
- Letting go of a swipe back starts the slide sooner: fitting its curve takes a few milliseconds instead of
  about fifteen. (#3147)
- Lists and Settings scroll smoothly on iPhone: a scroll no longer makes Safari restyle every row on each scroll
  event. (#3156)
- Opening a terminal or a space, going Back and swiping back are quicker: the screen underneath is the real one,
  kept in place for the slide, instead of a copy drawn again for every push. (#3164)
- The "Waiting for input" card sits under the terminal output and above the key bar, as in the phone mockup, so it no
  longer covers the newest lines. (#3113)

### Web app

- app.doriterm.com answers robots.txt with real rules instead of the app page, and names its canonical address, so
  search engines index its start page and leave pairing and settings links alone. (#3092)
- The app starts with less code: Settings, pairing, joining and the perf page load as their own pieces when they are
  opened, so the first screen shows sooner. (#3096)

### Settings

- A browser paired with a host can list that host's terminals over MCP from
  Settings > Device > MCP. It disconnects after showing the list. (#2845)
- After a reload while the host is down, the host row in Settings > This device keeps saying why the host is not
  answering between reconnect attempts, instead of showing Connecting almost all the time. (#3085)
- Links: choose whether web links and email addresses a terminal prints open at once, ask first, or are copied. (#3092)
- Links: File paths open in a viewer pane, ask first, or are copied. (#3099)
- A fresh install picks Nord for dark and the new Nord Light for light, and its terminals stay on dark Nord even while
  the app is light. Appearance > Terminal switches between Always dark and Match app, and the theme list marks the
  defaults. An appearance you already saved keeps its themes and its terminals as they were. (#3122)
- Settings > This device > MCP lists the paired host's terminals again: the
  browser now asks the host's one MCP tool, which replaced the one it looked
  for. (#3160)
- Pressing Ctrl+Comma (Cmd+Comma on a Mac) on Settings closes it again, as do Escape and the close shortcuts, even
  right after it opens: no key pressed while Settings first loads is lost. (#3101)

### Connection and offline wording

- In loopback mode, a host on this computer that no longer accepts the page's token now says so ("This computer's host
  no longer accepts this page's token") and stops retrying, instead of "Your host isn't answering" retried for ever. The
  desktop app, which hands the page its host's current token, keeps retrying with the new token.

### Website

- doriterm.com describes Doriterm to search engines as an application (structured data) and gives link previews its
  own title and description. (#3092)
- doriterm.com's pages reach the browser gzipped, about a quarter of their size, so the page shows sooner on a phone.
  (#3098)

### Desktop

- While this computer's host is out of the mesh, the app restarts it by itself first, and offers Try again only if it
  is still out after that. (#3082)
- Browser panes: in the desktop app a web link can open as a pane beside your terminals, in a session of its own
  with no access to the app. Choose it in Settings, Links, Web links. (#3100)

### Files

- Images open with Fit and a zoom percent in the pane header, and zoom with
  Command plus and minus, pinch or Control and the wheel; Command R turns them. (#3135)

## v0.1.30 - 2026-11-30

### Terminal

- On an iPhone, the Korean syllable still being typed is drawn at the same size as the syllables already in the
  terminal, also after the terminal resizes. (#3046)
- Typing Korean on a phone now draws the syllable being typed exactly as the grid draws it once committed: same
  size, same cells, same baseline, drawn by the preedit overlay instead of the input field's own text. (#3071)

### Machine mesh

- Settings > Machines no longer warns that the status document disagrees with machine.list for a machine that was
  removed from the mesh and joined it again under the same name, or for a member whose line state comes from a newer
  host. A removed key whose own line is still connected is still flagged. (#3065, #1820)
- A browser or phone paired to a machine and connected to it is taken into that machine's mesh while it stays
  connected, retrying on its own, and Settings shows it being added, or the machine's reason it has not been yet, instead
  of asking it to join a mesh. A machine that is switched off no longer stops new devices from joining after a restart
  once it has said it reads the current format; a refusal names the machines that still have to. (#3070)
- A host no longer starts a line to every attached machine of another member on every poll: failed adds back off (30 s doubling to 30 min), at most 4 run at once and 6 a minute, and a machine its own core does not reach is not added at all. (#3079)

### Phone

- Opening a space or a terminal on a phone no longer shows the Spaces list and the new screen drawn over each other:
  the new screen always covers the one beneath it, which slides a third of the way off and dims, as on iOS, and comes
  back the same way on Back. (#3045)
- On the Agents list, each filter pill takes a tap anywhere in its 44 px box, the state glyph is read out again, the space and the machine each keep their own tooltip and a few characters, and a long word in an agent's summary wraps instead of running past the card. (#3080)

### Reliability

- A layout change you make right after the page lost one read of the layout (a slow or dropped link) is saved again
  instead of being refused or, for a pane whose program ended, silently put off until something else reloaded the
  layout. When the layout still cannot be read, the notice now says why. (#2437)

### MCP clients

- An MCP client now sees one tool, `doriterm`, which runs any Doriterm command the way the `hc` CLI takes it (`["ls"]`,
  `["send","t3","hi"]`, `["file","read","/etc/hostname"]`, `["mesh","status"]`). The Doriterm skill comes attached as its
  manual, as MCP resources and a prompt. Commands that need a person (attach, stopping the core, removing a machine) and
  any path into the host's private state are refused. `doriface-host connect --mcp` no longer takes `--tools`. (#2789)
- An MCP client can list a folder, stat a path, find files by name, search file contents and read a binary file in
  parts (`file_list`, `file_stat`, `file_glob`, `file_grep`, `file_read_bytes`), on this machine or another one, and
  `host_status` answers the host's version, id, relay and paired devices. (#2735)

## v0.1.29 - 2026-11-30

### Terminal

- A new terminal opened with nothing focused (the first tab, or New tab from the phone's Agents list) starts in your
  home folder. It used to start wherever herdr-core happened to be started from, which could be `/tmp`, so files
  saved there were lost on the next restart. (#3040)
- The host's service on macOS and Linux runs from your home folder. (#3040)

### Workspace

- Hiding and showing the sidebar slides it with the terminals beside it, and the terminals resize once instead of on
  every frame. (#3036)

### Phone

- Screens, Back and sheets move on iOS springs, and a release carries the speed of your finger. (#3036)
- Swipe from the left edge of a terminal, a space or Settings to go back; the screen follows your finger and springs
  back if you let go early. (#3036)
- Drag a bottom sheet down by its title to dismiss it. (#3036)

## v0.1.28 - 2026-11-29

### Terminal

- A pane split off right after the first terminal opened is the focused pane, as it holds the keyboard: a pane key, a
  pane action from the palette, or closing the palette no longer acts on the pane it was split from. (#2942)
- Program resume is sturdier: opening Doriterm again right after the core stopped now brings resumable programs back
  at once instead of on a later connect, a resume report ended by BEL at the full 4096-byte size is read, and a
  report that repeats its `mac` is refused. (#3016)
- New keys for the phone's key bar: Shift Tab, ^R (reverse search), ^D (end of input) and ^Z (suspend), and the arrow
  pad is now a key you can move or remove in Settings > Keyboard like any other. (#3027)

### Fonts, Korean text and the terminal

- On a phone's Korean keyboard, the syllable still being typed is drawn only in its own cells at the cursor: the
  syllable before it no longer shows through it, also while the keyboard's suggestion bar comes and goes or the
  terminal resizes. (#3019)

### Workspace

- Agents are listed in one order everywhere: Needs you, Done, Working, Idle, then an unreachable machine's. A finished
  agent you have not looked at now sits right under Needs you in the sidebar, as it already did in the tab strip and
  the command palette. (#3020)

### Phone

- Opening a terminal slides its screen in again, mirroring the Back that slides it off; pushed screens stay opaque while
  they slide, so the list no longer shows through them. (#3025)
- Back, sheets and the drawer start moving on the first frame and leave at an even pace, instead of holding still after
  the tap and then whipping off. (#3025)
- With Reduce Motion on, sheets and pushed screens cross-fade instead of appearing in one frame. (#3025)
- The Agents screen shows each agent as a card: its state, name and age, what it said last, and its space and machine.
  An agent that needs you is outlined and says so. (#3020)
- The terminal's key bar is one bar: the input card and keyboard buttons stay put at its right end, and every other
  key scrolls in one strip with a fade at the edges, instead of pages with dots. (#3027)
- The default keys are ctrl, shift, tab, esc, the arrow pad, Shift Tab, ^C, ^R, ^D, ^Z, alt and ~ | / -, then Return,
  Switch session and Paste. A bar you never changed takes the new order; a bar you changed keeps its order and gains
  the arrow pad at its end. (#3027)
- The arrow pad opens right above its key wherever the strip is scrolled, and closes when the strip scrolls. (#3027)
- The terminal's header is one compact row (Back, the session's name and place, how it is connected, and its menu),
  so the terminal shows more rows. (#3027)
- The input card is one slim line with the mic and Send inside it; it grows as the text wraps, up to five lines. (#3027)
- Settings slides in opaque over a still picture of the screen under it; the list no longer shows through it while it
  slides. (#3030)

### Web app

- A paired or joined browser, installed app or phone no longer shows Join a mesh for a moment at launch before its
  workspace: until the app has read what the device is joined to, it shows a quiet start screen instead. (#3023)

## v0.1.27 - 2026-11-29

### Terminal

- Korean typed quickly in a remote terminal shows each syllable as soon as it is typed, as English letters already did:
  a syllable the macOS input method finished after the next one had started used to wait for the remote machine's echo,
  so typing stuttered on a slow or Wi-Fi link. (#3010)

### Workspace

- The icon rail never cuts a row in half at the divider or the footer: its lists show whole rows and scroll a row at a
  time. (#3001)

### Machine mesh

- Only your own devices approve an AI agent's first connection or open an invite that admits without asking: an
  assistant connected over MCP can no longer answer an agent's join, open a device invite, or write the approval and
  invite documents. A device invite also ends a recent `mesh pair --auto` window. (#2993)

### Settings

- Settings keeps one size at every width: on a wide phone the section cards reach the same edges as the search field,
  on an iPad in portrait the dialog fills the height instead of leaving the lower part of the screen empty, and the
  search field draws its "e.g. theme" hint whole. (#3001)

## v0.1.26 - 2026-11-28

### Terminal

- Keep the filled page dot within the phone's keys row when a resize reduces the number of pages. (#2811)
- On an iPhone, Korean typed in the terminal no longer repeats a syllable or loses the space after it when the
  keyboard's key release arrives before its edits, on the 2-set and 천지인 keyboards alike. (#2854)
- A program can now ask to come back after a restart. Doriterm gives each terminal it starts its own OSC 7577 token,
  and a program that reports how to resume itself (the Program Resume Protocol) is started again in your shell after
  the core restarts or the machine reboots, once, with its arguments exactly as reported. Reports without the
  terminal's token are ignored, nothing runs as another user or as root, and `doriface-host --no-resume` turns it off.
  See docs/program-resume.md. (#2857)
- A terminal's own answers to a program's questions (its replies to queries, its focus reports) no longer count as you
  typing: they no longer make that window size the terminal for everyone, and the terminal core can tell them from your
  keys. (#2883)
- On a slow or busy page, a program's full redraw (an agent's transcript after a resize) is no longer let go halfway
  and drawn climbing up the screen line by line: it is drawn once, whole. (#2901)
- Choosing a theme in Settings → Appearance now repaints open terminals, including split panes and scrollback, without reopening them. (#2971)
- A phone or iPad only watching a terminal that a desktop is using draws it at the desktop's size, so an agent's
  status line, spinner and rules are no longer left behind in copies; the first typing or keyboard makes the phone's own
  size the terminal's, as before. (#2974)
- A phone opening a terminal no other device is using draws it at the screen's size and gives the program that size
  as the page settles (the terminal font arriving, the browser's bars settling, a rotation, coming back from another
  app), with nothing to tap first. (#2988)
- With a terminal open on two devices, a window that reconnects no longer takes the terminal's size from the device
  you are using: a pane in the background keeps its own grid until you focus it there (#2995).
- On a busy computer, resizing a terminal (dragging a split or the window) while a program had left the screen
  mid-update no longer freezes the screen until the drag stops: the update shows a second after the program's last
  output, as on an idle computer. (#2941)
- With a terminal core that marks where its paint ends, reopening a terminal on a slow link or a busy phone draws its
  history once, whole, however long it takes to arrive, instead of sometimes climbing up the screen line by line.
  (#2794)
- On a Mac, resizing a terminal (dragging a split or the window) while a program had left the screen mid-update no
  longer freezes the screen for up to 20 seconds: it shows the update a second after it began, as on other machines.
  (#2922)

### Workspace

- A space the app makes for a terminal no tab shows (a lane an agent opens for new work) is now named after the work
  itself, its directory or the program it started, and only an existing Home space still takes them as before, instead
  of every such terminal landing in a generic Home. Two such directories that end the same way are told apart by
  their parent folder, as other folder spaces are. (#2670)
- A lane's tab (a command started with a name, as agents start their lanes) now reads the lane's name from the first
  tab on, and follows it when the lane is renamed. The label truncates with its whole title on hover. A bare shell
  keeps its place as a number, renamed or not, and a program's window title never names a tab. (#2670)
- A pinned sub-agent no longer moves its parent into its own section, an added machine keeps its folded agents until
  its terminals arrive, and on a phone the fold control no longer takes taps meant for the agent's status. (#2799)
- Drag an agent from the sidebar onto the panes to make it a pane there: near an edge it goes beside that pane, in the
  middle the two trade places, with the same preview as dragging a pane by its header. On touch, hold the row first.
  (#2817)
- On an iPad in portrait the sidebar drawer slides in from the edge with its backdrop fading in, and slides back out when it closes; Escape closes it again. (#2875)
- Settings fades and scales in over the workspace on a wide screen and fades out when it closes. (#2875)
- A split pane's header and the dimming of the other panes follow focus over a short colour change. (#2875)
- Closing a just-opened tab before the machine has placed it in a space now waits until it is placed, with the tab's
  close button showing the close was taken, and then asks "Close space?" as closing a space's last tab always does,
  instead of ending the shell without asking. (#2911, #2913)
- A terminal ended or closed before the machine placed its tab no longer leaves a tab behind that waits for a terminal
  that is gone. (#2913)
- Turn off **Show app name** in Settings → Appearance to keep the workspace icon without the Doriterm name beside it. (#2970)
- A tab whose program ended because its holder process died or the core stopped now goes by itself, as one that exited
  does, instead of waiting to be shown and then saying "This session ended" (#2986).
- Close tab on a pane that says "This session ended" always closes it, as does closing that tab, even after an earlier
  layout write was refused; if the layout still refuses the change, it says so again instead of doing nothing (#2986).
- A sub-agent no longer goes away when the agent that started it ends: it keeps running, listed on its own with an
  ownerless mark, until you close it. (#2991)
- The Agents list's Needs you count now says what the Agents badge says: an agent listed there only because one of
  its sub-agents needs you is shown but not counted. Every status section counts its agents whose own state is that
  section's, and an agent placed there by a sub-agent only when nothing else under it is counted, so a listed section
  never shows 0. (#2881)
- A sub-agent an agent starts on another machine is listed under that agent, folds with it and counts toward its
  urgency, as a sub-agent on the same machine does. Before, it was a row of its own. (#2779)
- Drag a top tab onto a pane edge to split it there, or onto the center to swap terminals. If the tab has several panes,
  only its focused terminal moves. Drag a split pane's header back to the tab strip to give it a tab of its own (#2924).

### Machine mesh

- A macOS or Linux member no longer dials its peers with herdr's Windows command line: `doriface-host connect` now
  exits 255 when it could not reach a member (no host running, a refusal, a line closed before the member spoke), the
  code herdr reads as "the connection itself failed", so it keeps the one reason instead of trying the member again as
  a Windows machine, a second try per failed redial that could pin a member as Windows until its core restarted. (#2019)
- One machine can be in several meshes: `DORITERM_PROFILE=<name>` (or the setup skill's `--profile <name>`) runs a
  separate host with its own keys, state dir, hc session and port, and every `doriface-host` command follows it.
  Profiles share the OS user, so they are not a security boundary between meshes. (#2858)
- A browser or phone can be a member of several meshes at once, each knowing it by keys of its own, so no mesh can link it to its identity in another. Joining another mesh adds it instead of refusing (two joins at once, in two tabs, still get two identities), and with more than one mesh Settings lists them with Show to pick the one in view and every machine row names its mesh. Leaving or forgetting one mesh keeps the others, deletes that mesh's keys and its saved push route, and drops it in every open tab; a leave cut short is finished on the next start. A browser's existing membership moves over unchanged. A machine you also pair this browser with directly is reached with the pairing key, so that machine sees both identities. (#2890)
- After Approve on a join waiting in Settings > Machines, the row now says what the host made of it: still sending,
  waiting for the joining device to confirm the code, no longer held there (it expired or was answered elsewhere, so a
  new invite is needed), or the host's reason for refusing it, with the answers offered again. A refused or stale
  approval used to read "Waiting for <name> to confirm the code" for good. (#2936)
- A device or machine asking to join now reaches you wherever you are: a card rises over the workspace on every device
  you use, with the name, the code to compare and what approving gives, and Approve or Deny answers it on the machine
  that opened the invite. Settings > Machines lists joins waiting on any machine of the mesh, not only on the one this
  app is attached to, where an invite opened on another machine used to wait unseen until it expired. (#2939)
- A browser or phone that just joined your mesh now shows under Browsers and phones in Settings > Machines, with when
  it last opened a session, instead of as an offline machine "not added here". Where a revoke of a member could be
  decided now sits behind "If its key is lost" rather than under every new member. (#2939)
- Connect a device is the one place to connect a phone, a browser or a computer. A phone or browser gets an invite as a
  QR code and a link that opens in any browser, and waits for your approval; a computer runs one command that joins
  without asking, or takes an invite it already has. It replaces Add machine and Add a browser or phone. (#2939)
- Asking for a phone's invite and then a computer's command in the same sheet no longer fails with "document is at
  version 2, not 1": the request is written again on a fresh read. (#2939)
- A host whose `mesh.json` cannot be read now starts anyway, instead of not starting at all. It admits no member from that file and never writes over it. `mesh status` and the MCP mesh status say "mesh state unreadable: <file> (<why>); fix or remove it", and a mesh offer or join is refused with that reason before anything is dialed. Once the file is repaired (or removed), the running host picks it up without a restart. (#2951)
- A machine added to one mesh member over ssh or a `--via` command (an InstaBox box, say) is now listed on every
  machine member, under the same name and marked temporary as it is there, and goes away everywhere when it is removed.
  The others reach it through the member it was added to, which runs its own ssh or via command, so no key, target or
  command leaves that member. A member that leaves the mesh takes its machines with it; one that stays unreachable for
  five minutes does too. (#2997)
- Connect a device has an AI agent tab: OmO first, with a prompt that sets OmO up; then one prompt to paste into any
  agent that can run a command, and the config for Claude Code, Codex, Cursor or any other agent by hand. (#2939)
- The first connection of an AI agent now waits for your approval: the agent shows a code, and the approval card on any
  of your devices shows the same code and what approving gives. A denial or the invite running out leaves nothing
  paired, and `doriface-host connect` says so and exits with an error. It waits as long as the invite lives, and a
  computer in no mesh shows the request too, on the card and in Settings > Machines. (#2939)

### Phone

- The Type field no longer draws a thin unlabeled bar down its right edge: the idle pill fits its one line exactly,
  where it used to be 2 px too short for it and so drew a scroll strip inside itself. (#2670)
- Pinching a terminal with two fingers now changes its text size (8 to 24 pt) instead of zooming the page. The size is kept on this device, a two-finger double tap puts it back, and the columns change once, when the fingers lift. (#2796)
- A phone that only watches a terminal no longer resizes it for the computer you type on; it takes the size once you start typing on it. (#2796)
- Screens slide in from the edge and slide back out on Back; sheets, presses, the answer card and colour changes follow the redesign's timings. On a desktop, splits and pane moves change at once, as in herdr-app. (#2796)
- In the iOS home-screen app and Safari the keys bar stays on the soft keyboard when the page scrolls after the
  keyboard came up; the empty band over the keyboard still showed some of the time. (#2847)
- The input card is drawn as in the Herdr app: the field across the full width, and under it the mic and then Enter. While the card is open the mic is there rather than in the header. One tap on Type in a field now raises the keyboard, and Enter with nothing written presses Return. (#2851)
- A reconnect no longer shows a "Reconnected" toast; the terminal is already back and redrawn. (#2853)
- The arrow pad is Doriterm's own 3x3 again (Delete, Up, Clear; Left, Enter, Right; Down) inside the bubble over the arrow key, instead of the inverted T. (#2852)
- Coming back to the app after its connection dropped in the background picks the session up within about a second and a half instead of holding your typing for 10 seconds first, and time spent in another app no longer counts against carrying the session on, so it is not given up the moment you return. (#2853)
- A network blip that recovers within a second shows nothing, and "Offline" waits that second too. On a phone terminal, "Reconnecting" is said in the header's line under the title, so the terminal keeps its rows while it reconnects. (#2853)
- In the iPhone home-screen app the top blur stays off the headers on every screen, also after pulling the page down
  and with the keyboard up: each screen's header is itself the edge iOS colours the status bar from, and the page no
  longer stretches past its top. (#2867)
- In the iPhone home-screen app the system no longer blurs the top of the screen over the headers: an agent's title
  and its status in the terminal's header read sharp, and the status bar takes the header's colour. (#2867)
- A line of only spaces sent from the input card now reaches the program as written (a pager pages on a space, a
  prompt can read it), instead of being sent as a bare Return. An empty card still presses Return alone. (#2869)
- Send in the input card ends the line once: line breaks left at the end of the field are no longer sent as extra
  Returns that could answer the next prompt. (#2876)
- A tap on an empty cell or the padding of the arrow pad's bubble no longer puts the soft keyboard down. (#2876)
- Settings slides in from the right like any other screen and slides off when you leave it; Back's sliding screen no longer flashes before it slides. (#2875)
- The keys panel and the input card rise and fall with the keyboard instead of jumping. (#2539)
- With Reduce Motion on, these movements become fades or happen at once. (#2875)
- A phone terminal shows more of its output: its bottom is the keys row alone, as in the Herdr app, so 390x844 shows
  about four more rows and a phone on its side 15 rows instead of 11. The tab's place (`n/m`) and the switch to other
  tabs moved to a chip in the header, and Read-only to the header's "..." sheet. (#2884)
- An app added to the iPhone Home Screen asks iOS to keep its storage at every launch, Settings > This device says whether
  the browser keeps it, and the Join screen explains that iOS may have cleared the app's data when it asks to pair again. (#2897)
- In an app added to the iPhone or iPad Home Screen, an invite refused as already used now says that tapping it opened it in Safari,
  and to ask for a new code and type it into the app. (#2899)
- Settings > This device can show the top-edge readout, so an app added to the iPhone Home Screen (which has no address bar)
  can show what iOS finds at the top of the screen when the header looks blurred. (#2900)
- A phone terminal keeps every row through a reconnect. Offline, why the machine can't be reached (with Try again) and the note that output may be missing are now said in the header's second line, where Reconnecting already was; tap the line for the whole explanation. (#2904)
- A connection that comes back within a second shows nothing: the app tries again at 250, 500 and 1000 ms and says a lost connection only once it has lasted a second and a half. (#2904)
- After an outage of a few seconds, the app finds the connection within 3 seconds of its return, so "Can't connect" no longer stays up for several seconds after the network is back. (#2928)

### Settings

- Voice input can use Soniox. Its API key is kept in the mesh vault: encrypted on the device that saves it, copied
  between your machines only as ciphertext, and opened on each of your devices with a key held by the OS (Keychain,
  DPAPI) or a browser key that cannot be read out. The key is never shown again, and removing a device moves the vault
  to a new key and asks you to replace the Soniox key. (#2793)
- Every Settings section now uses one type scale, one row height and one spacing scale. The title matches the section
  titles, rows line up the same way in every section, and buttons in rows and toolbars are all the same height. (#2878)
- Settings is laid out like the Herdr apps. On a phone it opens on a list of sections under short captions (Connection,
  Look, Input, More), each a row with a coloured icon that opens the section's page, with Done at the top and one
  search row under the title. On a tablet or a computer the same groups label the side navigation. Rows sit on rounded
  cards on touch screens and stay flat with a mouse, every row has one height, and a value at the end of a row is the
  size of its title. (#2914)

### Connection and offline wording

- A machine now keeps a dropped session for 10 minutes instead of 2 for the device to come back to, so a phone that spent a few minutes in another app carries its terminals on where they were instead of redrawing them with "Some output may be missing". A machine keeps at most 16 such sessions at once, each holding its terminal process (about 6-8 MB) until it ends, and ends the one that has waited longest first. Under a plan's session limit, a device that opens a new session replaces the one it left waiting instead of being refused. This takes the host from this release; the app needs no update for it. (#2853)

### Host install

- Installing herdr-core (from the app or `doriface-host --install-hc`) now takes it only from Doriterm's mirror of the releases Doriterm signed, and checks that signature against the keys built into this version before downloading anything. A tampered download, one signed by anyone else, or an older version than the one installed is refused, and on a Mac herdr's own code signature is checked before the new binary first runs. (#2945)
- `doriface-host --local-only` runs a host with no relay at all: only this computer reaches it, and pairing a device or joining a mesh is refused with the reason instead of handing out a relay link. (#2945)
- The host keeps herdr-core current by itself: when it starts on an hc older than the version this release recommends (0.1.22) and hc is the user's own install, it runs `hc update` in the background. Terminals keep running through it, and the host checks that the new version reports and that every terminal is still there. Package-manager installs are left alone; set `DORIFACE_HC_AUTO_UPDATE=0` to turn it off. (#2812)

### Top bar

- The top bar has one order: the tabs with New tab right after the last one, then on the right a "N needs you" pill that opens the next agent waiting for you, the split buttons, and the mic and session menu, divided by hairlines. On a tablet the two split buttons are one Split pane menu. A strip with more tabs than fit fades at its hidden edge and offers All tabs. On a phone, the terminal header shows a compact count of other agents that need you so you can jump straight to them. (#2863)

### Agents

- The agent list is quieter: every section header starts on its rows' edge with its count after the title, a row shows one status glyph (product marks such as Claude, Gemini and omo stay; the generic agent mark goes), an age under a minute is not written, and the tree's guides are one continuous hairline. (#2864)
- MCP is off on a machine until you turn it on (`doriface-host mcp on`, or Settings > MCP clients), so pairing a phone no longer also lets an assistant drive that machine. A machine that already has paired devices keeps MCP on after the update, so assistants that are already connected keep working; a setting you wrote is never changed. (#2945)

## v0.1.25 - 2026-11-25

### Workspace

- omo agents now show omo's own cat mark instead of a placeholder, in the agents list, tabs and on the phone. (#2814)

### Phone

- In the iOS home-screen app the keys bar sits right on the soft keyboard again; it stood about a header's height
  above it, an empty band, when iOS scrolled the page to show the Type field. (#2820)
- A phone brought back to a terminal (from another app, or the phone unlocked) gives its program the phone's size
  again. After a desktop had used the same terminal, an agent's output was drawn for the desktop's width and its lines
  were copied once per redraw on the phone. (#2819)

### Connection and offline wording

- A pane's "Opening…" that appears after a second now stays at least half a second, even when the terminal attaches
  right after it appeared, so it never blinks over the terminal. (#2768, #2785)
- `doriface-host` (the host, `connect` and `connect --mcp`) reaches the relay through the proxy the environment names
  (`WSS_PROXY`, `HTTPS_PROXY` or `ALL_PROXY`, minus `NO_PROXY`), so a machine or sandbox that only lets traffic out through
  a proxy, such as a cloud agent's VM, no longer fails every dial with 1006. A proxy that re-signs TLS needs its CA in
  `NODE_EXTRA_CA_CERTS`. (#2735)

### Phone, iPad and foldables

- A split tab on a phone opens both of its terminals at once, stacked when the phone is upright and side by side when
  it is on its side. One tap moves the focus, and the keys bar, dictation and keyboard go with it; a handle sets how
  much each half gets, and each half's expand button fills the screen with it until Back. (#2790)
- An iPad in portrait, an iPad window at half width and an open foldable (Galaxy Z Fold, iPhone Duo) get the tablet
  layout: the sidebar is a rail whose expand opens a drawer over the terminals, and a side-by-side split stacks top to
  bottom. A phone turned on its side keeps the phone layout. Folding or unfolding keeps the terminal you had open.
  (#2790)
- On a dual-screen device a two-pane split puts one pane on each screen, its line on the hinge. (#2790)

## v0.1.24 - 2026-11-24

### Workspace

- An agent started from the tab strip's + menu (such as omo) opens as a tab of the selected space, instead of in a new
  space when it takes a few seconds to get ready. (#2748)
- The Agents list keeps an agent's helpers with it: a terminal another agent started is listed right under that agent,
  and the agent is placed by the most urgent of itself and its helpers, so a helper that needs you brings its agent to
  Needs you. A helper that finished does not move a working agent out of Working. (#2752)
- The Agents list draws helpers as an indented tree with a fold control that shows the hidden count and whether any
  helper needs you, on desktop and phone. (#2755)
- Agent rows and tabs show a single-colour mark for what they run: the agent's own for Claude, Cursor, Copilot, Gemini,
  OpenCode, Kimi and Qwen, a distinct glyph for Codex, Grok, Amp, Antigravity, omo, omp and Droid, and the generic
  agent, shell and program glyphs for everything else. The agent is read from its own report, else from the program it
  runs. (#2757)

### Keys

- Next agent and Previous agent step through the agents in the order the Agents list draws them, so a helper comes
  right after the agent that started it and the keys follow the filter and the folds on screen. (#2756)

### Phone

- In the phone's text field, Enter now starts a new line, on the phone's keyboard and a hardware keyboard alike, and
  only the Send button sends. A message can be written over several lines before it goes. (#2766, #2767)
- The terminal's keys on a phone now sit in two pills in one row, as in the Herdr app: the keys on the left in pages you
  swipe through, with a dot per page, and Return, the keyboard toggle and the text field's toggle on the right. The text
  field moved into its own card above the row, which opens and closes with its toggle; Enter there still starts a new
  line and only Send sends. The arrow keys open as a small inverted-T bubble over their key. (#2778)

### Connection and offline wording

- Loading and reconnecting messages no longer flash for short waits. "Connecting to your host", "Loading the
  workspace…", "Loading agents…", "Reconnecting…" in the status bar, the phone's line and a pane's header show only
  once a wait has taken a second, and then stay at least half a second, so a quick reload or a quick return to the
  app shows nothing, and none blinks. Being offline is still said at once. (#2768, #2769)

### MCP clients

- MCP is on by default: a paired device can open an MCP session on a host that never set the switch, new installs
  and existing hosts alike. `doriface-host mcp off` still turns it off, and that setting survives updates; an unpaired
  or revoked device is still refused. (#2735)
- An MCP client can follow terminals as they change: terminals are MCP resources it can read and subscribe to
  (`subscriptions/listen`), and the MCP Events extension delivers `terminal.changed` with what changed
  (`events/stream`). Each subscription ends when it is cancelled or the session closes. (#2735)

### Pairing and adding machines

- Add a machine and Pair a host are one flow. The same place shows the line to run on the other machine and takes an
  invite from another machine: a link, its code, or the whole install line as it was pasted. (#2795, #2803)
- This app's own install line pasted back into its invite field is refused with a note to run it on the other machine,
  and the invite still works there. Before, it read as a different kind of invite, the host refused it, and every retry
  said it was used already. (#2795, #2803)

## v0.1.23 - 2026-11-24

v0.1.22 was prepared but never published; everything listed under v0.1.22 below ships in this release.

### Terminal

- An agent's approval card now waits for 7 sequential replies instead of 10 to confirm a typed answer, and 5 instead
  of 7 to confirm a row choice. (#2723)

### Workspace

- The first terminal tab no longer flashes when its layout finishes saving. (#2713)
- A terminal on another machine that is reopened with Try again stays the selected tab once its machine saves it, instead
  of the selection jumping to the first tab. (#2717)
- New tab and the first-run guide's Start a terminal no longer go disabled, or do nothing when pressed, while a newly
  connected host's first terminal is being saved into its layout. (#2722)

### Machine mesh

- The Add a machine dialog stays open and reports success when the browser joins the mesh. (#2714)

### Connection and offline wording

- Every session goes through the relay, in the desktop app too: the desktop app no longer dials a direct address an
  older build saved (or one edited into its settings by hand), its push stream goes through the relay as well, and
  nothing in Settings, the status bar or the settings search names or offers a direct address. A saved address stays
  in the settings file, unused. (#2070)
- A paired phone or browser now asks the browser to keep its storage, so iOS no longer clears a Home Screen app's
  device key and hosts and sends it back to the first-run screen. It asks each time the app connects until the
  browser keeps it; before, only a browser that joined a mesh asked, and a device paired with a code never did. An
  installed app on its first run also says that, if it was paired before, the phone cleared its data. (#2759, #2762)

### MCP clients

- Run `doriface-host mcp on` to accept MCP sessions from paired devices (off by default); `mcp status` lists who is
  connected. (#2736)
- `doriface-host connect --mcp <hostId>` speaks MCP to a paired machine over stdin and stdout, so an outside assistant
  reaches it with one line of MCP config. (#2735)
- An MCP client is shown two tools by default, `doriterm_tools` to find a tool and `doriterm_call` to call it, so the
  whole catalog no longer sits in an assistant's context. `doriface-host connect --mcp --tools all` shows every tool
  and `--tools terminal,file` adds those groups. (#2735)
- An MCP client can do what a paired phone does with the mesh: read its members, devices and waiting joins, open an
  invite, approve or deny a join with its six digits, rename or revoke a member, unpair a device, and leave. A revoke
  or a leave answers a preview first and is written only when called again with `yes`. (#2735)
- Settings > This device has an MCP group on the computer that runs the host: the switch, the connected clients with
  Disconnect, and Connect an MCP client, which pairs the assistant's computer and gives the config to paste. (#2735)
- The app that runs the host can read and set this computer's MCP switch and see the connected clients
  (`/v1/mcp` on the loopback gateway), which is what Settings > MCP clients uses. (#2735)
- A paired device that speaks MCP can use herdr-core's commands on that machine as tools, except stopping or restarting the core and removing a machine. (#2735)

## v0.1.22 - 2026-11-19

### Workspace

- A space whose shell starts in the root or a system directory, such as `C:\Windows\System32` on Windows, is named
  after that shell ("PowerShell", "Command Prompt", "Bash") instead of the path, in the sidebar, the status bar, the
  phone's Spaces list and notifications. (#2660)
- Double-clicking an agent in the sidebar's Agents list renames it, as a double-click already renames a space. (#2662)

### Joining a mesh

- Paste invite works in the desktop app: the app reads the clipboard itself when you click it and takes only a
  Doriterm invite link from it. When the clipboard cannot be read, or holds something else, the message says to paste
  into the field instead of showing a browser error. (#2656)

### Phone

- Each space in the Spaces list has its own "..." to rename or close the space without opening it first. (#2662)

### Settings

- Machines shows each machine's agent skill (installed, outdated, not installed, or not managed by Doriterm), with
  Install and Update buttons that ask that machine's host to do it. (#2655)

### Host install

- `doriface-host skill install`, `skill status [--json]` and `skill uninstall` put the Doriterm agent skill this host
  carries into `~/.agents/skills` and `~/.claude/skills`, and never touch a `doriterm` skill the host did not write.
  The installer installs it with the host, and a host that updated itself updates the copies an older host wrote. (#2655)

### Documentation

- A `doriterm` skill for coding agents in `skills/doriterm`: running and steering agents and long commands with
  `hc` here and on other machines, the host's relay, mesh and pairing commands, and OmO as the agent to run. (#2654)

## v0.1.21 - 2026-11-19

### Terminal

- A focused terminal sitting idle no longer keeps the app redrawing 60 times a second for its blinking cursor: the
  cursor blinks by switching twice a second, and it stops blinking while the window is hidden. (#2607)
- Typing Korean on a Mac no longer drops the syllable before the next one: a syllable the input method commits while
  the next one is already composing reaches the program. (#2640)

### Terminal workspace

- A program starting, ending or renaming its window in one terminal now redraws only the places that show that terminal,
  not the whole window, so busy terminals use far less CPU. (#2620)
- The spinner beside a working agent no longer keeps the app busy on a Retina display: it turns as smoothly as before
  while the app does no work for it, where each working agent used to cost a few percent of a processor core. (#2643)
- Output in a terminal now redraws only its scrollbar and jump-to-bottom button instead of the whole terminal view, so a
  busy terminal does a little less work for every write. (#2649)

## v0.1.20 - 2026-11-15

### Terminal

- "Reconnecting to <machine>. Your typing will be sent." shows in the status bar, or on a phone in the line under the
  header, instead of over the terminal's top row. In a split, each pane's header says when its own machine reconnects.
  (#2505)
- When the connection to your host stays down past a few seconds, the status bar (or, on a phone, a line under the
  header) says why in plain words, with Try again beside it, while your terminals stay on screen. The same shows after
  a few seconds when the machine of the terminal in view drops, while it keeps reconnecting. (#2505)
- While the terminal in view is on a machine that is offline, the status bar says that machine is offline instead of
  Connected. (#2505)
- On a Mac, Ctrl+C (and Ctrl+Shift+C) reaches the program and stops it even while text is selected in the terminal;
  Cmd+C copies, as in every macOS terminal. (#2626)

### Workspace

- An agent another agent started (an `hc run` from inside a terminal, often on another machine) now gets its own tab
  in its labelled space a few seconds after it starts, without a click, like every other row of the Agents list. (#2624)
- The tabs always follow the terminals herdr-core has, as Herdr's own app does: a tab whose program exited or was
  killed, or whose terminal was removed (`hc rm`), now goes by itself even while it is on screen, instead of staying
  behind saying the session ended. A program that ended any other way still shows that it ended. (#2628)
- A tab the host refused to save for a new terminal is tried again after a short wait, instead of only after a
  reconnect. (#2628)

### Machine mesh

- When the machine you are looking at drops, even for a moment, the view stays on it and says it is reconnecting
  instead of moving you to another machine. (#2505)
- A machine that is only reconnecting no longer shows a warning with Try again under its name; the header reads
  reconnecting, and the warning with why and Try again appears once it has been offline past the reconnect grace. (#2505)
- A machine whose relay connection drops for a second now always gets its 2 s and 5 s retries before it is called
  offline, also when the relay had rate limited this host just before or two dials were refused at once; a machine that
  refuses this host as removed is no longer retried within those seconds. (#2517)
- A removed machine that refuses this host's handshake gets its owed revoke at the host's next try after it takes the
  host again, within 6 hours, not as soon as it comes back as v0.1.19's notes said. (#2517)
- While New tab is offered disabled (the tab in view is on a machine that cannot take it), its key does nothing either,
  instead of trying and then reporting that it could not open a new tab.
- A machine past its reconnect grace now reads offline in Close, Rename and New tab reasons, matching its sidebar and pane notice. Reconnecting is reserved for the grace shown in its row. (#2590)
- Layout reasons name the machine and use its row's state for offline, needs login and connecting. A connected machine still waiting for its document keeps layout restoration pending until that document answers. The pane, notice and Settings titles follow the same words: "<name> is connecting" (was "Connecting to <name>") and "<name> needs login" (was "<name> needs a login"). (#2595)
- On a phone, once a dropped machine's reason shows, it takes the reconnect line's place instead of stacking under it,
  so the terminal keeps its rows with the keyboard up. (#2601)

### Settings

- On a phone, a settings row with nothing to do, such as this machine in Settings, Machines, no longer leaves an empty
  line under its text. (#2520)

### Terminal workspace

- A session menu that finishes closing no longer pulls the keyboard back from another menu you opened in the meantime.
  (#2547)

## v0.1.19 - 2026-11-14

### Terminal

- Powerline separators are drawn by a bundled face, so a prompt that uses one no longer fetches the 1.2 MB icon font, and no device shows a tofu box for it. (#1605)
- A single Korean letter an input method inserts as plain text, with no composition and no Korean key, reaches the program at once instead of waiting for the next key. Safari on a Mac still keeps the first letter of a syllable it is building. (#1244)
- A Korean key whose release is lost when the terminal loses focus no longer holds the next syllable an input method commits. (#1246)
- The composing box spans one cell for a symbol the grid draws in one cell, such as a text-style emoji, and two for an emoji drawn as a picture. (#1285)
- Find in a terminal follows the text when the window is resized or when text arrives after an image: its marks and its
  count no longer point at where the text was before. (#1720)
- A phone turned to landscape and back no longer scrolls the terminal's history past the bottom of the view: the
  transcript's end is shown at once. (#1926)
- A connection that drops and comes back no longer replays the terminal: the session carries on over the new socket (transport contract v1.11, session resume), so the screen, the scrollback and the reader's place stay exactly as they were, and only what the host printed meanwhile arrives. A reconnect that cannot carry the session on (the host no longer holds it, or a minute has passed) opens a new one as before and says so once. While it is being carried on, Settings says the host is reconnecting rather than connected, and why once a dial has failed (a host that stopped reads as not connected right now). (#1995)
- Reconnecting no longer plays the terminal's history back from 2,000 lines up: the screen is redrawn and the history
  the view already holds stays, so a slow link no longer scrolls through all of it (#1997).
- Known gap: output that scrolled off the screen while the connection was down is not added to the scrollback, and
  nothing marks where it is missing; the screen itself is current. Bringing it back needs a resume point in the core's
  attach (#2033).
- On a phone or tablet, a ctrl-click on Show keyboard (macOS or iPadOS with a trackpad) opens a context menu and never
  clicks, so it now gives the terminal's field back instead of leaving it waiting for the next click anywhere. (#2097)
- A character you type stays drawn while a program closes one held screen update and opens the next in the same
  write, instead of blinking out a second after the first one opened. (#2110)
- On a phone, a second finger's long-press elsewhere during a Show keyboard tap no longer ends that tap's press early.
  (#2149)
- A terminal you just opened shows its first prompt as soon as it arrives, instead of after a short wait meant for
  terminals with history to draw. Over the relay that wait was half a second or more. A terminal opened from the list
  still lands whole, without walking its history past you. (#1928)
- Reconnecting over a slow link on a busy device no longer lets the screen climb partway through the replay: the wait
  for the next part of the replay now counts from when the device has taken in the last part, not from when it arrived
  (#2011).
- After a reconnect, the status bar (on a phone, the line under the terminal's header) says that output from while the
  connection was down may be missing from the terminal's history, until you dismiss it: Doriterm cannot yet fetch what
  scrolled off the screen meanwhile. (#2253)
- In the desktop app, typing on its own computer's terminals is predicted by the same rule as everywhere else: drawn
  ahead only while the echo is measured slow, so a stalled local host no longer leaves keys undrawn for a moment.
- The note that output from while disconnected may be missing now belongs to the terminal that lost it: it shows for
  that terminal only, and no longer under a phone's list or space header. On a phone it takes the place of
  "Reconnecting…" without the terminal resizing again. (#2279)
- Opening a terminal with a long history over a slow link on a slow device draws it once, whole, instead of drawing part of it and then climbing to the end. (#2271)
- On a desktop the note that output may be missing now shows only once the connection is back, not beside "Reconnecting…", and a terminal that ends or is closed takes its note with it. (#2301)
- On a slow device, an agent that redraws its whole transcript after a resize (pi-tui, Claude Code) is drawn once, at the end, instead of climbing toward it over several seconds. (#2040)
- Over a slow link, a full-screen redraw is no longer drawn half-finished between two of its parts: the terminal waits for the next part as long as the connection's round trip needs. (#2306)
- A Korean letter typed on its own reaches the program even when a modifier key is pressed right after it, instead of waiting for the next key. (#1913)
- A letter followed by a variation selector composes in the one cell it is drawn in, not two. (#1913)
- A phone turned to landscape and back before the landscape view had opened the terminal shows its whole screen again,
  instead of the landscape view's rows with blank rows below them. (#2475)
- With herdr-core 0.1.21 or newer, a reconnect while a full-screen program (vim, less, htop) runs no longer leaves the
  lines above the program's command twice in the history once the program exits. (#2516)

### Workspace

- In the command palette, picking a state with the mouse or a tap hands typing back to the search field; a state
  picked from the keyboard keeps focus on the row. (#1479)
- The palette's line under the results keeps the end of a long directory in view and clips its start, so on a phone
  the deepest folder still shows. (#1475)
- A closed session whose cleanup fails after the program was ended keeps its pane closed, even before the list hears the
  end, instead of dropping it a second time with a second notice. (#1773)
- A space opened on another device, and a machine added to the core, show up on every device as they happen, with
  nothing to click: one feed per core carries hc's document and `missed` signals to one shared roster, every surface
  reads from it, and a dropped connection or a gap in the feed reads the machines and every layout document again
  instead of waiting for the next click or the next timer. (#1876)
- An explanation in an empty or ended screen, such as the one for a session that ended while the page wasn't showing it,
  now has room for its full 65-75 character line on a computer. (#1964)
- With many terminals open, the app no longer keeps the computer busy while it sits idle: a terminal's title or
  status changing (an agent's spinner) now redraws that terminal's own pane, sidebar row and tab, instead of every
  pane, row and tab in the window. Before, a window with a few hundred terminals could hold one to two CPU cores busy
  after a long day. (#2086)
- In the sidebar a machine's number is the sum of the numbers on the spaces under it: both count tabs. The machine's
  number used to count live terminals, so sub-agents, terminals in no tab and each pane of a split tab made it differ
  from its spaces, and an offline machine read 0 above spaces that still showed tabs. (#2129)
- A terminal started outside the app (by `hc run`, an agent or another client) gets its tab a few seconds after it
  starts, on every open device, and no longer waits for a reload. So a space's tab count rises when a terminal starts.
  (#2130)
- A tab that is not in view closes once its terminal has exited or was killed, also when it was never opened since the
  page loaded, so the tab and its space's count no longer stay behind. The tab in view still says "This session ended".
  (#2130)
- A session whose End failed comes back as a tab within a few seconds instead of at the next load, and a tab closed on
  purpose does not come back while its program is still ending. (#2130)
- A terminal opened before its added machine had shown up in the machine list stays the tab in view when that machine
  is listed at the same moment its layout saves the terminal's tab. Before, the workspace could jump to another tab.
  (#2107)
- A tab you are looking at that says "This session ended" no longer disappears without a word when another device, where
  that tab is out of view, closes it: a short notice says another device closed it once its program had finished. (#2199)
- A split whose new terminal another device had already given its own tab now takes you to that tab, instead of leaving
  you on a pane that never appeared; and a terminal a tab already shows is never written into the layout a second time.
  (#2199)
- When another device removes a session's pane after its program finished, the notice now says it removed the pane,
  which also holds for a split tab, and the notice shows only for that: a pane that went with its machine or its
  layout document is not blamed on another device. (#2247)
- A new tab opened while the tab it was kept beside was saved elsewhere now goes right after that tab, in its space,
  instead of into a new space of its own. (#2247)
- When a session ends while you are being asked whether to end it, the notice that it ended now keeps the keyboard; it sometimes lost it to the New tab button behind it. (#2362)
- An agent opened from the Agents list or by the next-agent keys before it has a tab opens in the space its labels
  name, the one it would be adopted into, instead of the space in view, and a terminal labelled with herdr-app's
  `herdr.space` goes to that space. (#2468)
- A machine you added can be removed from the app: Remove… sits beside Try again on its offline notice and on its row in
  Settings, Machines, and Remove <machine>… is in its header's menu. One question confirms it, and the machine leaves
  every list on every device; anything running there keeps running. A mesh member keeps its copy-the-revoke-command
  instead. (#2503)

### Keys

- At the edge of a split, a pane-move or pane-swap key with no pane that way now reaches the program after the pane's
  nudge, as it already did in a lone pane; a Cmd chord, which a program never receives, stays taken so the browser's own
  shortcut does not act. (#1172)
- The notice that a session already ended takes the keyboard as soon as it appears, like every other dialog. Before, on a busy
  machine, an Escape pressed right away could reach the terminal behind it. (#2076)
- A notice with a single button that cannot be pressed now takes the keyboard itself, so keys never go to the screen behind it.
  (#2102)
- Choosing "Swap pane" from the command palette at the edge of a split closes the palette again, as it did before #1600.
  (#2119, #1850)

### Machine mesh

- Add a machine reports a completed join even when a busy host replaces its document events with a fresh snapshot. (#1955)
- An added machine whose herdr-core is too old for Doriterm now says so in Settings > Machines and under the machine in
  the sidebar, with the same "Run hc update on that computer" the connected host shows, instead of failing at the first
  call on its terminals. (#2285)
- Add a machine says the machine joined even when the connection dropped or its event feed ended while the join went through, instead of waiting until it gives up. (#2313)
- A session you ended while the page was closing is still finished the next time you open Doriterm, whether you reach
  its machine directly or through another machine in the mesh. Before, an End asked one way was only finished when the
  machine was reached the same way again. (#2288)
- `doriface-host mesh status` answers on macOS again. A reply larger than the control socket could take at once (about
  8 KB on macOS, so any mesh with a few members) was cut short, and the command waited for it until killed, printing
  nothing. The host now sends the whole reply before closing the connection.
- A machine whose relay connection drops for a second is no longer treated as offline for half a minute by the other
  machines: they try it again after 2 and 5 seconds, and call it offline only if it still does not answer. (#2452)
- A machine you remove from the mesh leaves Settings > Machines at once, on every device. Before, it stayed listed under
  Revoked; now one quiet line says how many machines were removed. (#2453)
- A host that owes a removed machine its revoke no longer dials that machine every 5 minutes, logging each try, when
  the machine answers but refuses the handshake. It now waits an hour, doubling up to 6 hours, logs it once, and
  delivers the revoke as soon as the machine comes back. (#2454)
- An action a machine cannot take while it is offline is now offered disabled instead of offered and then refused: a
  space on that machine shows Close space and Rename space disabled in its menu, and a Close question already open waits
  with its reason instead of offering Close again; New tab is disabled while the tab in view is on that machine, and a
  phone's space screen offers its New tab disabled with the reason while its machine is offline. They
  come back by themselves when the machine reconnects. A short drop still reads as reconnecting and keeps them. (#2466)
- A Rename question for a tab or a space whose machine cannot take the new name now keeps Rename disabled and says why,
  and that Rename comes back by itself, in one neutral line, instead of showing an error before anything was tried.
  (#2466)

### Joining a mesh

- Declining or expiring a first mesh join leaves the host ready for another invite, without creating an empty mesh. Pending comparisons remain visible until the decision is made. (#1635)
- `mesh join --from-file` joins with the file's first non-blank line, so a link file with blank lines before the link
  or anything after it still works. (#1726)
- A typed mesh invite code that was used, expired or replaced now says the host refused the invite and to run
  `doriface-host mesh pair` again, instead of opening the device pairing's fingerprint step. A code from
  `doriface-host pair` still pairs the browser as a device. (#1733)
- A machine with an open mesh invite of its own can now join another mesh: `mesh join` withdraws that invite (its
  pending joins expire and its code stops working) instead of refusing with "a host cannot be invited and inviting at
  once". A device pairing invite stays open.
- `mesh join` now says when it withdrew this machine's own open mesh invite to join, and a join that fails after that
  says the invite is gone and to run `mesh pair` to open a new one. Before, only the host log said so.
- While a machine's first mesh join is still waiting for approval, `mesh rename`, `mesh leave` and `mesh revoke` now say
  that the mesh is founded once the join is admitted, instead of "this host is in no mesh".

### Phone

- The phone's lists now have a bottom tab bar: Agents, with how many agents need you, Spaces and Settings. Spaces is
  its own screen, the spaces under their machines, and a space opened from it goes back to it. The Agents list no longer
  ends with the spaces, and its status line at the bottom is gone (a connection problem still shows under the header);
  the Spaces screen keeps the status line, with this machine and its connection.
- The switch sheet (the tab bar's middle) now opens on the session's own space, with Needs you and All spaces one tap
  away and New tab in that space at its foot. Back closes the sheet and leaves the session as it was.
- Opening the app from the home screen picks up where you were: the list, the space or the session you had open. A link
  or a tapped notification still opens what it names.
- A space's Rename and Close are in the "..." at the top of its own screen. On a phone the spaces list no longer has a
  menu per row, so spaces are reordered there by dragging.
- Closing the tab you are looking at from the Spaces sheet moves you to the tab that takes its place, or back to the
  list when it was the space's last. (#1638)
- After a reload, Back from a session no longer leaves a second copy of the list under it, so Back from the list
  leaves the app the first time. (#1648)
- After a reload on the Spaces list, the Agents tab goes back down to the agents again instead of stacking a second
  Agents list over them, so one Back leaves the list.
- A space's screen that comes back because the session open over it went away no longer slides in, and its Back
  returns to the list without leaving the space behind for the system Back to reopen. (#1732)
- New tab in a space with no tabs puts the tab in that space, not in the space selected before. (#1732)
- A session opened by link before its space has loaded shows Back as the arrow alone until the space's name is known,
  instead of a placeholder word. (#1732)
- The Type field's focus ring is drawn inside the field, so it no longer eats into the gap before Send. (#1737)
- A press held in the terminal while typing no longer puts the keyboard down for good: as the press lifts, the
  keyboard comes back with the Type field and Send. Before, a press held past a frame left the keys bar closed until
  Show keyboard was pressed again. (#2092)
- A long-press selection drag over a row the program keeps redrawing (a prompt, a clock, a progress line) stays a
  selection drag: the browser no longer takes it as a scroll, and lifting the finger no longer also taps the terminal.
  (#2095)
- A space's count in a phone's Spaces list is the number of tabs the phone lists for it. (#2129)
- While a press is held in the terminal, another pointer lifting (a second finger, or a tap beside a held trackpad
  button) no longer ends that press early, so the keyboard comes back when the held press lifts. (#2134)
- A tap from another kind of pointer while a press is held in the terminal (a finger beside a held trackpad button) no
  longer takes that press over, so the keyboard still comes back when the held press lifts. (#2156)
- During a long-press selection drag, a second finger that lands and moves on its own no longer lets the browser take
  the gesture as a pinch and cancel the selection. (#2159)
- Picking a different session from Switch session no longer focuses the terminal you are leaving. That briefly raised the
  keyboard on a field about to go away. (#1985)
- Closing Switch session when no terminal can take the focus puts it back on the Switch session button instead of
  losing it. (#1986)
- A press held in the terminal whose lift the page never saw (the button let go over another app) no longer leaves the
  keyboard waiting for good: it ends once that pointer moves unpressed or the page loses the focus. (#2176)
- Closing Switch session no longer takes the focus away from a terminal that took it while the menu was closing. (#2174)
- A space's Close question on a phone counts what its space row counts: the tabs that show a running terminal and
  those terminals, so a row that reads 1 tab no longer asks to close 2.
- Back from a space the phone opened on (or reloaded on), shown again because its terminal went away, now leaves the
  space for the list for good: the system Back no longer brings the space back. (#2215)
- On the alternate screen (vim, herdr), lifting one finger after a pinch and dragging the other scrolls the program, as a
  one-finger swipe does, instead of panning or reloading the page. (#2216)
- The key row under the terminal is 4 px shorter when the tabs bar shows. With no tabs bar, the Jump to bottom button sits at the terminal's corner again instead of 4 rem higher. (#1555)
- Back from a space shown again because its terminal went away lands on the list itself, also after a reload on the space
  or on the terminal, and a quick double tap on it no longer steps back twice. (#2235)
- The keys look the same with the keyboard down as with it up: one panel, the Type field and Send above the keys, and
  the keyboard's own button at the end of the row. Putting the keyboard down only puts the keyboard down. (#2506)

### Web app

- A fresh install opens in the dark Night theme, and the installed app's splash screen and title bar are dark with it. (#1605)

### Desktop updates

- The desktop app takes its updates from get.doriterm.com again, now that it serves every release from Doriterm's own
  storage with a signed checksum list: Settings > This device > Update channel picks Stable or Beta, Check for Updates is
  in the app menu, and new releases reach installs in stages. (#2123)
- A computer that chose Beta in Doriterm 0.1.17 follows Beta again: the choice was kept while 0.1.18 updated from
  GitHub. Pick Stable under Update channel to leave it. (#2123)
- An update downloads only the parts of the app that changed, instead of the whole app every time. (#2238)
- When an update fails to download, Settings says so ("The update download failed: ...") instead of showing the bare error. (#2245)

### Settings

- The list of this app's own machine connections is named for screen readers, so it can be told apart from the
  Machines list under it. (#1170)
- Settings > Mesh's warning that the mesh status disagrees with this device follows a switch between relay and loopback
  mode, or another machine being shown, while the page is open. (#1132, #2196)
- In a window too short for the section list, Settings keeps its title row in place and scrolls only the sections, so the window can still be dragged by that row. (#1915)
- A device revoked from this computer's terminal (`doriface-host devices revoke`) is disconnected at once, including any
  session or notification stream it already had open, as a revoke from Settings > Connections already did.

### Notifications

- Settings > Notifications spins only the button whose work is still running, so Check again and Turn off no longer
  both show the spinner at once. (#1152)
- Send test passes while this host's core is muted if a machine the app hears from is not muted, and when it refuses, it
  names the connected host's core instead of "this machine". (#1120, #1121)
- On macOS, opening Settings > Notifications no longer makes the system ask whether to allow Doriterm's notifications:
  it asks when the first notification is shown. While that question is still unanswered, the section shows Turn on
  instead of Blocked by this computer. (#1958)
- When the push bridge's per-device rate limit itself fails, notices to phones are forwarded without the limit instead
  of all being refused; only pushes over the limit are turned away. (#2112)
- Send test now spins while it waits, and when it refuses because notifications are off, it says only machines running a terminal right now were counted. (#1893)

### Connection and offline wording

- An added machine reached over the mesh that cannot connect now says why, in the same words as one reached with
  doriface-host connect: not running there, not answering in time, too many attempts, or no longer in the mesh (which
  is no longer said to be retried). Before, most of these read as "isn't answering".
- Keys typed while a terminal's connection is down, or while it is still opening, now wait the way keys for a
  reconnecting machine already did: up to 10 seconds after the connection is known to be down and 4 KB. Beyond that
  they are dropped, and the terminal says they were not sent, instead of arriving minutes later. A paste larger than 4
  KB made while the terminal cannot take it is dropped at once with the same notice; paste it again once the terminal
  is back.
- Keys typed while a terminal or its machine is reconnecting now arrive in the order you typed them, Ctrl+C included.
  Before, a Ctrl+C typed to cancel a command went first, so the command still ran once the connection came back.
  The 10 seconds they wait now also covers a machine coming back while the terminal's own connection is still down,
  instead of starting again. (#2307)

### Host install

- Each release's SHA256SUMS.txt comes with SHA256SUMS.txt.sig, an Ed25519 signature by Doriterm's release key, and every
  release is copied to get.doriterm.com once it is published. (#1977)
- `curl -fsSL https://get.doriterm.com | sh` installs the host, downloading from get.doriterm.com and from GitHub
  Releases when that fails, and the downloaded binary checks the release's signed checksums before anything is installed. (#1979)
- A host installed this way updates itself: it checks the signed manifest for its channel five minutes after it starts
  and every six hours, and restarts into a new version; terminals keep running in herdr-core. `install.sh --channel beta`
  follows prereleases and `--no-auto-update` leaves updates to you; `doriface-host update` checks once. (#1979)
- Installing v0.1.18 or later with install.sh stops when the release's signature file is missing, instead of
  installing on the checksum alone. (#2291)
- On Linux, install.sh turns lingering on for your user, so the host starts at boot and keeps running after you log
  out, instead of only telling you the command. Where the system lets only an admin do that, it says so and names
  the one command to run. (#2311)

### Website

- Every download link, the README's table, the getting-started guide, the landing page's Download for desktop and the
  host's one-line install, now points at get.doriterm.com, and the landing page and README show the download count. (#1980)
- When every version a channel offered is withdrawn, get.doriterm.com's download links and installer answer "unavailable"
  instead of sending you to GitHub's latest release, which could be the withdrawn one. (#2213)

### Reliability

- The host's log says why the relay closed its uplink, beside the close code (`uplink closed (4408: idle)`), so a
  host that stopped answering for 90 seconds reads apart from a relay that ran too far ahead of it. (#2312)
- A host whose relay uplink had been up for 30 seconds or more redials within a quarter second when the uplink drops,
  instead of first waiting 250-500 ms, so the short drop the relay's platform causes now and then is shorter. The
  redial is spread over that quarter second so hosts dropped together do not all redial at once; a rate-limited close,
  or a redial that fails too, waits the usual backoff. The log says "reconnecting in 180 ms" for such a redial. (#2498)

### Corrections to earlier release notes

- The v0.1.17 notes credit #1937 with the keyboard button raising the soft keyboard in the tap itself; that button was
  already doing so. What #1937 changed: closing Switch session keeps the keyboard up, because the terminal takes the
  focus inside the closing tap, and a session picked from Switch session opens with the keyboard down. (#1937)

### Host

- A refused typed-code mesh join (a used, expired or replaced invite, closed with 4411) is logged on the host like any other handshake refusal, with its close code. (#2319)

### Terminal workspace

- A session menu that finishes closing after its question was cancelled leaves the keyboard in the terminal or control
  you focused meanwhile, so typing a command cannot reopen the menu or its Rename dialog. (#2521)

## v0.1.18 - 2026-11-11

Installs of v0.1.17 update to this release on their own: v0.1.17 looks for updates only at get.doriterm.com, which
now answers and passes on the GitHub release's update feed (#1975, #2109). From this release on, the desktop app takes
its updates from the GitHub release directly again (#2074).

### Terminal

- A tab in the background after a reload no longer opens its terminal until you show it, as a tab that reconnects
  already did, so it does not fetch a screen nobody is looking at. (#1721)
- While you type ahead of a slow echo, a typed space no longer drops out of the predicted text for a frame before its
  echo is drawn, so the predicted line and its underline stay unbroken. (#1970)
- On a phone, a swipe inside a full-screen program keeps scrolling that program to its end when the program redraws the
  spot under the finger mid-swipe. Before, the browser took the rest of the swipe as a page pan, and the program missed
  those scroll steps. (#2055)
- On a phone, Show keyboard no longer leaves the terminal's field waiting for a click that never comes: a right-click on
  the button (an iPad trackpad) starts no press, a second finger lifting during a tap no longer ends it early, and a
  terminal that closes mid-press stops listening for that press. (#2067)
- A character you type into a program that holds its screen update open (a synchronized update it never closes) no
  longer blinks out for one frame about a second later, just before the program's own output is drawn. (#2085)

### Workspace

- Closing a space whose layout the host refuses says so once, instead of once per pane in it.
- A closed tab whose session ended but whose cleanup then failed no longer comes back to drop its pane a second time,
  with a second refused-layout notice. (#1693)
- Spinners stay in step when reduced motion is switched on or off while they spin: the gentle pulse that replaces the
  turn starts on the same shared clock as every other spinner. (#1836)
- A terminal opened while an added machine's layout was still loading stays the tab in view when that machine is
  renamed at the same moment its layout saves the terminal's tab. Before, the workspace could jump to another
  machine's space and leave the renamed terminal hidden. (#1775)

### Keys

- Alt+arrows reach the program on Windows and Linux again: they are the keys an agent reads for its answers and a shell for its word moves, so agent navigation moved to Ctrl+Shift+] and Ctrl+Shift+[. (#1898)
- A dialog takes the keyboard as soon as it opens. On a busy machine, Escape pressed right after Keyboard shortcuts
  appeared from the command palette could reach the terminal behind it and leave the dialog open. (#2046)

### Machine mesh

- When the host closes a session with 4401 ("not authorized"), its log now says which check closed it and why, as one
  line `close code=4401 source=...`, so a peer's "closed by host" can be traced to the revocation, refusal or gate
  that sent it. (#1703)

### Desktop updates

- The desktop app takes its updates from the GitHub release again, as it did before v0.1.17, rather than from
  get.doriterm.com. (#2074)
- The Update channel row in Settings > This device, its Check now button and the Check for Updates menu item that
  v0.1.17 added are removed for now, and installs on the Beta channel return to stable releases. (#2074)
- Doriterm 0.1.17, which looks for updates only at get.doriterm.com, can update itself to the next release once that
  host answers, without a manual download: until a release is copied there, the host passes on GitHub's own update
  feed. (#2109)

### Host install

- `doriface-host --help` no longer offers "reach this host only directly" as a way to run the host: the direct
  path is off (#2070), so `--no-relay` and `--lan-listen` are labelled as the test knobs they are. Both keep
  working exactly as before. (#2075)

### Website

- get.doriterm.com serves each release from Doriterm's own storage: a stable link per platform such as
  get.doriterm.com/dl/mac-arm64.dmg, the update feeds the desktop app and the host read, and a public download count at
  get.doriterm.com/stats/downloads, with GitHub Releases behind every file until a release is copied there. (#1975)

### Documentation

- The transport contract, the architecture notes and the README say that the direct path is off by decision and
  that every session goes through the relay, instead of describing it as a path no client happened to dial. (#2075)

## v0.1.17 - 2026-11-11

Highlights: tabs can be pinned, and a tab's menu closes the tabs to its right or every other tab, with pins and order
synced to every device (#1621). The space shortcuts work from inside a terminal, as in herdr-app: Ctrl+1-9 on a Mac,
Alt+1-9 on Windows and Linux (#1934, #1938). On a phone, the keyboard button and Show keyboard raise the keyboard on
iOS every time, a Korean syllable still being typed is no longer dropped, a space after a Korean syllable stays, and a
swipe inside a full-screen program scrolls the program rather than the page (#1937, #1940, #1690, #1508, #1998). After
a reconnect the first keystroke is no longer doubled and the screen no longer climbs partway through the replay (#1936,
#1947). The desktop app gains an Update channel setting and takes its updates from get.doriterm.com (#1978); that feed
is not served yet, so this build's Check now reports a failed check until it is, while installs of v0.1.16 and earlier
still update from the GitHub release.

### Terminal

- Selecting earlier output keeps it in view even when the program requests focus reports. (#1568)
- On an iPhone or iPad, a space typed right after a Korean syllable reaches the keyboard as typed, so the next syllable
  starts fresh instead of joining the one before it and erasing the space. (#1508)
- Settings has a Copy on selection toggle, off by default, to copy exactly the selected text when the mouse button is released. (#1608)
- Find marks and link underlines cover wide characters fully, and find counts a wrapped line once even when its last row is empty. (#1614)
- A New tab whose terminal opened is no longer reported as one that could not open when the link drops before the
  answer arrives, so pressing New tab again while reconnecting shows one notice, not two (#1616).
- An agent waiting on you shows its Enter, Esc and arrow keys over the terminal whenever no card comes, Claude Code and
  Codex included; a key that failed to reach the terminal is reported only until the next press, and screen
  readers announce the keys appearing. (#1743)
- Typing drawn ahead of the host's echo is underlined only while the link is slow or glitching, no longer always (#1439).
- The desktop app draws nothing ahead of its own computer's echo unless "Show typing before the host echoes it" is set to
  always (#1439).
- Switching to a tab shows its screen as it is now in one paint; output it missed while out of view, or the history it
  loads the first time it is opened, no longer scrolls past from older lines first. (#1588)
- A key typed while the connection was coming back is sent once, not twice (the first keystroke after a host restart no longer arrives doubled, and a space in Korean input is no longer repeated). (#1936)
- Reconnecting on a slow or busy device no longer lets the screen climb partway through the replay: a timer that fired late
  because the page stalled no longer ends the replay's hold (#1439).
- On a phone, a swipe inside a full-screen program (herdr, vim and anything else on the alternate screen) scrolls that
  program the way a mouse wheel does, instead of moving the page, where pull-to-refresh could reload the app. (#1998)

### Workspace

- A space name you are editing in the sidebar no longer vanishes while you type when another device opened at the same
  time: new terminals the two devices both placed into a space are listed only as the host saved them. (#1577)
- A split whose terminal finishes starting after you pick another tab no longer switches back to the split's tab. (#1594)
- A tab closed and then the page closed before its sessions' Ends left it keeps those Ends recorded, so the next load
  finishes them instead of adopting the sessions back as a new tab.
- A tab or pane close whose End fails says how many sessions kept running, and where they show again (a tab on the next
  load), in whole sentences.
- Keyboard shortcuts stay closed when you leave the workspace and return. (#1607)
- Tabs can be pinned from a tab's menu: a pinned tab leads its space as its icon alone, with no close button, and keeps
  its name as its tooltip. Pins, tab order and names sync to every device, and dragging keeps pinned tabs in front.
  Pinned tabs stay in view when the other tabs scroll.
  The phone's tab lists mark pinned tabs. (#1621)
- A tab's menu has Close tabs to the right and Close other tabs; neither closes a pinned tab, and both ask once when
  something runs in the tabs they close. (#1621)
- Starting a sidebar filter keeps a machine header's New space button, status dot and terminal count in place instead of
  shifting them 28 px right. (#1158)
- A space row keeps its branch, ahead/behind and uncommitted state when one `git status` is slow, instead of losing
  them for a few seconds; a folder that stops being a repository still loses them at once. (#1691)
- The getting-started guide's last step, seeing your terminal in the agents list, now completes even if its machine was
  renamed after you started the terminal. (#1712)
- A machine's New space there row stays readable while the machine is offline instead of fading out, and a machine
  header with no terminal to open dims its icon without making it hard to see, in day and night. (#1753)
- An unpinned agent's Pin to top action is drawn the same size as the More action beside it. (#1785)
- A space's name in the sidebar starts on the same column as the Spaces title and the agent names below it, instead of
  2 px to the right. (#1789)
- The agents list holds still while an agent waits on its watches. A turn between Working and Idle moves the agent's row
  only once it has held 15 seconds, so a watch that wakes the agent every few seconds no longer makes the rows below
  jump. The row's status icon still changes at once, and Needs you and Done still move the row at once. (#1954)
- Pinning the first tab, or unpinning the last pinned one, no longer makes the tab fade and scale in again as if it had just
  opened. (#2022)

### Keys

- On the pairing screen Cmd/Ctrl with =, - or 0 no longer changes a terminal font size nobody can see there; in a
  browser the keys zoom the page again, and the desktop app still sizes its terminal text. (#1162)
- The space number keys (Ctrl+1-9 on a Mac, Alt+1-9 on Windows and Linux) switch spaces while you type in a terminal too.
  The terminal program no longer gets those keys; Ctrl+Space, Esc, Ctrl+\, Ctrl+], Ctrl+^, Ctrl+_ (or Ctrl+/) and
  Backspace still send the control bytes Ctrl+2-8 sent, and Settings > Keybindings can rebind Go to space N. (#1934)
- With the keyboard in a terminal, herdr-app's space shortcuts now act as they do in herdr-app: Ctrl+1-9 on a Mac and
  Alt+1-9 on Linux and Windows switch spaces. On a Mac, Ctrl+V pastes an image on the clipboard as a file on the
  terminal's machine where the browser lets the page read the clipboard (the desktop app does not); otherwise it sends
  Ctrl+V to the program, and keys typed while the clipboard is read follow it. When the browser asks the person before
  the page may read the clipboard, keys typed after 1.5 seconds go through at once, so typing never stalls, and a notice
  waits for the answer: the image is pasted once the paste is allowed, or Ctrl+V is sent then if the clipboard holds no
  image or the paste is not allowed, never both. A syllable being typed with an input method when that answer comes
  stays as it is. Several presses share one notice, and leaving the tab closes it and drops the answer. On Linux and
  Windows Ctrl+V pastes as before, an image as a file and text as text. Other plain Ctrl+letter keys still go to the program. (#1925)

### Machine mesh

- A host that reports a line state, a stuck reason, a revoke reason or a replaced machine's kind this app does not know
  yet is still shown, with that value as unknown, instead of the whole mesh reading as unreadable. A dial gate of a kind
  this app does not know is not shown, and a pending join of a kind it does not know is not offered for approval,
  because approving it would grant something the app cannot name. (#1586)
- When removing an earlier entry for a member gets no answer from herdr, `mesh status` still names that entry once the
  member's mesh line is added. (#1649)
- While herdr-core keeps failing, the host log says so once per failure instead of every 10 seconds. (#1697)
- Running install.sh again to upgrade a host keeps the state dir its service already uses, so the machine keeps its
  identity and stays on the mesh, and on macOS the installer retries loading the host's LaunchAgent and fails with the
  command to load it by hand instead of leaving it stopped; `--state-dir` picks another state dir. (#1967)

### Joining a mesh

- The Add a machine command hands the installer the mesh link in `DORIFACE_JOIN`, which only you (and root) can read,
  instead of on the installer's command line, where other local users could read it while the install runs. (#1650)
- `doriface-host --help` lists `mesh join --from-file <file>`, the way to join without the link or code on the
  command line, and so does the README. (#1679)

### Pairing from a phone

- Typing a pairing link into the code field by hand no longer looks up a pairing slot for its first letters, so it
  cannot spend a code's lookups. (#1694)

### Phone

- The command palette's field keeps its 18px text on a phone instead of shrinking to 17px; a smaller field is still
  raised to 16px, so tapping one does not zoom the page. (#1401)
- A session's actions sheet no longer offers Find in terminal while its machine is offline: there is no terminal on
  screen to search, so the row only closed the sheet. It returns with the machine. (#1482)
- Show keyboard on a terminal that already has the focus raises the keyboard without telling the program the terminal
  lost the focus, and a Korean syllable still being typed is sent instead of dropped. (#1690)
- The session sheet behind a phone header's "..." leaves out the directory line when a terminal reports no directory,
  and a named tab's sheet carries the tab's name as the header does. (#1717)
- With the keyboard up, the terminal's last rows are clear of the two-row keys bar from the first frame. (#1744)
- Show keyboard raises the soft keyboard after a tap in the terminal, too: the press lets the terminal's field go as it
  lands, so the keyboard it asks for comes from a fresh focus, which iOS no longer swallows. (#1940)
- The keyboard button raises the soft keyboard in the tap itself, and closing Switch session keeps the keyboard up: the
  terminal takes the focus inside the closing tap instead of a frame later. A session picked from Switch session now
  opens with the keyboard down, like any other; only the keyboard button raises it. (#1937)

### Web app

- A browser's page translation no longer breaks the window: Doriterm now asks translators to leave the page alone,
  because it draws its own text and a terminal's output must not be translated. (#1157)
- The installed web app keeps its icon font across an update even when a release leaves it out of its download
  list, and no longer stores an older release's icon font that a tab still open on that release asks for. (#1659)
- The web app says which release it is: `manifest.webmanifest` now carries a `version` field, so
  `curl https://app.doriterm.com/manifest.webmanifest` shows the version being served. (#1719)

### Desktop updates

- The desktop app takes its updates from get.doriterm.com, and Settings > This device has an Update channel row: Stable
  by default, or Beta for prereleases, with Check now. New releases reach installs in stages. (#1978)
- The update row names what went wrong instead of leaving it to a log: a check that failed, a download that stopped
  making progress, or a build too old to update itself. Check for Updates is in the app menu (Help on Windows and
  Linux). (#1978)

### Settings

- Connecting a machine and your mesh are one screen: Settings > Machines lists your machines, then Connect a machine,
  then In your mesh. The separate Connect a machine entry is gone, and an older link to it opens Machines there. (#1582)
- Opening Settings closes Keyboard shortcuts and the command palette, so Escape and the close shortcuts work immediately. (#1609)
- Resizing the window across the size where Settings becomes a full-screen sheet keeps your place in the settings body.
  (#1676)
- The host row's connect time is measured on a steady clock, so a system clock that jumps while the app connects (a
  time sync, a manual change, waking from sleep) no longer shows a wrong connect time. (#1711)
- A number stepper's button at its limit now looks clearly unavailable beside the other one, as far as each theme's
  contrast floor allows (a few light themes get slightly less of a step), while its sign stays readable. (#1715)

### Notifications

- A notification now says which agent is waiting and where: its title is the agent and its machine
  (`claude-code@build-box`), and its body names the space and terminal, what happened, and the question or command it
  waits on. Web push asks your host for this over the encrypted push stream, so the push itself still carries only an
  id; the desktop app reads it off its own connection. A notice your host cannot name keeps the old sentence. (#1908)

### Connection and offline wording

- Spaces no longer calls a machine connected while its line is down and redialling. The machine reads reconnecting,
  a Reconnecting notice shows under it, and New space waits until the line returns, while its terminals and layouts
  stay on screen (#918).

### Host install

- The macOS host binary that install.sh downloads is signed with a Developer ID and notarized, so
  Gatekeeper accepts it. Releases until now shipped it with only an ad-hoc signature. (#1992)

### Windows

- The Windows app can dictate into a terminal through Windows' own on-device speech recognition (SAPI) when its
  dictation component is part of the build; the audio never leaves this computer and no online speech service is
  used. A build without that component keeps the mic crossed out and says the Windows app can't dictate. When
  Settings > Privacy & security > Microphone is off, the mic strip says so and Try again works once it is on; a
  language without an installed Windows recognizer says so instead of falling back online. (#1699)
- A machine whose herdr-core will not run mesh lines says so in the host log, instead of blaming the machine's name.
  (#1745)

### Website

- The landing page's Pause animations button now also stops the spinners in the app previews at the top of the page,
  and they stay still after a reload. (#1179)

### Documentation

- The transport contract now says plainly how the mesh status a host publishes can grow: a field added within a version
  is optional, and a reader treats it as not said when a host built before it leaves it out. (#1574)

### Reliability

- The desktop app's pairing tests go through the current Join a mesh screen again, so a pairing
  regression is caught before a release instead of hiding behind two known failures. (#1571)
- The browser test suite no longer fails a whole run when another connection on the machine briefly
  takes one of its local ports. (#1575)
- The browser test for a layout change cut off by a dropped connection no longer fails at random. (#1590)
- The browser tests draw text with fonts shipped in the repository, so their text-measurement checks give
  the same answer on every machine. (#1615)
- A connection attempt that is cancelled after its socket has opened now closes that socket, instead of leaving it open
  until the host drops it. (#1681)
- When a relay test's machine core does not start in time, the failure now says whether the core is still running
  or exited, whether its socket exists, and what the core printed, instead of only that it timed out. (#1768)

### Corrections to earlier release notes

- v0.1.7 also shipped this, missing from the v0.1.7 section of CHANGELOG.md: the command palette lists Filter the
  sidebar with its key, and choosing it opens the filter with the keyboard in it. (#848)
- v0.1.7 also shipped this, missing from the v0.1.7 section of CHANGELOG.md: while a machine is held as connected
  through a redial, a tab opened, closed or moved on it says the machine is reconnecting, matching its row, instead of
  calling it not connected. (#918)
- v0.1.7 also shipped this, missing from the v0.1.7 section of CHANGELOG.md: on a phone, Settings > Machines opens on
  the machines and Add a machine: the explanation of what each state means sits under the list instead of filling the
  first screen. (#1007, #1008)
- v0.1.7 also shipped this, missing from the v0.1.7 section of CHANGELOG.md: Settings, This device, shows how long this
  device took to open its session with the host, beside the round trip it already measures, so a slow link can be told
  from a slow host. Both numbers are measured on the live connection and are left out when there is none. (#637)
- v0.1.7 also shipped this, missing from the v0.1.7 section of CHANGELOG.md: the setup tool's `--listen default` and
  `--session default` put a host that was installed with its own listener or hc session back on the defaults; before, a
  re-run could only replace them. (#821)
- The v0.1.6 notes list Pairing and Settings twice each; each pair is one section. In them, "Settings is one place per
  question" also comes from #1005, and the disabled field, stepper, switch and menu item line also covers the colour
  swatch. (#772, #1005, #1034)

### Interface

- On desktop, explanations and status lines in Settings, pairing hints, the keybinding note, the voice explanation and notices are now 14 px instead of 13 px, as are the connection status line, the reconnecting banner and empty theme results. (#1510)
- Every text field now keeps a visible label: the command palette search, renaming a space in the sidebar, the Settings, keybinding, terminal and theme searches, the sidebar filter, the terminal's find bar, and the voice transcript. Placeholders only show an example. (#1514)
- Explanations on the first-run, pairing and Settings screens wrap at a comfortable 65-75 characters a line on a
  computer, and the phone's first-run text uses the full width of the screen. (#1529)
- A click or tap between two neighbouring tabs, a tab and its Close button, Settings' section tabs, or the choices of a
  segmented control now always reaches one of them, instead of landing on nothing. (#1530)
- The working spinner is the same size everywhere it appears. Two screens drew their own larger copy and an empty state
  resized whatever icon it was given, so the same spinner came out at 12, 16 and 32 pixels. A screen that wants a larger
  loading presence now scales the space around the spinner, and a test fails if a call site sizes one again. (#1569)

### Pairing

- A pairing code the relay refused while you typed it is looked up once: pressing Pair shows that refusal instead of
  asking again, and only pressing Pair again asks the relay once more. (#1316)

### Desktop installation

- Windows setup gains a CPU-architecture check before installation, and the README and release downloads distinguish
  Intel/AMD x64 from Windows on ARM. The x64 setup remains allowed on ARM64 through emulation; native ARM64 is recommended.
  Installer runtime verification still needs Windows QA. (#1631)

## v0.1.16 - 2026-11-09

Highlights: coming back to the app, or reconnecting, no longer replays the old output line by line; the terminal shows
the screen as it is now, in one paint (#1620). Together with v0.1.15's reconnect fix, which keeps you where you had
scrolled (#1394), a terminal now comes back still and in place. Typing prediction also follows a cleared screen at
once (#1624), and Korean draws on Android tablets again. (#1619)

### Terminal

- Korean and other wide characters always draw: a device whose font measurements came back unusable used to size each
  of them to nothing, so an Android tablet showed blank cells where the Korean was. (#1619)
- Coming back to the app, or reconnecting, shows the terminal as it is now in one paint, instead of redrawing the
  output it missed line by line; the replay a reconnect needs is drawn once it has settled. (#1620)
- After clearing the screen, typing is predicted from the new cursor at once. (#1624)
- Switching tabs from the keyboard (Cmd+1-9, Cmd+Shift+[ and ], or a space shortcut) puts the keyboard in the terminal
  it shows, so you can type straight away without clicking it first. (#1752)

### Workspace

- A space row's branch and diff facts drop after the machine has not answered the facts read for a little over a
  minute, rather than staying on screen for as long as it reads connected. (#1661)

### Host install

- Unsafe Windows state-folder refusals now name the account or local group, identify the ancestor carrying an
  inherited permission grant, and explain how to remove the grant or move state with `DORIFACE_HOST_STATE_DIR`. (#1633)

### Native apps

- On iPhone, two requests to turn on notifications that arrive together both get the same registration; one no
  longer waits forever. (#1647)

### Website

- On the doriterm.com landing page, clicking to the Revoke scene eases cloud-box's load bar into place instead of
  jumping it, whether you arrive from another scene or catch the bar mid-tween. (#1671)

## v0.1.15 - 2026-11-09

Highlights: a terminal no longer jumps when it reconnects (#1394), and typing on a slow link shows at once, Korean
included (#1640). Pinned agent rows and spinners no longer change size or drift out of step (#1564, #1567), and Safari can
pair again. (#1639)

### Terminal

- A terminal no longer jumps when it reconnects: if you had scrolled up into its history, you stay at the same place
  while the screen is redrawn, and if you were following the newest output, you keep following it. Scrolling, a touch,
  a click or typing ends the hold at once. (#1394)
- A terminal whose program ends while its machine is offline shows "This session ended" once the machine is back,
  instead of closing its tab. (#1593)
- On a slow link, what you type is drawn at once and replaced by the host's own text when it arrives, underlined while
  the link is slow; Korean syllables are drawn too. Settings, Device, "Show typing before the host echoes it" chooses
  on slow links (the default), always, or off. (#1640)

### Workspace

- An agent waiting for input that Doriterm draws no card for (a plain "continue?", a menu, an agent it cannot read)
  shows Enter, Esc and the arrows over its terminal, on the desktop and the phone; each tap presses only that key, and
  the strip goes once the agent moves on. Claude Code and Codex keep their prompt card. (#1549)
- A pinned agent's pin no longer changes size when the pointer reaches its row: the resting pin and the Unpin action
  draw the same 14 px pin shape, filled on hover, and the row does not move. (#1564)
- Every working spinner turns in step with the others: the agents list, the space counts, tabs and buttons share one
  clock, so they stand at the same angle at the same moment, however late each appeared. (#1567)

### Machine mesh

- A Windows computer in a mesh names the other members with a command Windows can start, with no `sh`, instead of a
  POSIX shell line it could never run. Reaching them also needs a herdr-core that runs such commands on Windows.
  (#1581)

### Joining a mesh

- A browser that refuses to save its pairing key (Safari on some Macs) now keeps the key as raw bytes instead, so
  joining a mesh no longer fails with "The object can not be cloned." (#1639)

### Phone

- On a phone with a notch, the command palette now opens below it, so its search field and Cancel button are no longer
  hidden under the status bar. (#1511)
- With the soft keyboard down, a row of your keys sits under the terminal: Esc, an arrow or ^C answers a program in
  one tap without raising the keyboard. It is the same set Settings > Keyboard picks, and Read-only hides it. (#1554)
- With the keyboard up, the keys bar is two rows: the Type field across the width with Send at its end, then the keys,
  so Esc, ^C and the arrows show without a swipe. Enter joins the default keys, in the bar and in the row under the
  terminal. (#1554)
- Back from a terminal returns the Agents list, and a space's screen of tabs, to where you had scrolled them, instead
  of to the top. (#1557)
- A terminal at the bottom stays at the bottom when the soft keyboard is dismissed in a browser that resizes the page
  for it, instead of stopping a few pixels above its last line and no longer following the output. (#1573)
- A space's screen of tabs keeps each scroll under the space it shows, so Back to a space returns to that space's own
  place. (#1585)

### Desktop window

- A tab you have not named reads the title of the agent it runs instead of its number; a shell's tab keeps its number,
  and a name you give a tab still wins. (#1544)
- Settings > This device has Keep running in the background: closing the window leaves Doriterm and this computer's
  host running, so your phone stays connected. On a Mac it also leaves the Dock and the menu bar; open Doriterm again
  to bring the window back. (#1558)

### Settings

- Searching Settings lists the matching settings themselves, each with its section; picking one (or Enter on the
  first) opens that section scrolled to the row, with its control focused. "keybinds" now finds the keybinding import.
  (#1545)
- Successfully turning notifications on or off clears an earlier failure to move notifications to another host.
  (#1610)
- On macOS, Notifications reads the app's system authorization through the native addon instead of always saying the
  computer decides. A denied permission can now show the existing remedy and Check again controls. (#1628)

### Host install

- install.sh hands the mesh link to `mesh join` in a file only you can read, never on its command line where other
  local users can read it, and `DORIFACE_JOIN=<link>` joins like `--join` with the link off the installer's own
  command line. (#1625)
- The setup skill's `uninstall` removes the service even when the only herdr-core on the machine is older than the
  floor, since removing it never runs herdr-core. (#1629)

### Windows

- The host refuses a state folder that another account may rename, remove or re-permission even when that account's
  grant is listed after SYSTEM's or Administrators'. (#1636)

### Interface

- The explanation under an error notice, such as a refused pairing or unreadable storage, now uses a softened text
  colour that belongs to the red card instead of a flat gray. (#1524)

## v0.1.14 - 2026-11-09

### Workspace

- The command palette says where the highlighted agent lives: its machine, space and working directory, in one line
  under the results. (#1466)

### Machine mesh

- A browser or phone joins the mesh with its own identity and a code compared on both screens, keeps a verified list
  of machines, and reconnects to each machine independently. Membership survives dropped connections, and admitted
  clients can connect when the inviter is offline. Browser settings include membership, invitations, home-screen app
  handoff, and leaving the mesh. Each machine remembers a recent admitted client session across restarts; if saving
  that hint fails, the session remains usable. (#1446)

### Pairing from a phone

- An installed app with no pairing explains that its storage is separate from the browser tab it was installed
  from, so it needs to pair once as its own device. Opening or pasting an invite pairs it on that same screen; an
  already paired app does not show the notice. (#1411)

### Phone

- Opening a terminal on a phone leaves the soft keyboard down, and the keyboard button is what raises it: a new tab does
  not take the keyboard while it starts, and a terminal opened from the agents list does not take it as its view starts.
  A desktop, or a window driven by a mouse, still takes the keyboard as it opens. (#1376)
- The terminal header's ... opens one sheet for the session in view: where it lives, the next agent that needs you,
  Find in terminal, Rename and End. (#1469)
- Opening Settings on a phone moves focus into Settings, so a keyboard or switch user starts there instead of on the
  page behind. (#1505)
- The Type field and its Send button keep a clear gap between them, the same 0.5rem the phone leaves between its other
  buttons, so a thumb at the end of the field no longer lands on Send. (#1512)

### Interface

- A question such as Close space? no longer opens with Cancel focused: focus starts on the question itself, so Enter
  answers nothing and Tab reaches the buttons. A dialog that asks for text still opens in its field. (#1503)
- Disabled text buttons such as Reset all in Keybindings are easier to read, at least 4.5:1 in light and dark themes,
  and still look dimmer than when they can be used. (#1523)

## v0.1.13 - 2026-11-08

### New

- "Open the next agent that needs you" is a command in the palette while someone needs you, and an action you can bind
  in Settings > Keybindings. ([#1453](https://github.com/sisyphuslabs/doriterm/pull/1453))
- The command palette can narrow its agents to one state: when they are in more than one, counted segments under the
  search field offer All and the two most urgent states (Needs you first, then Working, Done or Idle).
  ([#1457](https://github.com/sisyphuslabs/doriterm/pull/1457))
- The desktop status bar says Connected while the session is healthy, and reads the place as one machine › space
  breadcrumb. ([#1468](https://github.com/sisyphuslabs/doriterm/pull/1468))

### Fixed

- Loading buttons keep their label for the first second, so quick actions no longer flash a spinner. With reduced
  motion, pending work shows a gentle opacity pulse instead of a spinning icon.
  ([#1452](https://github.com/sisyphuslabs/doriterm/pull/1452))
- A wait says what it waits for straight away and shows a spinner only once it has lasted about a second, so opening a
  terminal no longer opens on a blank pane. Connecting to your host names the session at once, and the workspace shows a
  status instead of a blank screen while its code loads. ([#1520](https://github.com/sisyphuslabs/doriterm/pull/1520))
- A close or rename question no longer lets itself be dismissed while its write is still going: Cancel waits, Escape and
  a click outside do nothing, and a refused write says why in the question that stays open.
  ([#1521](https://github.com/sisyphuslabs/doriterm/pull/1521))
- Sidebar sections read as groups: each title lines up with its rows and sits closer to them than to the section above,
  and the command palette leaves more room between its groups.
  ([#1522](https://github.com/sisyphuslabs/doriterm/pull/1522))
- The command palette's field shows a focus ring while you type in it, in light and dark themes.
  ([#1504](https://github.com/sisyphuslabs/doriterm/pull/1504))

### Phone

- A session whose tab has no name is titled by its agent instead of a bare number, in the header, the switch sheet and
  the stepper. Back says where it returns: to the space the session was opened from, else to the agents list. The header
  no longer repeats the agent counts the list already shows.
  ([#1440](https://github.com/sisyphuslabs/doriterm/pull/1440))
- The Spaces sheet can close a tab and start a new one: each tab row has a Close control, and each space ends with New
  tab. ([#1464](https://github.com/sisyphuslabs/doriterm/pull/1464))

### Mesh & relay

- Keys typed into a terminal on another machine while its connection is down are no longer lost silently: they wait, the
  terminal says it is reconnecting, and they are sent once, Ctrl+C first, when the machine is back. Keys still waiting
  after 10 s are dropped and you are told they were not sent.
  ([#1513](https://github.com/sisyphuslabs/doriterm/pull/1513))
- With two machines paired, each row in Settings > Machines other than the one you are on has Switch to this machine, so
  you move between them without pairing again. A stopped machine's row offers Retry instead.
  ([#1416](https://github.com/sisyphuslabs/doriterm/pull/1416))
- In the web app and the installed app on a phone, a machine reached through the relay answers sooner on a network that
  reaches the relay through a far city on some connections and a near one on others: the three connections the app tries
  open together instead of one after another, so the nearest one can win. Notifications and their answers open one
  connection instead of three. ([#1437](https://github.com/sisyphuslabs/doriterm/pull/1437))

## v0.1.12 - 2026-11-08

### New

- Settings has a Search field at the top of the section list: it narrows the list to the sections that hold what you
  type, and Enter opens the first. ([#1461](https://github.com/sisyphuslabs/doriterm/pull/1461))
- "N needs you" in the desktop status bar is a button: each click opens the next terminal that needs you, in turn.
  ([#1449](https://github.com/sisyphuslabs/doriterm/pull/1449))
- Holding Shift and dragging with the mouse selects text even under a program that tracks the mouse; the program is told
  nothing about the drag. ([#1396](https://github.com/sisyphuslabs/doriterm/pull/1396))
- A fresh install opens in the dark Night theme on a bundled monospace face that draws powerline glyphs. A person who
  already chose a light or system appearance keeps it. ([#1407](https://github.com/sisyphuslabs/doriterm/pull/1407))
- Links to doriterm.com, app.doriterm.com and the GitHub repository preview with a new card, and the card's address
  changes with the card, so Slack, KakaoTalk and X never show an old cached image.
  ([#1373](https://github.com/sisyphuslabs/doriterm/pull/1373),
  [#1458](https://github.com/sisyphuslabs/doriterm/pull/1458))

### Fixed

- A new tab shows its prompt one round trip sooner: the page asks for the new terminal's screen together with the
  terminal itself, instead of after it has started. Most noticeable on a machine reached through the relay.
  ([#1359](https://github.com/sisyphuslabs/doriterm/pull/1359))
- A terminal opened from the list no longer waits behind saving the tab, so a busy disk on that machine no longer holds
  back the prompt. ([#1360](https://github.com/sisyphuslabs/doriterm/pull/1360))
- Keys typed right after you come back to the app are no longer lost while it checks the connection: they are sent in
  the order typed once the connection answers, or on the next connection if it dropped, and never twice.
  ([#1432](https://github.com/sisyphuslabs/doriterm/pull/1432))
- A screen reader can jump straight to the terminals: the workspace marks its panes, and on a phone the agents list or
  the open terminal, as the page's main content. ([#1384](https://github.com/sisyphuslabs/doriterm/pull/1384))
- Command search and inline space rename keep their field label while you type, so a screen reader still names the
  field. ([#1451](https://github.com/sisyphuslabs/doriterm/pull/1451))
- Voice input's reading text and the note under a Keybindings row are no longer caption size; they meet the design
  system's size floors. ([#1459](https://github.com/sisyphuslabs/doriterm/pull/1459))

### Phone

- A round Read-only button beside the keyboard button turns the terminal read-only: one finger scrolls, a held finger
  selects and a drag takes what it reaches, and a tap reaches neither the program nor the keyboard. Tap the button again
  to end it. ([#1396](https://github.com/sisyphuslabs/doriterm/pull/1396))
- Tapping a space opens that space's own screen: its running tabs, each named after its tab or agent, and a New tab
  button for that space at the bottom. Back walks back one screen at a time and never leaves the app.
  ([#1406](https://github.com/sisyphuslabs/doriterm/pull/1406))
- The page no longer zooms when you tap a field or tap twice; pinching to zoom still works.
  ([#1382](https://github.com/sisyphuslabs/doriterm/pull/1382))
- Tapping the keys bar's Type field keeps the keyboard up, instead of the page's scroll to the field closing it.
  ([#1410](https://github.com/sisyphuslabs/doriterm/pull/1410))
- On an iPhone, the keys bar and its Type field sit directly on top of the soft keyboard, so what you type stays in
  view. ([#1431](https://github.com/sisyphuslabs/doriterm/pull/1431))
- The Gateway field brings up the URL keyboard and turns off automatic capitalization and correction.
  ([#1450](https://github.com/sisyphuslabs/doriterm/pull/1450))
- A screen reader finds Settings: the full-screen Settings sheet is announced as a dialog named Settings, as on a wide
  screen. ([#1414](https://github.com/sisyphuslabs/doriterm/pull/1414))

### Mesh & relay

- In a browser, every session goes through the relay and the status bar says Relay instead of Direct. The desktop app
  still reaches a host on the same network directly when it answers.
  ([#1422](https://github.com/sisyphuslabs/doriterm/pull/1422))
- A machine reached through the relay answers sooner on a network that routes some connections through a far city: the
  app opens three connections and keeps the one with the shortest way to that machine.
  ([#1402](https://github.com/sisyphuslabs/doriterm/pull/1402))
- A host with no mesh yet admits a browser as its first member, so one machine and one browser are enough to start.
  ([#1426](https://github.com/sisyphuslabs/doriterm/pull/1426))
- After a network split heals, a machine whose add was refused for the dial budget is added as soon as the budget has
  room, and a member that comes back online is added at once instead of after its retry delay.
  ([#1471](https://github.com/sisyphuslabs/doriterm/pull/1471))
- A failed mesh add no longer leaves a host process behind on each attempt, and retries keep their delay when the dial
  budget is full. ([#1442](https://github.com/sisyphuslabs/doriterm/pull/1442))

## v0.1.11 - 2026-11-08

### Machine mesh

- Pairing a machine adds it to your machines instead of replacing the one paired before: a phone reaches every computer it paired, each with its own connection, and the machine just paired is the one shown. (#942)

### Phone

- Back in the installed app walks out of a terminal to your agents list and only leaves the app from the list, so a
  terminal is no longer one Back gesture from closing Doriterm. (#975)
- An agent row's pin says what it pins: Pin <agent> to the top, on the button and as its tooltip. (#879)
- Tapping a notification while a terminal is open on a phone switches to its terminal in place, so one Back reaches the list instead of an extra list entry. (#999)

### Web app

- An iPhone keeps its paired identity across a reload. WebKit hands a stored X25519 `CryptoKey` back as null, so the app minted a new key on every load and the host refused the next session as an unknown device, adding a device on every re-pair; the key is now kept as bytes on a browser that cannot hold a `CryptoKey`, and a browser that can is unchanged. (#1333)

## v0.1.10 - 2026-11-08

### Terminal

- A terminal that reattaches after a reconnect holds the view at the end while the replay streams in, instead of the replay's rows climbing past the reader; scrolling up during the replay still leaves the view where it is. (#1041)
- Find in a terminal: Cmd+F (Ctrl+Shift+F elsewhere) or the palette opens a find bar that searches the screen and scrollback, marks every match, steps with Enter and Shift+Enter, and keeps each terminal's query (#732)
- A Korean syllable an input method commits as plain text, with no composition before it, reaches the program as soon as it is committed instead of waiting in the input until the next key. The Korean keyboards that build each syllable in the field (iPhone, iPad, Safari on a Mac) still keep the syllable being typed until it is finished. (#1104)

### Keys

- Cmd+Shift+R (Ctrl+Shift+R on Linux and Windows) renames the tab, beside F2; the desktop app's View > Force Reload no longer takes it. (#702)
- The default keys follow herdr-app's own key files, and `docs/keymap-herdr-app.md` lists every herdr-app key with what Doriterm does with it. Keys you changed in Settings > Keybindings stay as you set them. Changed defaults: (#702)
  - macOS: Cmd+W closes the tab (Cmd+Alt+W still does) and Cmd+Shift+W the focused pane; the desktop app's File > Close Window has no key. Cmd+N starts a new space.
  - Linux and Windows: Ctrl+1-9 select a tab and Alt+1-9 a space (swapped from before). Ctrl+Shift+PgUp / PgDn step through the spaces, so moving a tab is Ctrl+Alt+Shift+PgUp / PgDn. Alt+arrows and Alt+H/J/K/L move focus between panes and Alt+Shift+H/J/K/L swap them. Ctrl+Shift+N starts a new space.
- New space and Rename tab are in the command palette and the desktop app's Shell menu. (#702)
- Cmd+/ (Ctrl+? on Linux and Windows) opens a Keyboard shortcuts dialog listing your own keys, grouped as in Settings > Keybindings; the same chord closes it, and the command palette lists it too. (#733)

### Machine mesh

- A mesh takes any number of machines: the 12-member cap is gone, so adding a thirteenth machine no longer fails and mesh status no longer reports a limit. (#814)

### Connection and offline wording

- Connecting to a machine, and reconnecting after a drop or a wake, takes one round trip less: the first terminal call rides in the encrypted handshake and its answer comes back with the host's reply, about 0.2 s sooner on a far machine. The host acts on nothing else before the keys are confirmed. (#1271)

### Host install

- The setup tool's `verify`, `invite`, `join`, `pair` and `uninstall` use the same herdr-core `install` chose: an older or unrelated `hc` earlier in `~/.local/bin` is skipped instead of used. (#821)

### Website

- A link to app.doriterm.com now previews with the same card as doriterm.com. (#1341)

## v0.1.9 - 2026-11-08

### Terminal

- A terminal that goes quiet no longer jumps to the top of its history and scrolls back down: a direct connection to the host (the desktop app's own host included) now pings it every 30 s, so the host stops closing the idle session after 90 s and the terminal no longer reattaches. (#1040)
- A pane out of view no longer fetches its terminal's replay when the host ends the stream while the program still runs: it re-attaches once it is shown, and a program that ended in the meantime closes its tab then. (#1092)
- A syllable an input method is still composing is drawn as cells at the cursor, as Ghostty draws it: a wide one over two cells at the size it will have once committed (it no longer jumps on commit), underlined over the cells it covers, shifted left at the end of the row, following the cursor if output moves it, and with no cursor drawn meanwhile. (#674)

### Workspace

- Closing a tab while its layout could not be saved says "The layout was not saved" once, and the tab stays in view: the
  ended session's pane is no longer dropped a second time while the page has not heard the session end yet. (#1328)
- Right-clicking an agent or a space on the narrowed sidebar (the icon rail), or the title bar of a pane in a split,
  opens its menu with Rename, as a row on the full sidebar does. (#1348)

## v0.1.8 - 2026-11-07

### Terminal

- Ctrl+C, Ctrl+A and every other Ctrl+letter chord pressed in the middle of a Korean syllable reach the program: the syllable is committed first, then the chord's control byte, in Chromium's order (the key before the input method's commit) and in Safari's (the commit before the key). Another input method's Ctrl keys, such as Japanese conversion, stay with it. (#748)
- A program that left a synchronized update open (killed mid-frame) no longer keeps the screen frozen while a split divider is dragged: the screen paints one second after the update opened, however many resizes happen meanwhile. (#853)
- Many panes drawing output at once render as fast as in v0.1.2 again: a pane's link menu and held-selection menu no longer run while closed, which at 50 panes had raised the time the page spent in long tasks about threefold. (#842)

### Machine mesh

- An older app or `doriface-host mesh status` keeps showing the mesh of a host that writes a newer status document: a field it does not know is dropped instead of making it say the host is in no mesh. (#728)
- When the desktop app restarts this computer's own host, only that connection is dialled again: the sessions open on your other machines stay open instead of closing and reconnecting. (#1140)

### Joining a mesh

- A machine that joins through **Add a machine** while the host's own line to its core is reconnecting is shown as joined once the line is back, instead of the offer reading expired, and a computer clock set back during the offer no longer leaves its link up past the offer's end. (#834)

### Settings

- Changing a field under Advanced connection no longer brings back the machine that was shown when Settings opened: only the changed field is saved, onto the current settings. (#1006)

### Notifications

- A gateway that is not an address no longer leaves notifications silently behind: Settings, Notifications says the move to the new host failed, and notifications stay with the host they were on. (#890)

### Connection and offline wording

- When the app wakes and the host does not answer its check in time, the reconnect note says that check went unanswered instead of claiming the host sent no heartbeat. (#779)

### Host install

- `install.sh` registers the host with the paths you gave it: a `$`, a quote or a backslash in a path no longer changes it in the systemd unit, and a relative `--bin-dir` or `DORIFACE_HOST_STATE_DIR` is written as the absolute path it named when you ran the installer. (#834)
- The setup tool refuses a `--timeout` that is not a positive number of seconds before it changes anything, instead of waiting for the relay forever. (#821)

### Pairing

- A broken link made by `doriface-host mesh pair` says to run `doriface-host mesh pair` again, not `doriface-host pair`, and a typed code the host refuses says it may be a mesh invite, which `doriface-host mesh join` takes, instead of only that it was used. (#727)

## v0.1.7 - 2026-11-07

### Workspace

- While the sidebar filter holds a query, a machine's header offers no fold button, since every machine shows its matches; its folded state is as it was once the filter is cleared. (#850)
- An added machine's spaces and tabs keep their branch and diff facts while its mesh line redials, instead of losing them for a moment. (#913)
- When the host cannot answer with its terminals at first, the agents list says so with Try again, on a phone and in the desktop sidebar, instead of loading forever. (#819)
- A menu opened right after choosing from New tab's menu stays open and keeps the keyboard: the New tab menu used to hand the keyboard back to the new terminal as it finished closing, which could shut the menu just opened. (#1014)

### Joining a mesh

- `doriface-host mesh join --from-file <file>` reads the join link or code from a file, so it is never on the command line where other users of the machine can read it, and the setup tool's `join --from` now uses it. (#821)

### Web app

- An installed web app keeps one copy of the terminal's icon font: when a new version takes over, it drops the copies earlier versions left (about 1.2 MB each). (#967)

### Settings

- The Connect a machine tab draws a plug instead of a server, matching what it offers, and the Pair a device offer follows a change of connection mode on every screen that shows it. (#813)

### Website

- The doriterm.com landing page has a Pause animations button beside the theme switch: it stops the mesh scenes, the relay pipe and the pairing loop on their still frames, and the page remembers it. (#928)
- On the doriterm.com landing page, starting the Revoke scene again shows cloud-box at work until its revoke record lands, instead of an empty machine that reads working. (#936)
- The doriterm.com link preview shows the app's whole agent list: its third idle agent is no longer cut off by the sidebar's Settings footer. (#954)

### Reliability

- A pull request records its changelog line in a file of its own under `changes/unreleased/`, and the release writes those files into its notes, so open pull requests no longer conflict on CHANGELOG.md each time one merges. (#1261)

### Answering agents from the card

- A command, diff, new file, plan or question text that itself draws something shaped like a dialog no longer reads as the dialog: the card answers the dialog drawn at the bottom of the screen, with that dialog's own rows, and presses nothing when a row on the live screen does not say what the card showed for it. Where Codex's screen cannot tell the dialog from the agent's own text, the card offers nothing and the agent is answered in the terminal. (#776)

### Host

- `doriface-host --version` prints the host's version, and `/healthz` and the start-up line report the release the host was built from instead of 0.1.0 on every release. (#1039)

### First run

- The first-run guide's last step, "See it in the agents list", completes when the terminal you started or opened on this device is in the list, not on any terminal the host already had, and a screen reader hears each step complete and "You're set". (#834)

## v0.1.6 - 2026-11-07

### Mesh

- When a member's mesh line replaces an earlier ssh or command entry for the same machine, `mesh status` still names the replaced entry if the line was added on a later try, and a removal herdr refuses is retried with its reason shown instead of only logged. (#728)
- `doriface-host mesh status` and the Mesh panel show each member's line as herdr lists it when they read it: a line that finished connecting after the last membership change reads connected, instead of connecting until the next one. (#754)

### Terminal

- Closing a pane or a tab takes it off the screen at once, also on a machine reached through the relay: the program still ends behind it, and if it does not, a notice says so and the session keeps running. Before, the tab stayed until the host had answered two round trips, a second or more on a far machine. (#1271)
- A file pasted with the phone's Paste key while a Korean syllable is still composing lands after that syllable, as pasted text does, and a file refused for size says a size visibly above the 8 MB limit. (#827)
- On an iPhone or iPad Korean keyboard, a syllable still being typed is sent before Cmd+Backspace kills the line, so it no longer reaches the program after the kill, and a paste a browser inserts with no paste event sends only the pasted text. (#978, #988)

### Workspace

- Terminals a space takes in as tabs line up in the order they started: `t10` no longer comes before `t9`, so a terminal opened from the sidebar shows in the tab it started in. (#1269)
- A machine renamed while its layout was still loading keeps every tab's terminal: a tab that opened before this screen heard the new name no longer stays on "This terminal didn't open", and attaches at the machine's new name instead. (#852)

### Notifications

- The push bridge for the phone apps answers 429 once one device token gets more than 120 pushes a minute, so someone who learns a token cannot make that phone show alerts without bound. (#830)
- In the desktop app, Send test passes only when an agent's notification would: it waits for the app to follow the agents, then fails with the reason when notifications are off, the agents cannot be followed, every event is turned off, or this computer is muted, instead of showing a test that proves none of that. (#796)
- When this computer refuses Doriterm's notifications while they are on, Settings > Notifications shows Turn off beside Check again, and Send test and the event and machine switches wait until notifications are allowed. (#796)

### Settings

- A disabled field, number stepper, switch or menu item is dimmed with its own colours instead of fading as a whole, so its text stays readable and a switch still shows whether it is on, in every theme. (#1034)
- In a browser, the text-size keys Settings > Appearance shows step the terminals' text while Settings is open, as they do in the desktop app, and resizing the window between the Settings dialog and the full-screen sheet keeps the open section and a shortcut being recorded. (#859)
- With Settings open as a dialog, an agent in the pane behind it notifies again when it finishes or asks for input: the desktop app's notification and the host's web push both held back for that pane as if it were being watched, since the dialog leaves the workspace drawn behind it. (#993)

### Pairing

- Typing a pairing code looks its host up as soon as the first three characters are in, so the key check shows the moment the code is complete instead of most of a second later on a far relay; Pair asks the relay nothing more. (#1271)

### Pairing

- After you confirm a pairing, the workspace opens on the session the pairing just proved instead of reconnecting through the relay, so a newly added machine shows its terminals about a round trip and a handshake sooner (most of a second on a far machine). (#1271)

### Settings

- Settings is one place per question: this device, your machines, and pairing sit on their own screens with the same names everywhere, so each machine shows whether this host has a session open to it now, and this device shows how it reaches the host. (#772)

### Web app

- A disabled button reads as a labelled control instead of an empty grey pill, such as Pair before a code is typed. It is dimmed with its own quiet fill and a grey label of at least 4.5:1 in both themes, where it used to fade the whole button, label included. (#1031)

## v0.1.5 - 2026-11-07

### Desktop window

- The desktop window reopens where it was left even after a crash, a force quit or a kill: its position and size are saved once a move or a resize comes to rest, not only when the window closes. (#803)

### Terminal

- The terminal renderer is @wterm 0.5.9 with its Ghostty WASM rebuilt from the same source, keeping the Korean-input fixes on WebKit. (#823)

### Desktop updates

- An installed desktop app finds its updates: every release now carries electron-updater's feed (`latest-mac.yml`, `latest.yml`, `latest-linux.yml` and `latest-linux-arm64.yml`), one file per name listing both CPUs' downloads at the size and SHA-512 the release serves, including the macOS dmg after its notarization ticket is stapled. The macOS zip and the Windows installer ship with their `.blockmap`, so once the installed version has one too, an update downloads only the blocks that changed. (#924)

### Joining a mesh

- A phone can join a host by pointing its camera at the invite QR instead of typing the code: only a pairing link is accepted, an unrecognised code says so instead of looking for a host, and the camera stops as soon as the scan ends, is cancelled, or the page is left. (#855)

### Workspace

- An agent row shows how far its own todo list has got, as done/total (2/4), read from the list the agent draws: Claude Code's task list when its task tools are on (a long list's folded line counts too), and omp's TODO list with its phases added up. An agent with no list, or one that draws none, shows nothing, and while it waits on a question the row keeps its last count. (#673)
- The sidebar has a filter: the funnel button, Cmd+Alt+F on macOS or Ctrl+Alt+F elsewhere opens a field that narrows machines, spaces and agents to the rows whose shown labels match what is typed (letters in order, any case). The selected space and agent stay as context, a folded machine opens to show its matches, and Escape clears the query, then closes the field and returns to the terminal. (#673)

### Phone

- On a phone, Sort sits in the Agents header beside Search instead of on a row of its own above the list. (#950)
- On a phone, an agent row shows its "..." alone, with Pin to top as its first item, so the summary, machine and age have room. (#950)
- On a phone or tablet, every Settings switch takes a tap anywhere in the 44x44 box around it, Apple's touch minimum: its hit area was 2 px short and missed taps along its bottom edge. The switch looks the same. (#1030)

### The pairing pages name the app host

- Every page that tells someone where a phone lands after scanning the pairing QR code now names **https://app.doriterm.com**: the getting-started and install guides, the setup skill's instruction, and the landing page's illustrated panel, which still showed the older `doriface.omo.dev` address, one that keeps serving the same build. The desktop app and the web app already hand out the new one. (#977)

### Web app

- Your machines lists every machine this app holds its own connection to, each with that machine's own state, so a machine that is away is one row saying so. Each machine has its own connection, which means the others stay usable while one is gone. (#942)
- A link to app.doriterm.com now unfurls with a preview card: the app as captured, with "Open Doriterm in your browser." (#963)
- A machine's terminal count and a space's tab count stay on one line however many digits they have: on a phone, "19" no longer breaks into "1" above "9" in the Spaces list. (#899)

### Korean input after selecting text

- Typing Hangul right after dragging across a terminal's text composes again on macOS instead of arriving one bare jamo per keystroke: the terminal's input took focus while the drag's selection was still in place, and emptying it afterwards left the input focused with no caret, which is the state the Korean input method refuses to compose in. The selection is emptied first now, and the input's caret comes back with the focus. The selection stays held and painted, and Cmd+C still copies it. (#953)

### Settings

- The terminal preview in Settings draws its sample text at the size its rows are cut for: it asked for the configured point size while the row height comes from the pixel size the terminal renders at, so every line spilled a pixel past its box at every window size. (#955)

- Settings on a phone no longer shows the agent list's Pin and More buttons drawn over its sections: nothing of the workspace kept behind Settings is drawn while it is open. (#898)
- On a phone, the Settings tab strip's arrows that page to more sections are a full 44 pt tap each. (#900)
- With Settings open as a dialog, the band over the window's buttons still moves the desktop window, even when Settings is the first screen and the workspace behind has drawn nothing yet. (#969)

### Pairing from a phone

- The pairing link a phone opens points at **https://app.doriterm.com**, the app's own host, instead of the old `doriface.omo.dev` address; a link from either host still opens the pair page while the move completes. The desktop app accepts a pair link on both hosts for the same reason. (#759)

### Choosing the phone's keys

- Settings > Keyboard puts the keys bar in your own hands: the bar itself at the top, the keys it carries with the order you set by dragging or by keyboard, and Add keys for the ones you took out. Packs (Navigation, Ctrl chords, Tmux, Coding agents) are rows you switch on, and Your keys carries your own entries — a label plus the exact bytes or chord it sends, checked against the chord grammar so a bare modifier is refused rather than sent as text. The bar belongs to the host the phone talks to, so an iPhone on a Linux machine is offered no Command key. (#770)

### The brand files are named for Doriterm

- The web app's brand art and the script that turns it into icons name the product that ships, `doriterm-*`; the files the app serves keep their paths, so nothing a browser loads changes. (#917)

### Machine mesh

- A phone or another client can join the mesh as its own member rather than as a guest of one computer, and the approval row says what that gives it: control of every machine in the mesh. Every machine has to read the new format before one may join, and a client that does not is turned away with that reason. (#942)

- A machine whose mesh line drops for a moment, as on any relay hiccup, no longer flips to offline in the web app with all its tabs: it keeps reading connected while the line comes back, and reads offline only after 75 s without it, as a laptop that went to sleep still does. (#909)

### Settings

- Settings holds machines and their membership on one screen: the computers this host reaches are listed with their own state, a machine added by hand keeps its own route, connecting a machine joins it to your mesh, and the joins that need your approval sit on the same screen; the advanced-connection settings move into This device. (#942)
- Settings is one place per question: this device, your machines, pairing, and the advanced connection sit on their own screens with the same names everywhere, so each machine shows whether this host has a session open to it now, and this device shows how it reaches the host. (#772)

### Notifications

- Notifications say why they are not arriving: the app reports when the OS refuses a notification, with the remedy, retries a subscription that failed, and says how many agents are already waiting. (#783)

### The phone

- Korean typed straight into the terminal on an iPhone, an iPad or Safari on a Mac reaches the program as the syllables you see, instead of separate letters (`한글` used to arrive as `ㅎㅏㄴㄱㅡㄹ`); the syllable you are still typing shows at the cursor until it is finished. (#960)
- The key bar's Type field shows the whole line you are writing: it takes a row of its own above the keys, wraps and grows, and every key stays in reach under it. A line you have not sent yet is still there when the keyboard closes and opens again. (#960)

### Fonts, Korean text and the terminal

- Nerd Font icons, powerline separators, box drawing, braille spinners and agent marks such as `⏺ ⎿` are drawn from fonts the app ships, so they show on an iPhone instead of empty boxes. The icon font is only downloaded the first time a terminal shows an icon. (#960)

### Website

- The doriterm.com landing page opens on the app itself, its desktop window and phone with OmO first, then shows your machines as one mesh around the relay: a machine is dialed only after its signed admit record reaches every member, and a revoked one keeps working until its revoke record lands. It says who makes it, the people behind Dori and OmO, its buttons stack evenly on phones, and its social card shows the app as captured. (#927, #947)

### The host installer

- The host installer and the command the web app prints to join a mesh fetch from the product's own repository, and the installer's messages, help text and systemd description say the product's name. (#922)

## v0.1.4 - 2026-11-06

### The product is Doriterm

- The app is **Doriterm** everywhere a name shows: the bundle and its executable, the window title, the About and Help menus, notification titles, the PWA manifest and the tab title, the sidebar, the first-run and pairing copy, the exported terminal and keybinding files, the docs, and every GitHub link. The app id, the storage directory, the local keys, the `doriface://` link scheme and the wire contract stay as they are, so an installed app keeps the computer it paired and its settings. (#739)
- Upgrading from 0.1.x: the app id and the storage folder do not move, so an update keeps the devices and settings an install already has. What changes on disk is the name: a macOS install that updates in place keeps its existing bundle folder (`/Applications/doriface.app`) and shows Doriterm in the Dock and menus, while installing the dmg fresh gives `/Applications/Doriterm.app`; the Linux deb launches as `/usr/bin/Doriterm`; the Windows installer updates the folder it recorded before. If you install the new dmg while the old one is still in /Applications, remove the old doriface.app; an in-place update does not need this. (#739)

### The hosted web app

- The hosted web app answers at **https://app.doriterm.com** (staging at https://staging.app.doriterm.com). https://doriface.omo.dev keeps serving the same build, so an installed app and links already shared keep working. (#857)

### Host install

- On macOS, running `install.sh` again over a host already installed waits for launchd to unload the old LaunchAgent before it registers the new one, instead of failing with `Bootstrap failed: 5`. (#908)

### Settings

- Settings opens as a dialog over the workspace on a wide screen: the terminals stay in view behind it and keep drawing, so a theme, density or text-size change shows on them as it is made, and Escape or a click on the dimmed backdrop returns to the focused pane (in the desktop app the strip over the window's title bar still moves the window). Appearance gains a Text size row beside theme and density. A phone keeps the full-screen sheet. (#843)

### Website

- The doriterm.com landing page shows OmO running in the hero window and the machines of a fleet as a dot matrix around the relay, and introduces the people who make it. (#911)

### Native apps

- The push bridge keeps a device's subscription when FCM answers a bare 404, and stops reading a chunked request body at its size cap. (#838)

### Documentation

- The GitHub social preview uses the landing page's Timeless card, and the design and architecture docs name what they cite correctly. (#802, #804, #866)

## v0.1.3

### This computer on the relay, and pairing from a phone

- One step installs a host on Linux or macOS: `install.sh` (a release asset) checks the download against `SHA256SUMS.txt`, installs herdr-core when `hc` is missing, registers the host as a user service that starts at login and restarts if it stops, and prints the pairing QR code, link and code — running it again upgrades in place, and `--uninstall` removes it and keeps the keys. The code waits for a host that is still starting and for the relay to register it, so the first code it prints works. (#721)
- The host the desktop app starts joins the relay, so a phone or another computer can pair with this computer by code or link and reach its terminals. (#597)
- Settings > Connections has **Pair a device**: it asks this computer's host for a fresh offer and shows its QR code, link, 8-character code, fingerprint and expiry, then the device that used it — no terminal and no CLI. (#638)
- Settings > Connections lists the devices paired with this computer and revokes one after asking: its session ends at once, its notifications stop and its key is refused, so a lost phone no longer needs a terminal on this computer. (#729)
- The web app is hosted at https://doriface.omo.dev, and the pairing QR code (in **Pair a device** and from `doriface-host pair`) opens its pair page on a phone, with the host's key ready to check. The link for another computer stays `doriface://pair#…`. (#713)
- A pair link printed with no `--web-origin` opens the desktop app, instead of a hostname the release never served. (#595)
- A plain LAN Direct address works in the desktop app: the app forwards the page's bytes and reads none of them. (#601)
- A saved Direct address carries the session with it, and the relay is its fallback. (#598)
- Settings keeps naming the host it is paired with after that host stops answering, instead of showing its 26-character id. (#600)
- A newly paired device walks through its first run: pair, start or open an agent, then see it in the agents list. Each step completes on its own, the guide can be skipped, and Settings > Device > **Getting started** shows it again. (#723)

### Answering agents from the card

- The card pinned over a waiting agent answers every prompt shape Claude Code and Codex draw, not only Allow or Deny: each of the agent's own rows with its key, its questions (one or several in a row, multi-select, a typed answer), and a plan to approve. It shows what the agent said above the question, the directory it works in, and the diff or file it touches, and a file it names opens read-only. Every answer is still checked against the live screen first. (#736)
- A notification offers its prompt's own rows: a one-question prompt's rows become the notification's actions, the No row answers from the notification, any other row opens the app and its page sends the answer, and the answer is still checked against the live screen. Several steps or a typed answer offer no rows, and a tap opens the card. (#745)

### A browser on the mesh, and the installed web app

- A browser with no account and no pairing opens the web app, follows an invite link a member sent, checks the host's fingerprint and lands on the mesh's terminals; a revisit needs no new invite. (#716)
- A mesh invite (`&m=1`) is no longer read as a device invite: the web app says it adds a machine, with the command that does, instead of reporting a link that was already used. (#716)
- The installed web app carries its own app id and language, ships a maskable icon at 192 as well as 512, and opens standalone from an iOS home screen with its own title and status bar. (#715)
- The hosted web app sends a Content Security Policy: its own scripts and the terminal's wasm, this origin and the relay, nothing else, and every deploy probes for the header. (#743)

### Machine mesh

- A machine you had already added over ssh or with a via is replaced by its mesh line under the same name, and mesh status and the Mesh panel say what kind of entry it replaced. Its open tabs and layout carry over. (#712)
- Settings > Mesh shows the mesh this computer is in instead of "Not in a mesh": the host publishes its mesh status like its own facts, and a host in no mesh writes that it is in none, so a mesh it left is never read as the current one. (#761)
- **Add a machine** is one command: the dialog asks this host for a single-use mesh offer and shows one `curl -fsSL …/install.sh | sh -s -- --join '<link>'` to run on the machine to add, which installs the host, runs it as a service and joins this host's mesh; the cores then add each other as machines, and the dialog says when it joined, with the three hand-run steps left under **Advanced**. (#831)

### The phone

- The phone terminal has a held touch, a field and a two-slot keys bar, with the input beside a scrolling key strip and a keyboard toggle that stays put. (#680, #682)
- A one-tap ^C sits after Esc in the phone key row. (#678)
- A syllable still composing is finished before a key-bar key, a chord or a paste, so the bar never eats it and never sends the syllable twice. (#718, #738)
- The phone draws its sort control only when an agent can be sorted. (#657)
- The phone's list says it is loading until the host's first list answers, instead of showing "No terminals yet" on every load. (#807)
- A held touch's menu stays open when the finger lifts, and the selection it made survives: the tap a lift would make belongs to the hold, not to the menu. (#845)
- An agent row's Pin and More are drawn on a touch screen, 24 px apart, so each takes a 44 px tap instead of waiting for a hover that never comes. (#808)

### Native apps

- A push bridge for the coming iOS and Android apps: the host's encrypted notices reach them through APNs and FCM, and the bridge never holds a key that opens one. (#717)
- An Android app around the same web build, with its notifications through the bridge and Allow and Deny on the notification itself. (#810)
- An iOS app around the same web client: a Notification Service Extension opens each notice with the app's own keys, so the text is shown without the bridge or Apple reading it. (#846)

### Spaces, tabs and the sidebar

- Ctrl+1-9 show the space at that place in the sidebar, and Cmd+Alt+] and Cmd+Alt+[ step through the spaces and wrap (Ctrl+Alt on Windows and Linux). There the tab number chords move from Ctrl+1-9 to Alt+1-9. (#626)
- A space moves up or down within its machine, by drag or from its menu, and the order is written to the shared layout document, so every device of the host reads it without a reload. (#622)
- A space's menu can close the whole space: it says how many tabs and terminals go, ends every program they run, and takes the space out on every device. (#620)
- A tab's menu hands the keyboard to the question its item opened, so a rename typed at once is kept. (#591, #632)
- Right-clicking a sidebar row opens its menu, so Rename is there without the "..." button. (#720)
- The sidebar toggle takes a click on macOS with the sidebar hidden or in a rail, a click on it is not a window drag, and the tab strip still moves the window beside it. (#646, #659, #690)

### Fonts, Korean text and the terminal

- A latched Ctrl, Alt or Cmd reads a Hangul letter as its 2-set key, and a Ctrl chord whose key is a Hangul letter sends that physical key's control byte, so ctrl+ㅊ is ^C. (#675, #714)
- A fallback Hangul face is sized to Ghostty's ideograph width, not the whole two cells. (#658)
- Wide glyphs in a terminal that opened in a tab not shown are drawn once the tab is shown. (#649)
- A press's selection is held by the terminal rather than the document, so IME composes after a drag-select. (#593)
- A resize keeps the terminal's view: a following terminal keeps following through a divider drag or the phone keyboard, a program's redraw during one is written whole instead of paced, and only a scroll of your own stops it following. (#811)
- An image pasted into a terminal, or a file dropped on one, goes to that terminal's machine — this one or an added one — and its path is pasted there, so an agent on that machine can read it; text and Ctrl+V paste as before, and **Paste image** can be bound in Settings > Keybindings. (#742)

### Connection and offline wording

- An attempt has a deadline that bounds the whole attempt and grows after each timeout, so a link that never settles cannot leave the page on "Connecting"; a direct race whose host stalls falls back to the relay. (#719, #740)
- A relay that never answers the upgrade fails at its bound instead of holding the connect open. (#631)
- The page waking runs a reconnect at once, and a link that keeps dropping keeps backing off. (#654)
- A connection that answered no hello still opens, so a name never fails a session. (#633)
- A layout write whose link drops under it says so plainly, never the closed link's raw cause. (#724)
- Coming back from Settings keeps your terminals running instead of replaying their history. (#607)
- Moving this device to another host in Settings moves its notifications with it: the host it leaves drops the subscription and the new host gets it. (#627)
- A page that comes back — a tab shown again, a page restored from the back/forward cache, the network returning — while its link still looks open asks the host once, and a link that does not answer within 10 seconds is dropped and reconnected at once instead of leaving the terminal frozen until the 45-second heartbeat gives up; a link that answers, even with a refusal, is left alone. (#775)
- A pane in a tab that is not on screen no longer re-attaches and pulls its 2,000-line scrollback over the link, so the pane in front of you and your typing do not compete with a replay nobody sees; it attaches when the tab is shown. (#731)

### A core this client cannot use

- A core the client cannot use fails for good instead of being retried forever, and says which side to update from one shared version floor; a core build missing a method the workspace calls says so at the handshake. (#662, #686, #689, #697)

### Done, idle and errors

- An agent that finished while its pane was not on screen keeps its dot, its row under **Done** and its space's mark until this screen shows that pane; another device that never showed it still says Done. (#628)
- A render error shows a crash screen or a region notice with Try again, never a blank or bare screen. (#660)

### Linux

- The AppImage carries its own FUSE runtime, so stock Ubuntu 24.04 opens it without installing FUSE 2 first. (#629)

### Website

- doriterm.com has a landing page: "Your devices. One terminal.", the app shown live from its own components, pairing by QR or code, the mesh, and the relay as a ciphertext-only pipe, each as an animation that stops under reduced motion, in dark and light, with OmO as the agent shown first. (#735, #880)

### Reliability

- A launch still opening when the host stops is ended, so its core cannot outlive the host. (#599)
- The host reads one typed plan document that is open unless it names a limit or a feature, and a document that cannot be read as one stops the host instead of reading as an open plan. (#606)
- Many test, CI and documentation fixes, so problems are caught before a release instead of after. The phone keys bar's keys, packs and custom keys are now a stored model, and a modifier held in the bar now covers Home, End, Page Up, Page Down, Delete and F1 to F12 as well as the arrows, so a keyboard attached to a phone carries the modifier too. (#605, #608, #613, #617, #624, #681, #683, #685, #687, #695, #711, #725, #741, #762, #763, #765, #784, #785, #788, #815, #826, #828, #847, #863, #872, #876, #885)

## v0.1.2 - 2026-11-06

### Tabs and spaces

- Tabs belong to a space, as in herdr-app: the tab bar shows the selected space's tabs, each space remembers the tab it showed, and the tab order is the same on every device. A new tab opens right after the one you are on. (#466)
- Rename a space from its menu, the command palette or a double-click; the new name shows on every device. (#416)
- Closing a tab or pane ends its program, and asks first only when the program is still busy; a close that needs no question shows none. (#426, #534)
- A tab follows its machine through a rename. (#495)
- A tab moved while its machine is being renamed stays visible: its layout follows the machine to the new name. (#589)
- A double-click on the tab after the selected one renames it instead of closing it. (#573)

### Sidebar and titlebar

- One sidebar toggle, placed after the macOS window buttons, and a titlebar laid out like herdr-app's. (#445)
- Agents sit at the bottom of the sidebar with a split you can drag, and two spaces with the same name show as separate rows. (#421)
- A machine's header keeps its name ahead of its state, and its buttons have tap areas that don't overlap. (#504)
- The machine header is labelled with the machine's name and state. (#579)
- The desktop app waits for your saved tabs before showing "No terminal open", and a terminal that is still opening says so. (#489)
- Native notifications in the desktop app, using the same triggers and settings as web push. (#412)

### Fonts, Korean text and the terminal

- Terminal text matches Ghostty's metrics, and wide Hangul fits its cells. (#430)
- Korean wraps between words, and a row's icon lines up with its first line. (#487)
- Copied text drops trailing spaces and blank rows, as Ghostty does; Ctrl+Shift+V and Shift+Insert paste; a double- or triple-click selection keeps the keyboard in the terminal. (#528, #532, #530)
- The Ghostty `theme` key accepts any theme in Appearance, by name or id. (#533)
- The import dialogs' line numbers are readable in both themes. (#484)
- On the phone, a long terminal title gets a second line instead of being cut. (#485)

### Connection and offline wording

- Offline, the status bar says the app reconnects when the network is back and offers Try again, and no machine shows as connected while you are offline. (#493)
- Settings explains in words why a host can't be reached; the raw error code is under Details. (#486)
- Coming back from Settings keeps your sessions and reconnects at once. (#456)
- Reload to update now always lands on the new version. (#539)
- There is no Direct address field any more; the relay is shown without an edit field. (#460)
- A machine list that cannot be read says so plainly, with the error under Details, instead of a raw error beside the connection notice. (#552)

### Desktop local host and pairing by code

- If the desktop app's local host has stopped, it is started again before reconnecting. (#525)
- Pairing by code works in the desktop app's release build. (#544)
- The token for this computer's host is only ever sent to this computer. (#463)

### Windows

- The app's state lock no longer trips over a state folder that Windows is still deleting. (#524)
- On Windows arm64, the state lock reads why a file could not be opened from Windows' own status, so a worker no longer dies on a failed open that reports no error. (#578)
- Both Windows installers, x64 and arm64, are now installed and started on a clean machine before each release is published. (#451)
- Windows builds are still not code signed, so SmartScreen warns on first run; see Code signing below.

### Reliability

- A terminal on a link that just dropped no longer throws an error into the page. (#465)
- A stopped host never restarts its terminal core behind your back. (#455)
- Relayed sessions are faster on bulk output and handle split frames correctly. (#517)
- A terminal that floods output no longer slows the app: output is drawn at most once a frame, flow control holds the program back until it is drawn, and hidden panes draw nothing. (#586)
- Ending a terminal reaches the host even when the page closes right after you confirm. (#582)
- A host in a large mesh acknowledges its own changes without re-reading the whole mesh each time. (#577)
- The desktop app's content security policy stays strict while scroll areas hide their native scrollbars. (#520)
- The app starts and keeps working when the browser refuses storage, as private windows and blocked site data do. (#550, #554)
- On phones, the app, its header, its status bar and its sheets keep clear of the notch, the rounded corners and the home indicator on every side. (#561, #565)
- An older browser gets an Update your browser screen instead of a page that does not work. (#563)
- Many test and CI fixes, so problems are caught before a release instead of after. (#444, #450, #453, #457, #467, #471, #490, #491, #492, #494, #498, #501, #505, #506, #507, #508, #511, #513, #514, #519, #523, #531, #536, #538, #541, #543, #546, #549, #558, #564, #569, #571, #574, #575, #585, #588)

## v0.1.1 - 2026-11-05

### Signed macOS app and Windows

- The macOS app is signed with a Developer ID certificate and notarized by Apple, and the dmg is stapled, so it opens without a Gatekeeper warning. (#382)
- On Windows, the host keeps its keys and private state readable only by you, and it refuses a herdr-core older than 0.1.17. (#433)
- The app installs herdr-core for you when it is missing or too old: a verified download, installed for your user only. (#417)
- Release builds connect only to the production relay. (#411)

### Panes, spaces and the terminal

- Drag a pane by its header to move it within its tab, as in herdr-app, or swap panes from the keyboard. (#442)
- A space row shows its branch, ahead or behind, uncommitted changes or a detached head, only when one of them is unusual. (#380)
- Cmd/Ctrl + and - and 0 size the terminal text instead of zooming the whole window. (#413)
- A selection covers whole cells and stays contiguous across wide characters. (#437)
- Keys you type while a terminal opens on its own are kept, and a terminal that answers after you moved on no longer takes the keyboard. (#414, #375)
- A terminal started again with Try again gets its focus back. (#386)
- The sidebar list and the tab strip show no classic scrollbars while their content fits. (#374)
- The browser's theme colour follows the theme you are looking at. (#371)

### Updates and Settings

- An update that is ready lights a dot on Settings, and Settings restarts or reloads into it; the phone's Settings gear shows the dot too. (#394, #425)
- Voice input says what dictation does and where its microphone is, and why it cannot listen when it cannot. (#398)

### Hosts and the mesh

- Stopping a host ends the handshakes in flight instead of waiting for them to time out. (#438)
- A link opened while its device is being revoked is closed. (#439)
- Re-pairing a host compares and saves it in one step, so two pairings at once cannot mix. (#396)
- Adding a machine reserves both of its relay connections together. (#373)
- Many test fixes, so problems are caught before a release instead of after. (#363, #370, #377, #378, #399, #400, #405, #407, #423, #428, #431, #432, #434, #436, #443)

## v0.1.0 - 2026-11-05

The first release: an end-to-end encrypted web, PWA and desktop face for herdr-core.

- The desktop app for macOS, Windows and Linux starts a host and herdr-core on your computer and shows its terminals; the same client runs in a browser and installs as a PWA.
- Every herdr-core method works unchanged: the host passes herdr-core's own protocol straight through.
- Terminals render with libghostty, built from Ghostty v1.4.0.
- Traffic between your devices and a host is end-to-end encrypted with Noise and carried by a public relay that only ever sees ciphertext.
- Pair a device with an 8-character code or a one-tap link, and add other machines through the relay with `hc machine add --via 'doriface-host connect <host>'`, with no ssh and no open port.
- Everything up to and including #367.
