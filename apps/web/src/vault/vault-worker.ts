/// <reference lib="webworker" />
// The browser's vault keyholder: the device key and every tier key it opens live only in this worker. The page asks it
// to open, seal and wrap; it never sends a key back. In the iOS and Android apps the page starts it with the device key.
import { deviceStore } from "../storage/idb.ts";
import { serveVault } from "./vault-key.ts";

serveVault(self, deviceStore, self.crypto.subtle);
