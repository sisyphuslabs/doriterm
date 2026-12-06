// The open U4 findings (#3459): every rule a row still breaks, with its source and measure. row-hover-audit.e2e.ts
// marks a case fixme only for a violation listed here, and fails on any other. An entry leaves once its fix lands, so
// the gate holds that row from then on; the list the audit started from is in #3510.
import type { Rule } from "./row-feel.ts";

export const KNOWN: Readonly<Record<string, Partial<Record<Rule, { readonly why: string }>>>> = {};
