# @doriface/mobile

The iOS and Android apps (#199, #704): a Capacitor shell around the same `apps/web` build. The Noise/relay client, mesh pairing and the libghostty renderer run unchanged in the platform web view; only push and the shell around it are native.

## Android

```sh
bun install
bun run --cwd apps/mobile sync:android      # builds apps/web and copies it into android/
cd apps/mobile/android && ./gradlew assembleDebug testDebugUnitTest
```

Needs JDK 21 and an Android SDK with platform 36 (`ANDROID_HOME`). The debug APK is `android/app/build/outputs/apk/debug/app-debug.apk`.

Push (#705): the app registers with FCM, makes its own P-256 key and auth secret (sealed under an Android Keystore key), and subscribes on the host with an endpoint on the push bridge (`apps/push-bridge`). `NoticeMessagingService` opens each notice with those keys (`WebPushDecrypt`, RFC 8291) and shows the same fixed text the web app shows; a permission notice carries Allow and Deny, which open the app on the pane, where the page answers once it is visible.

A build without a Firebase project (`android/app/google-services.json`, an owner step) runs everything except push registration: Settings > Notifications says so. Debug builds carry `DebugNoticeReceiver`, which feeds a bridge payload to the same open-and-show path, so an emulator can show a real notice without FCM.

Identity keys (#707): `DorifaceKeys` keeps the page's keys out of the WebView's storage. They are sealed under one data key, and an Android Keystore key opens that one after the phone's own prompt, asked once as the app opens. From Android 11 the prompt takes a strong biometric or the passcode and allows one use of the Keystore key. On Android 7 to 10 the system's screen lock page is confirmed first, and the Keystore key then works for 30 seconds. A phone without a screen lock keeps the keys in the Keystore without a prompt, and moves to the lock the next time the app opens after one is set. Android destroys the Keystore key when the screen lock is removed, so the phone then has to pair again.

## iOS

```sh
bun run --cwd apps/mobile sync:ios
cd apps/mobile/ios/App && xcodebuild -project App.xcodeproj -scheme App -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO build
```

Needs Xcode 16 on macOS. The app target registers `DorifaceKeys`, `DorifacePush` and `DorifaceShell` (`MainViewController`); `AppDelegate` hands the APNs token to the plugin and a tapped notice (or its Allow or Deny) to the page. The `NoticeService` extension opens each notice the bridge forwards (`p` in the APNs payload) with the app's keys, which `NoticeKeys` keeps in a Keychain group the two targets share, and replaces APNs' fixed alert with the notice's own text. `Shared/` holds the decryption and the notice parser both targets compile.

Identity keys (#707): `DorifaceKeys` keeps the page's keys in one Keychain item, on this device only and in the app's own access group, which the notice extension cannot read. Face ID, Touch ID or the passcode opens it, asked once as the app opens. A phone without a passcode keeps the item without a prompt, and moves to the lock the next time the app opens after one is set. iOS deletes the locked item when the passcode is removed, so the phone then has to pair again.

A real APNs delivery needs the Apple Developer team, the app's bundle ids with Push Notifications and the shared Keychain group, and the APNs key on the bridge (owner steps, #708).
