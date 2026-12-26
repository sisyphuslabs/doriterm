// A TLA-ts stand-in that fails while it loads, as a broken install does (tests/ci/review-evidence.test.ts).
import { appendFileSync } from "node:fs";

appendFileSync(process.env.FAKE_TLA_LOG ?? "", `import ${process.pid}\n`);
throw new Error("fake TLA-ts failed to load");
