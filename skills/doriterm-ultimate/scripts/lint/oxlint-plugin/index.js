import noEmDashCopy from "./no-em-dash-copy.js";
import noProcessStart from "./no-process-start.js";
import requireSuppressionReason from "./require-suppression-reason.js";
import { noTmpPath, noUnregisteredDetach } from "./test-hygiene.js";

export default {
  meta: { name: "programming" },
  rules: {
    "no-em-dash-copy": noEmDashCopy,
    "no-process-start": noProcessStart,
    "require-suppression-reason": requireSuppressionReason,
    "no-tmp-path": noTmpPath,
    "no-unregistered-detach": noUnregisteredDetach,
  },
};
