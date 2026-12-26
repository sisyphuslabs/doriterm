import type { CapacitorConfig } from "@capacitor/cli";

/** The iOS and Android apps load the web build unchanged (#704); only push and the shell around it are native. */
const config: CapacitorConfig = {
  appId: "dev.omo.doriface",
  appName: "Doriterm",
  webDir: "../web/dist",
  // A debug build would print each plugin call and its answer to the phone's log, and DorifaceKeys carries keys (#707).
  loggingBehavior: "none",
  android: { allowMixedContent: false },
  ios: { contentInset: "never" },
};

export default config;
