# Getting started

From nothing to an agent on your computer that you can reach from your phone. Everything here is public: a release
download, the hosted relay at `relay-doriface.omo.dev` and the hosted web app at https://app.doriterm.com. No account,
no token and no server of your own.

Each release runs the steps in sections 2 and 3 against its own Linux AppImage before it is published: the release smoke
starts the app, opens **Pair a device**, opens what the QR code holds in a fresh browser, pairs through the hosted relay
and types into a terminal on that computer (`apps/desktop/e2e/hosted-relay-pair.e2e.ts`). The `From zero` workflow runs
the same check after every merge to `dev` and once a day.

## 1. Install the desktop app

Download the build for your computer from [get.doriterm.com](https://get.doriterm.com), which always answers with the
current release, and check it against [`SHA256SUMS.txt`](https://get.doriterm.com/dl/SHA256SUMS.txt).

| Computer              | Download                                                                                                                                                                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS (Apple silicon) | [Doriterm for Apple silicon](https://get.doriterm.com/dl/mac-arm64.dmg)                                                                                                                                                                            |
| macOS (Intel)         | [Doriterm for Intel](https://get.doriterm.com/dl/mac-x64.dmg)                                                                                                                                                                                      |
| Windows (x64, arm64)  | [x64 installer](https://get.doriterm.com/dl/win-x64.exe), [arm64 installer](https://get.doriterm.com/dl/win-arm64.exe)                                                                                                                             |
| Linux (x64, arm64)    | [x64 AppImage](https://get.doriterm.com/dl/linux-x64.AppImage), [arm64 AppImage](https://get.doriterm.com/dl/linux-arm64.AppImage), [x64 deb](https://get.doriterm.com/dl/linux-x64.deb), [arm64 deb](https://get.doriterm.com/dl/linux-arm64.deb) |

macOS: from v0.1.1 the app is signed and notarized, so it opens like any other app. Windows: the installer is not code
signed yet, so SmartScreen warns about an unknown publisher; choose **More info**, then **Run anyway**.

## 2. Use this computer

Open the app and choose **Use this computer**. The app starts its host and herdr-core (`hc`) on this computer; when
herdr-core is missing, it installs it first, for your user only, and shows the steps; when it is too old, it offers **Install herdr-core**. The workspace opens with **New tab**.

## 3. Pair your phone

1. In the app, open **Settings > Machines** and, under **From a terminal**, choose **Pair a device**. It shows a QR
   code, an 8-character code, this computer's key and how long the offer lasts.
2. Scan the QR code with the phone's camera. It opens the pair page of the hosted web app, https://app.doriterm.com.
   No camera at hand: open https://app.doriterm.com/pair on the phone and type the code.
3. On a first visit the phone first asks what Doriterm may share (**Diagnostics and usage analytics**); nothing is sent
   until you choose, and **Decline all** shares nothing. Then the phone shows the host's key. Compare its groups with the ones under **This computer's key** in the app and choose
   **They match**. The phone then shows six digits: type them in the app's dialog and choose **Let it in**. The dialog then
   says **Paired with** your phone.

Traffic between the phone and this computer is end-to-end encrypted; the relay only carries ciphertext. On the phone,
add the page to the home screen to use it as an app.

## 4. Open an agent

On the phone, choose **Open terminals**, then **New tab**. The terminal runs on your computer: start your agent in it
the way you would at the computer, for example `claude` or `codex`. Agents running on that computer are listed under
**Agents**, and a prompt that waits for you shows as a card you can answer from the phone.

## When something does not work

- **Pair a device** says the host did not answer: choose **Try again**. The app restarts its host when it stops.
- The phone shows six digits and waits: type them in the app's dialog and choose **Let it in**. With the dialog closed, the
  question stands over the workspace and in **Settings > Machines**.
- The phone says the offer expired: the app's offer lasts 2 minutes. Choose **Try again** in the app's dialog (or **New code**
  while the old one is still showing) and scan the new QR code.
- Another computer, rather than a phone: open the `doriface://pair#…` link from **Pairing link** on that computer, where
  the desktop app takes it.

Building from source instead: see [CONTRIBUTING.md, "From zero"](../CONTRIBUTING.md#from-zero).
