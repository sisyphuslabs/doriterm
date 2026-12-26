import { connect } from "node:net";

connect(process.env.FAKE_TLA_HOLDERS).on("close", () => process.exit(0));
