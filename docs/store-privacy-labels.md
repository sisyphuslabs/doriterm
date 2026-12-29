# Store privacy labels (apps/mobile)

What to declare for the iOS and Android apps in App Store Connect (App Privacy) and the Play Console (Data safety). The
source of every answer is [telemetry-and-privacy.md](telemetry-and-privacy.md); when that changes, re-check this list and
the store forms in the same pull request.

Terminal content, keystrokes, commands and files are end-to-end encrypted between your devices and are never readable by
us, so they are not "collected" in either store's sense and are not declared. The crash reports' random id is collected
only after a separate yes, per app part, and is not linked to usage analytics.

## Apple App Privacy

Data used to track you: **none**. Data linked to you: **none** (no accounts; the analytics identity is a hash of a random
install id that is not tied to a person).

Data not linked to you:

| Apple category | Data type             | Purpose           | Optional | Source                       |
| -------------- | --------------------- | ----------------- | -------- | ---------------------------- |
| Usage Data     | Product Interaction   | Analytics         | yes      | usage analytics events       |
| Diagnostics    | Crash Data            | App Functionality | yes      | crash reports                |
| Diagnostics    | Other Diagnostic Data | Analytics         | yes      | session and pairing outcomes |
| Identifiers    | Device ID             | Analytics         | yes      | `omo.install.hash`           |
| Identifiers    | Device ID             | App Functionality | yes      | the crash reports' random id |

Push tokens are used only to deliver the notices the user turns on and are not stored; Apple does not require them to be
declared when used solely for delivery.

## Google Play Data safety

- Data collected: yes. Data shared with third parties: no (processors acting for us are not sharing under Play's
  definition). Encrypted in transit: yes. Users can request deletion: yes (Settings > Privacy > Delete my telemetry
  data).

| Play category            | Data type           | Collected | Optional | Purpose           |
| ------------------------ | ------------------- | --------- | -------- | ----------------- |
| App activity             | App interactions    | yes       | yes      | Analytics         |
| App info and performance | Crash logs          | yes       | yes      | App functionality |
| App info and performance | Diagnostics         | yes       | yes      | Analytics         |
| Device or other IDs      | Device or other IDs | yes       | yes      | Analytics         |
| Device or other IDs      | Device or other IDs | yes       | yes      | App functionality |

Every row is processed ephemerally: no. Every row is required: no; all are off until the first-run choice.

## Checklist before a store submission

- [ ] The rows above match the fields in [telemetry-and-privacy.md](telemetry-and-privacy.md).
- [ ] The privacy policy URL in both stores is `https://terminal.dori.bot/privacy/` and answers 200.
- [ ] A new event, attribute or SDK in the mobile build has a row here and in the store forms.
