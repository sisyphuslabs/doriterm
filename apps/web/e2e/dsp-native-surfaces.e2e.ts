import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const frame = (seq: number, ops: string): string => `printf '\\033_dsp;f;{"sf":"s1","s":${seq},"ops":${ops}}\\033\\\\'`;

/** Waits for a key without taking what the terminal sends back for the program's own queries as that key. */
const WAIT_FOR = `wait_for() { while IFS= read -rsn1 c; do [ "$c" = "$1" ] && return; done; }`;

/** A program that asks for DSP and says whether the terminal answered its hello. */
const REPORTS_ANSWERS = [
  "stty -echo -icanon min 1",
  HELLO,
  "echo asked",
  `buf=; while IFS= read -rsn1 c; do [ "$c" = Q ] && break; buf="$buf$c"; done`,
  `case "$buf" in *'dsp;r;'*doriterm*) echo hello-answered;; *$'\\033'\\[\\?*) echo no-hello;; *) echo nothing;; esac`,
];

/** A program that opens an inline session surface, changes it when told to, and closes it when told again. */
const DRAWS_A_SURFACE = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"ask","k":"col","p":{"chatPart":"prompt"},"c":[{"id":"hi","k":"text","p":{"text":"Hello native"}}]},{"id":"ans","k":"col","p":{"chatPart":"reply"},"c":[{"id":"ans.t","k":"md","p":{"text":"Plain reply"}}]}]}]]`,
  ),
  `wait_for A`,
  frame(2, `[["text","hi","append"," again"]]`),
  `wait_for B`,
  `printf '\\033_dsp;x;{"id":"s1","keep":true}\\033\\\\'`,
  `echo closed`,
  `wait_for C`,
];

/** A program that opens a surface, then announces itself with `adopt` once a second and sends it all again when told `gone`. */
const ANNOUNCES_ITSELF = [
  "stty -echo -icanon min 1",
  HELLO,
  `publish() { printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'; ${frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"ask","k":"col","p":{"chatPart":"prompt"},"c":[{"id":"hi","k":"text","p":{"text":"Hello native"}}]}]}]]`,
  )}; }`,
  "publish",
  `buf=; while true; do if IFS= read -rsn1 -t 1 c; then buf="$buf$c"; [ "\${#buf}" -gt 400 ] && buf="\${buf:200}"; case "$buf" in *'"gone"'*) publish; buf=;; esac; else printf '\\033_dsp;o;{"id":"s1","adopt":true}\\033\\\\'; fi; done`,
];

/** A program that draws a form, a clickable line and a tool, and says which events it heard back. */
const HEARS_THE_POINTER = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"form","k":"el","p":{"tag":"form"},"c":[{"id":"r.s","k":"el","p":{"tag":"input","type":"radio","name":"size","value":"s"}},{"id":"r.l","k":"el","p":{"tag":"input","type":"radio","name":"size","value":"l"}},{"id":"cb","k":"el","p":{"tag":"input","type":"checkbox","name":"notify","checked":true}},{"id":"go","k":"button","p":{"text":"Go","actions":{"click":"submit"}}}]},{"id":"log","k":"text","p":{"text":"build.log","actions":{"click":"open-log=now"}}},{"id":"t","k":"tool","p":{"title":"fold-me","status":"done"},"c":[{"id":"t.o","k":"ansi","p":{"text":"output"}}]}]}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do buf="$buf$c"; [ "\${#buf}" -gt 600 ] && buf="\${buf:300}"; case "$buf" in *'"ev":"change"'*'"name":"size"'*'"value":"l"'*'"checked":true'*) echo change-ok; buf=;; *'"act":"submit"'*'"size":"l"'*'"notify":true'*) echo form-ok; buf=;; *'"act":"open-log"'*'"value":"now"'*) echo action-ok; buf=;; *'"ev":"toggle"'*'"id":"t"'*'"collapsed":true'*) echo toggle-ok; buf=;; esac; done`,
];

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_ID = createHash("sha256").update(Buffer.from(PNG, "base64")).digest("hex");

/** A program that draws an image whose blob it sends only when told to. */
const SENDS_AN_IMAGE_LATE = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"pic","k":"image","p":{"blob":"${PNG_ID}","alt":"red dot"}}]}]]`,
  ),
  "wait_for K",
  `printf '\\033_dsp;b;mime=image/png;${PNG}\\033\\\\'`,
  "wait_for Z",
];

/** A program that opens a flow surface on four rows it reserves between two lines of output, then prints more. */
const DRAWS_A_FLOW = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  "echo BEFORE",
  `printf '\\033_dsp;o;{"id":"f1","mode":"flow","rows":4}\\033\\\\'`,
  `printf '\\033_dsp;f;{"sf":"f1","s":1,"ops":[["add","main","f1",null,{"id":"main","k":"col","c":[{"id":"t","k":"text","p":{"text":"Flow card"}}]}]]}\\033\\\\'`,
  "printf '\\n\\n\\n\\n'",
  "echo AFTER",
  "wait_for K",
  "printf 'one\\ntwo\\n'",
  "wait_for Z",
];

/** Another program's document: a card, a key/value list, stats, a table, a tree, a diff and the small kinds. */
const DRAWS_THE_VOCABULARY = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"c","k":"card","p":{"head":"Build","meta":"12s","status":"done"},"c":[{"id":"kv","k":"kv","p":{"items":[{"k":"branch","v":"main"},{"k":"commit","v":"abc123"}]}}]},{"id":"st","k":"stats","p":{"items":[{"label":"Errors","value":"0.4%%","sub":"last 15 min"}]}},{"id":"tb","k":"table","p":{"selectable":true,"cols":[{"id":"n","head":"Name"},{"id":"s","head":"Size","align":"end"}],"rows":[{"id":"r1","cells":{"n":"Cargo.toml","s":"2.1K"}},{"id":"r2","cells":{"n":"README.md","s":"14K"}}]}},{"id":"tr","k":"tree","p":{"nodes":[{"id":"src","label":"src","children":[{"id":"main","label":"main.rs"}]}]}},{"id":"pg","k":"progress","p":{"value":0.5,"label":"half way"}},{"id":"df","k":"diff","p":{"text":"+added line"}},{"id":"bd","k":"badge","p":{"text":"stable","tone":"success"}},{"id":"kb","k":"kbd","p":{"keys":["Ctrl","K"]}},{"id":"sc","k":"section","p":{"head":"Details","collapsible":true},"c":[{"id":"sct","k":"text","p":{"text":"inside section"}}]}]}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do buf="$buf$c"; [ "\${#buf}" -gt 600 ] && buf="\${buf:300}"; case "$buf" in *'"ev":"select"'*'"item":"r2"'*) echo select-ok; buf=;; *'"ev":"toggle"'*'"key":"src"'*'"collapsed":false'*) echo tree-ok; buf=;; esac; done`,
];

/** A document of tabs, a list, an icon and a table that picks several rows, sorts and draws sparks and meters. */
const DRAWS_TABS_LISTS_AND_A_TABLE = [
  "stty -echo -icanon min 1",
  HELLO,
  'printf \'\\033_dsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\\'',
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[
      {"id":"tb1","k":"tabs","p":{"active":"files","items":[{"id":"files","label":"Files"},{"id":"commits","label":"Commits","badge":"3"}]}},
      {"id":"ls","k":"list","c":[{"id":"i1","k":"item","p":{"label":"alpha","icon":"folder"}},{"id":"i2","k":"item","p":{"label":"beta","detail":"second"}}]},
      {"id":"ic","k":"icon","p":{"name":"check","aria":"done icon"}},
      {"id":"tt","k":"table","p":{"multi":true,"cols":[{"id":"n","head":"Name","sortable":true},{"id":"t","head":"Trend"},{"id":"u","head":"Use"}],"rows":[
        {"id":"r1","cells":{"n":"api","t":{"spark":{"values":[1,3,2,5]}},"u":{"meter":{"value":0.5}}}},
        {"id":"r-locked","cells":{"n":"billing"},"disabled":true},
        {"id":"r2","cells":{"n":"web","t":{"spark":{"values":[4,2,3,1]}},"u":{"meter":{"parts":[{"value":0.2,"token":"success","label":"used"}]}}}},
        {"id":"r3","cells":{"n":"worker"}}
      ],"bar":[{"act":"restart","text":"Restart"}]}}
    ]}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do
    buf="$buf$c"
    case "$buf" in *$'\\033\\\\') ;; *) continue;; esac
    case "$buf" in
      *'"ev":"select"'*'"item":"commits"'*) echo tab-ok;;
      *'"ev":"select"'*'"item":"i2"'*) echo list-ok;;
      *'"act":"sort"'*'"col":"n"'*) echo sort-ok;;
      *'"ev":"change"'*'"value":["r-locked"]'*) echo locked-row-picked;;
      *'"ev":"change"'*'"value":["r1","r2","r3"]'*) echo select-all-ok;;
      *'"ev":"change"'*'"value":[]'*) echo picks-cleared;;
      *'"ev":"change"'*'"value":["r1","r2"]'*) echo picks-ok;;
      *'"act":"restart"'*'"value":["r1","r2"]'*) echo bar-ok;;
    esac
    buf=
  done`,
];

const DRAWS_LAYOUT_AND_MOTION = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[
      {"id":"split","k":"split","p":{"variant":"gutter"},"c":[{"id":"left","k":"text","p":{"text":"left-pane"}},{"id":"right","k":"text","p":{"text":"right-pane"}}]},
      {"id":"scroll","k":"scroll","p":{"max":{"h":"3lines"},"stick":"end","pinned":false,"bar":"always","gap":"sm"},"c":[
        {"id":"line-1","k":"text","p":{"text":"scroll-line-1"}},{"id":"line-2","k":"text","p":{"text":"scroll-line-2"}},
        {"id":"line-3","k":"text","p":{"text":"scroll-line-3"}},{"id":"line-4","k":"text","p":{"text":"scroll-line-4"}},
        {"id":"line-5","k":"text","p":{"text":"scroll-line-5"}}
      ]},
      {"id":"empty","k":"empty","p":{"title":"nothing here","variant":"inline","frame":true}},
      {"id":"shimmer","k":"shimmer","p":{"text":"Deploying updates"}},
      {"id":"skeleton","k":"skeleton","p":{"aria":"Loading results","lines":3}},
      {"id":"elapsed","k":"elapsed","p":{"stopped":12300}},
      {"id":"meter","k":"meter","p":{"value":0.42,"label":"42%%","size":"md"}}
    ]}]]`,
  ),
  "echo layout-ok",
  "wait_for Z",
];

const DRAWS_TABLE_PRIORITY = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[{"id":"services","k":"table","p":{
      "cols":[{"id":"name","head":"Service","grow":1,"priority":3,"truncate":"middle"},{"id":"notes","head":"Notes","priority":0},{"id":"state","head":"State","priority":2}],
      "rows":[{"id":"r1","menu":["restart"],"cells":{
        "name":"release-gateway-production-south-america-primary-blue-replica-rollout-canary-deployment-final",
        "state":"Running",
        "notes":"Scheduled for a rolling restart after the current deploy"
      }}]
    }}]}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do buf="$buf$c"; [ "\${#buf}" -gt 600 ] && buf="\${buf:300}"; case "$buf" in *'"ev":"action"'*'"act":"restart"'*'"item":"r1"'*) echo menu-ok; break;; esac; done`,
  "wait_for Z",
];

const DRAWS_INPUTS_AND_NAVIGATION = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[
      {"id":"form","k":"card","p":{"head":"Input controls"},"c":[
        {"id":"notify","k":"switch","p":{"label":"Notifications","hint":"Show deployment updates","on":false}},
        {"id":"opacity","k":"slider","p":{"label":"Opacity","min":0,"max":100,"value":25,"unit":"%%"}},
        {"id":"size","k":"select","p":{"label":"Size","value":"a","options":["a","b","c"]}},
        {"id":"history","k":"buttons","p":{"label":"History"},"c":[
          {"id":"undo","k":"button","p":{"text":"Undo","actions":{"click":"undo"}}},
          {"id":"redo","k":"button","p":{"text":"Redo","actions":{"click":"redo"}}}
        ]},
        {"id":"field","k":"field","p":{"label":"Filter","hint":"Filter deployment results"},"c":[
          {"id":"filter","k":"input","p":{"text":"abc","aria":"Query","clear":true,"stepper":true}}
        ]}
      ]},
      {"id":"navigation","k":"card","p":{"head":"Navigation"},"c":[
        {"id":"files","k":"menu","p":{"text":"File actions","caret":true,"items":[{"id":"open-file","label":"Open file","icon":"folder"}]}},
        {"id":"sections","k":"nav","p":{"active":"overview","items":[{"id":"overview","label":"Overview"},{"id":"deploys","label":"Deploys"}]}},
        {"id":"location","k":"breadcrumb","p":{"items":[{"id":"workspace","label":"Workspace","icon":"folder"},{"id":"release","label":"Release"}]}},
        {"id":"results","k":"pager","p":{"variant":"pages","pages":5,"page":1}}
      ]}
    ]}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do
    buf="$buf$c"
    case "$buf" in *$'\\033\\\\') ;; *) continue;; esac
    case "$buf" in
      *'dsp;e;{"ev":"change","id":"notify","value":true,"sf":"s1"}'*) echo switch-on-ok;;
      *'dsp;e;{"ev":"change","id":"opacity","value":'[0-9]*',"sf":"s1"}'*) echo slider-number-ok;;
      *'dsp;e;{"ev":"change","id":"size","value":"b","sf":"s1"}'*) echo select-b-ok;;
      *'dsp;e;{"ev":"action","id":"undo","act":"undo","sf":"s1"}'*) echo buttons-undo-ok;;
      *'dsp;e;{"ev":"action","id":"filter","act":"clear","sf":"s1"}'*) echo input-clear-ok;;
      *'dsp;e;{"ev":"action","id":"filter","act":"inc","sf":"s1"}'*) echo input-inc-ok;;
      *'dsp;e;{"ev":"action","id":"files","act":"open-file","sf":"s1"}'*) echo menu-open-file-ok;;
      *'dsp;e;{"ev":"select","id":"sections","item":"deploys","sf":"s1"}'*) echo nav-deploys-ok;;
      *'dsp;e;{"ev":"select","id":"location","item":"workspace","sf":"s1"}'*) echo breadcrumb-workspace-ok;;
      *'dsp;e;{"ev":"change","id":"results","value":2,"sf":"s1"}'*) echo pager-next-ok; break;;
    esac
    buf=
  done`,
  "wait_for Z",
];

const DRAWS_DISABLED_AND_EMPTY_INPUTS = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[
      {"id":"locked-switch","k":"switch","p":{"label":"Locked switch","disabled":true,"actions":{"click":"oops"}}},
      {"id":"locked-select","k":"select","p":{"label":"Locked select","options":["a","b"],"disabled":"Read only"}},
      {"id":"locked-buttons","k":"buttons","p":{"label":"Locked actions"},"c":[
        {"id":"locked-button","k":"button","p":{"text":"Locked undo","actions":{"click":"undo"},"disabled":"Nothing to undo"}},
        {"id":"busy-button","k":"button","p":{"text":"Saving","busy":true,"actions":{"click":"oops-busy"}}},
        {"id":"icon-button","k":"button","p":{"icon":"check","title":"Options","actions":{"click":"options"}}}
      ]},
      {"id":"locked-menu","k":"menu","p":{"text":"Locked menu","items":[{"id":"locked-row","label":"Locked row","disabled":true}]}},
      {"id":"empty-select","k":"select","p":{"label":"Empty select","options":[]}},
      {"id":"freeze","k":"slider","p":{"label":"Freeze","value":10,"input":true,"unit":"%%"}},
      {"id":"clamped-pager","k":"pager","p":{"variant":"pages","page":99,"pages":5}},
      {"id":"loading-pager","k":"pager","p":{"variant":"more","page":1,"pages":5,"loading":true,"aria":"Load more"}},
      {"id":"ready-switch","k":"switch","p":{"label":"Enabled switch"}}
    ]}]]`,
  ),
  `buf=; menu=initial; empty=initial; frozen=; while IFS= read -rsn1 c; do
    buf="$buf$c"
    case "$buf" in *$'\\033\\\\') ;; *) continue;; esac
    case "$buf" in
      *'dsp;e;{"ev":"toggle","id":"locked-menu","open":true,"sf":"s1"}'*)
        if [ "$menu" = initial ]; then menu=open; else echo unexpected-input-event; fi;;
      *'dsp;e;{"ev":"toggle","id":"locked-menu","open":false,"sf":"s1"}'*)
        if [ "$menu" = open ]; then menu=closed; else echo unexpected-input-event; fi;;
      *'dsp;e;{"ev":"toggle","id":"empty-select","open":true,"sf":"s1"}'*)
        if [ "$empty" = initial ]; then empty=open; else echo unexpected-empty-select-event; fi;;
      *'dsp;e;{"ev":"toggle","id":"empty-select","open":false,"sf":"s1"}'*)
        if [ "$empty" = open ]; then empty=closed; else echo unexpected-empty-select-event; fi;;
      *'dsp;e;{'*'"id":"empty-select"'*) echo unexpected-empty-select-event;;
      *'dsp;e;{"ev":"input","id":"freeze",'*)
        if [ -z "$frozen" ]; then
          echo slider-press-ok
          wait_for D
          ${frame(2, `[["set","freeze",{"disabled":true}]]`)}
          frozen=1
        else
          echo unexpected-slider-input
        fi;;
      *'dsp;e;{"ev":"change","id":"freeze",'*) echo unexpected-slider-change;;
      *'dsp;e;{'*'"id":"busy-button"'*) echo unexpected-busy-button-event;;
      *'dsp;e;{'*'"id":"locked-'*|*'dsp;e;{'*'"id":"loading-pager"'*) echo unexpected-input-event;;
      *'dsp;e;{"ev":"change","id":"ready-switch","value":true,"sf":"s1"}'*)
        [ "$menu" = closed ] && echo menu-toggles-ok
        [ "$empty" = closed ] && echo empty-select-toggles-ok
        echo enabled-input-ok; break;;
    esac
    buf=
  done`,
  "wait_for Z",
];

const DRAWS_TEXT_AND_WORK = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[
      {"id":"notes","k":"doc","p":{"label":"Release document","text":"# Release notes\\\\n\\\\nThe release is 100%% ready for review."}},
      {"id":"rows","k":"rows","p":{"lines":["Build output","\\\\u001b[32mAll checks green\\\\u001b[0m"],"cols":40}},
      {"id":"check","k":"checklist","p":{"mode":"full","phases":[{"id":"release","title":"Release checklist","items":[
        {"id":"publish","text":"Publish artifacts","status":"pending"},
        {"id":"verify","text":"Verify packages","status":"active"},
        {"id":"build","text":"Build packages","status":"done"}
      ]}]}},
      {"id":"ask","k":"message","p":{"side":"end"},"c":[{"id":"ask.text","k":"text","p":{"text":"Is it ready to ship?"}}]},
      {"id":"reply","k":"message","p":{"side":"start","author":"Release bot","avatar":"reply.avatar","reveal":"always",
        "reactions":[{"text":"👍","count":2}],"actions":[{"act":"retry","title":"Retry release"}]},"c":[
        {"id":"reply.avatar","k":"icon","p":{"name":"check","aria":"Release bot avatar"}},
        {"id":"reply.text","k":"md","p":{"text":"Ready for **review**."}}
      ]},
      {"id":"suggest","k":"suggestions","p":{"variant":"chips","items":[{"id":"run-tests","text":"Run tests"}]}},
      {"id":"survey","k":"questions","p":{"variant":"steps","items":[
        {"id":"q1","prompt":"Choose a release channel","choices":["a","b"],"required":true},
        {"id":"q2","prompt":"Choose a release region","choices":["west"],"required":true}
      ]}},
      {"id":"trace","k":"stacktrace","p":{"variant":"frames","error":{"type":"BuildError","message":"Package was not signed"},"frames":[
        {"fn":"buildPackage","file":"src/build.ts","line":28},
        {"fn":"signPackage","file":"src/sign.ts","line":42},
        {"fn":"sign","file":"node_modules/sign/index.js","line":3,"app":false},
        {"fn":"resolveKey","file":"node_modules/sign/key.js","line":9,"app":false}
      ]}}
    ]}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do
    buf="$buf$c"
    case "$buf" in *$'\\033\\\\') ;; *) continue;; esac
    case "$buf" in
      *'dsp;e;{"ev":"activate","id":"suggest","item":"run-tests","sf":"s1"}'*) echo suggestion-activate-ok;;
      *'dsp;e;{"ev":"change","id":"survey","item":"q1","value":"b","sf":"s1"}'*) echo question-b-ok;;
      *'dsp;e;{"ev":"action","id":"survey","act":"next","item":"q1","sf":"s1"}'*) echo question-next-ok;;
      *'dsp;e;{"ev":"select","id":"trace","item":1,"sf":"s1"}'*) echo trace-select-ok;;
      *'dsp;e;{"ev":"action","id":"reply","act":"retry","sf":"s1"}'*) echo message-retry-ok;;
      *'dsp;e;{"ev":"action","id":"survey","act":"submit","value":{"q1":"b","q2":"west"},"sf":"s1"}'*|*'dsp;e;{"ev":"action","id":"survey","act":"submit","value":{"q2":"west","q1":"b"},"sf":"s1"}'*) echo question-submit-ok; break;;
    esac
    buf=
  done`,
  "wait_for Z",
];

const LONG_TRACE_FRAMES = JSON.stringify([
  { fn: "firstAppFrame", file: "src/start.ts", line: 3 },
  ...Array.from({ length: 200 }, (_, index) => ({
    fn: `libraryFrame${index}`,
    file: "node_modules/tool/index.js",
    line: index + 1,
    app: false,
  })),
  { fn: "lastAppFrame", file: "src/end.ts", line: 12 },
]);

const LONG_DOC_TEXT = JSON.stringify(
  [
    "# Troubleshooting",
    "The rest of the document is still readable.",
    "Unknown inline syntax: [[ticket:release]]",
    "###### More details",
    ...Array.from({ length: 36 }, (_, index) => `Verification detail ${index + 1}.`),
  ].join("\n\n"),
).replaceAll("\\", "\\\\");

const MOUNTS_WITH_A_DOCUMENT_JUMP = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[
      {"id":"reader","k":"scroll","p":{"max":{"h":"3lines"}},"c":[
        {"id":"help","k":"doc","p":{"text":${LONG_DOC_TEXT},"jump":{"heading":1,"n":1}}}
      ]}
    ]}]]`,
  ),
  "wait_for K",
  "echo reader-mounted",
  "wait_for Z",
];

const EDITS_A_DOCUMENT = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[
      {"id":"plan","k":"doc","p":{"text":"# Plan","edit":true,"label":"Plan doc"}},
      {"id":"notes","k":"doc","p":{"text":"Read only","label":"Notes doc"}}
    ]}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do
    buf="$buf$c"
    case "$buf" in *$'\\033\\\\') ;; *) continue;; esac
    case "$buf" in
      *'dsp;e;{"ev":"editing","id":"plan","on":true,"sf":"s1"}'*) echo editing-on-ok;;
      *'dsp;e;{"ev":"change","id":"plan","text":"# Plan more","sf":"s1"}'*) echo change-ok;;
      *'dsp;e;{"ev":"editing","id":"plan","on":false,"sf":"s1"}'*)
        echo editing-off-ok
        ${frame(2, `[["set","plan",{"text":"# Replaced"}]]`)};;
      *'dsp;e;{"ev":"editing","id":"notes"'*) echo unexpected-read-only-edit;;
    esac
    buf=
  done`,
];

const DRAWS_EMPTY_AND_LONG_TEXT = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[
      {"id":"empty-checklist","k":"checklist","p":{"phases":[]}},
      {"id":"empty-suggestions","k":"suggestions","p":{"items":[]}},
      {"id":"empty-questions","k":"questions","p":{"items":[]}},
      {"id":"clamped","k":"questions","p":{"variant":"steps","step":99,"items":[
        {"id":"first","prompt":"First question","choices":["first choice"]},
        {"id":"last","prompt":"Last question","choices":["last choice"]}
      ]}},
      {"id":"long-trace","k":"stacktrace","p":{"variant":"frames","error":{"type":"BuildError","message":"Long trace"},"frames":${LONG_TRACE_FRAMES}}},
      {"id":"help","k":"doc","p":{"text":${LONG_DOC_TEXT}}}
    ]}]]`,
  ),
  "wait_for K",
  frame(2, `[["set","help",{"jump":{"heading":1,"n":1}}]]`),
  "echo document-jump-sent",
  "wait_for Z",
];

async function start(page: Page, program: readonly string[], on: boolean, name: string): Promise<Locator> {
  if (on) await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const path = test.info().outputPath(`${name}.sh`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${program.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  return terminal;
}

test("a program's hello goes unanswered until native surfaces are turned on", async ({ page }) => {
  const terminal = await start(page, REPORTS_ANSWERS, false, "off");
  await expect(terminal).toContainText("asked", { timeout: 20_000 });
  await page.keyboard.press("Shift+Q");
  await expect(terminal, "only the terminal's own DA1 answer came back").toContainText("no-hello", { timeout: 20_000 });
});

test("with native surfaces on, a program's hello is answered", async ({ page }) => {
  const terminal = await start(page, REPORTS_ANSWERS, true, "on");
  await expect(terminal).toContainText("asked", { timeout: 20_000 });
  await page.keyboard.press("Shift+Q");
  await expect(terminal).toContainText("hello-answered", { timeout: 20_000 });
});

test("a surface is drawn over the pane as it changes, and gone when the program closes it", async ({ page }) => {
  const terminal = await start(page, DRAWS_A_SURFACE, true, "surface");
  const surface = page.locator("[data-dsp-surface]");
  await expect(surface, "the prompt the frame added").toContainText("Hello native", { timeout: 20_000 });
  const prompt = await surface.getByText("Hello native").boundingBox();
  const reply = await surface.getByText("Plain reply").boundingBox();
  expect(prompt?.x ?? 0, "the prompt sits in a bubble on the right, the reply on the left").toBeGreaterThan(
    (reply?.x ?? Number.POSITIVE_INFINITY) + 300,
  );
  await expect(surface).toHaveAttribute("data-dsp-role", "omo.session");

  await page.keyboard.press("Shift+A");
  await expect(surface, "a later frame's text op").toContainText("Hello native again", { timeout: 20_000 });

  await page.keyboard.press("Shift+B");
  await expect(terminal, "the program's own output shows once it closes its surface").toContainText("closed", {
    timeout: 20_000,
  });
  await expect(surface).toHaveCount(0);
});

test("a surface comes back when the page reloads, because the program announces itself", async ({ page }) => {
  await start(page, ANNOUNCES_ITSELF, true, "restore");
  const surface = page.locator("[data-dsp-surface]");
  await expect(surface).toContainText("Hello native", { timeout: 20_000 });
  await page.reload();
  await expect(surface, "the reloaded pane told the program it holds nothing").toContainText("Hello native", {
    timeout: 20_000,
  });
});

test("clicks, form controls and folds reach the program as events", async ({ page }) => {
  const terminal = await start(page, HEARS_THE_POINTER, true, "pointer");
  const surface = page.locator("[data-dsp-surface]");
  await expect(surface.getByText("build.log")).toBeVisible({ timeout: 20_000 });

  await surface.locator('input[value="l"]').check();
  await expect(terminal, "a flipped radio is reported as a change").toContainText("change-ok", { timeout: 20_000 });

  await surface.getByRole("button", { name: "Go" }).click();
  await expect(terminal, "the button's action carries the form's values").toContainText("form-ok", { timeout: 20_000 });

  await surface.getByText("build.log").click();
  await expect(terminal, "a custom action splits its value").toContainText("action-ok", { timeout: 20_000 });

  await surface.getByText("fold-me").click();
  await expect(terminal, "folding a tool is reported").toContainText("toggle-ok", { timeout: 20_000 });
});

test("an image shows as a placeholder until its blob arrives, then draws and zooms", async ({ page }) => {
  await start(page, SENDS_AN_IMAGE_LATE, true, "image");
  const surface = page.locator("[data-dsp-surface]");
  await expect(surface.getByText("red dot"), "no blob yet, so the placeholder says what it is").toBeVisible({
    timeout: 20_000,
  });
  await expect(surface.locator("img")).toHaveCount(0);

  await page.keyboard.press("Shift+K");
  const picture = surface.locator("img[alt='red dot']");
  await expect(picture, "the blob landed and the image draws").toBeVisible({ timeout: 20_000 });
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  await picture.click();
  await expect(page.locator("img[alt='red dot']"), "a click opens it large").toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page.locator("img[alt='red dot']"), "Escape closes the large view").toHaveCount(1);
});

test("a flow surface sits on the rows its program reserved and moves with the output around it", async ({ page }) => {
  const terminal = await start(page, DRAWS_A_FLOW, true, "flow");
  const flow = page.locator("[data-dsp-flow]");
  await expect(flow).toContainText("Flow card", { timeout: 20_000 });
  await expect(terminal).toContainText("AFTER");
  const gap = async (): Promise<number> => {
    const before = await terminal.getByText("BEFORE").boundingBox();
    const card = await flow.boundingBox();
    const after = await terminal.getByText("AFTER").boundingBox();
    if (before === null || card === null || after === null)
      throw new Error("the lines and the flow surface are on screen");
    expect(card.y, "it starts below the line printed before it").toBeGreaterThan(before.y);
    expect(card.y + card.height, "it ends where the line printed after it starts").toBeLessThanOrEqual(after.y + 2);
    return after.y - card.y;
  };
  const reserved = await gap();

  await page.keyboard.press("Shift+K");
  await expect(terminal).toContainText("two");
  expect(await gap(), "output that scrolls the grid moves it along").toBeCloseTo(reserved, 0);
});

test("a document of the wider vocabulary draws, and a table pick and a tree fold come back as events", async ({
  page,
}) => {
  const terminal = await start(page, DRAWS_THE_VOCABULARY, true, "vocabulary");
  const surface = page.locator("[data-dsp-surface]");
  const shown = [
    "Build",
    "branch",
    "abc123",
    "Errors",
    "0.4%",
    "Cargo.toml",
    "half way",
    "added line",
    "stable",
    "Ctrl",
    "Details",
  ];
  await Promise.all(shown.map((text) => expect(surface, `${text} is drawn`).toContainText(text, { timeout: 20_000 })));

  await surface.getByText("README.md").click();
  await expect(terminal, "a table row is picked").toContainText("select-ok", { timeout: 20_000 });

  await expect(surface.getByText("main.rs")).toHaveCount(0);
  await surface.getByRole("button", { name: "Expand" }).click();
  await expect(surface.getByText("main.rs"), "the tree opens at once").toBeVisible();
  await expect(terminal, "and says so").toContainText("tree-ok", { timeout: 20_000 });
});

test("tabs, a list, an icon and a multi-pick table draw and send their events", async ({ page }) => {
  const terminal = await start(page, DRAWS_TABS_LISTS_AND_A_TABLE, true, "lists");
  const surface = page.locator("[data-dsp-surface]");
  await expect(surface.getByRole("tab", { name: /Commits/ })).toBeVisible({ timeout: 20_000 });
  await expect(surface.locator("[aria-label='done icon'] svg"), "an icon draws").toBeVisible({ timeout: 20_000 });
  await expect(surface.locator("svg[role='img']"), "one spark per row").toHaveCount(2);
  await expect(surface.getByRole("meter"), "one meter per row").toHaveCount(2);

  await surface.getByRole("tab", { name: /Commits/ }).click();
  await expect(terminal, "a tab is chosen").toContainText("tab-ok", { timeout: 20_000 });
  await surface.getByRole("option", { name: /beta/ }).click();
  await expect(terminal, "a list item is chosen").toContainText("list-ok", { timeout: 20_000 });
  await surface.getByRole("checkbox", { name: "Select r-locked" }).click({ force: true });
  await surface.getByRole("columnheader", { name: /Name/ }).click();
  await expect(terminal, "a header asks for a sort").toContainText("sort-ok", { timeout: 20_000 });
  await expect(terminal, "the earlier disabled checkbox did not pick its row").not.toContainText("locked-row-picked");

  const selectAll = surface.getByRole("checkbox", { name: "Select all" });
  await selectAll.click();
  await expect
    .soft(surface.getByText("3 selected", { exact: true }), "the bar counts only the enabled rows")
    .toBeVisible();
  await expect(terminal, "select all sends only the enabled row ids").toContainText("select-all-ok", {
    timeout: 20_000,
  });
  await selectAll.click();
  await expect(terminal, "the header clears the selection").toContainText("picks-cleared", { timeout: 20_000 });

  await surface.getByRole("row", { name: /api/ }).click();
  await surface.getByRole("row", { name: /web/ }).click({ modifiers: ["Shift"] });
  await expect(terminal, "the shift range skips the disabled row between its endpoints").toContainText("picks-ok", {
    timeout: 20_000,
  });
  await expect(surface.getByText("2 selected"), "the selection bar counts the picks").toBeVisible();
  await surface.getByRole("button", { name: "Restart" }).click();
  await expect(terminal, "a bar button acts on the picks").toContainText("bar-ok", { timeout: 20_000 });
});

test("layout and motion kinds draw in a native surface", async ({ page }) => {
  const terminal = await start(page, DRAWS_LAYOUT_AND_MOTION, true, "layout-motion");
  const surface = page.locator("[data-dsp-surface]");
  await expect(surface.getByRole("separator", { name: "Resize panes" })).toBeVisible({ timeout: 20_000 });
  await expect(surface.getByText("left-pane", { exact: true })).toBeVisible();
  await expect(surface.getByText("right-pane", { exact: true })).toBeVisible();

  const scroll = surface.getByRole("log");
  await expect(scroll).toBeVisible();
  await expect(scroll).toContainText("scroll-line-1");
  await expect.poll(() => scroll.evaluate((view) => view.scrollHeight > view.clientHeight)).toBe(true);
  await expect(surface.getByRole("status").getByText("nothing here", { exact: true })).toBeVisible();
  await expect(surface.getByText("Deploying updates", { exact: true })).toBeVisible();
  await expect(surface.getByRole("status", { name: "Loading results" })).toBeVisible();

  const timer = surface.getByRole("timer");
  await expect(timer).toBeVisible();
  await expect(timer).toHaveText("12.3s");
  const meter = surface.getByRole("meter");
  await expect(meter).toBeVisible();
  await expect(meter).toHaveAttribute("aria-valuenow", "42");
  await expect(meter).toContainText("42%");
  await expect(terminal).toContainText("layout-ok", { timeout: 20_000 });
});

test("table priority hides a column at narrow widths and a row menu sends its action", async ({ page }) => {
  const terminal = await start(page, DRAWS_TABLE_PRIORITY, true, "table-priority");
  const surface = page.locator("[data-dsp-surface]");
  const table = surface.getByRole("table");
  const notes = table.getByRole("columnheader", { name: "Notes", exact: true });
  await expect(notes).toBeVisible({ timeout: 20_000 });

  await page.setViewportSize({ width: 600, height: 720 });
  await expect(notes, "the lowest-priority middle column is hidden, not the last column").not.toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Service", exact: true })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "State", exact: true })).toBeVisible();
  const row = table.getByRole("row", { name: /Running/ });
  await expect(row.getByRole("cell", { name: /^release-.+….+-final$/ })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(notes).toBeVisible();

  await row.click({ button: "right" });
  const menu = surface.getByRole("menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "Restart", exact: true }).click();
  await expect(terminal, "the row menu action names the row").toContainText("menu-ok", { timeout: 20_000 });
});

test("inputs and navigation draw and send their events", async ({ page }) => {
  const terminal = await start(page, DRAWS_INPUTS_AND_NAVIGATION, true, "inputs-navigation");
  const surface = page.locator("[data-dsp-surface]");
  const notify = surface.getByRole("switch", { name: "Notifications" });
  await expect(notify).toBeVisible({ timeout: 20_000 });
  const knobGap = await notify.evaluate((element) => {
    const track = element.lastElementChild;
    return track === null ? Infinity : element.getBoundingClientRect().right - track.getBoundingClientRect().right;
  });
  expect(knobGap, "a labelled switch puts its knob at the right edge of its row").toBeLessThan(8);
  await notify.click();
  await expect(terminal, "the switch reports its new state").toContainText("switch-on-ok", { timeout: 20_000 });

  await expect(surface.getByRole("slider", { name: "Opacity" })).toHaveAttribute("aria-valuetext", "25%");
  await surface.locator(".sf-slider-track").click();
  await expect(terminal, "the track reports a numeric change").toContainText("slider-number-ok", { timeout: 20_000 });

  await surface.getByRole("combobox", { name: "Size" }).click();
  await surface.getByRole("option", { name: "b", exact: true }).click();
  await expect(terminal, "the select reports the chosen option").toContainText("select-b-ok", { timeout: 20_000 });

  await surface.getByRole("group", { name: "History" }).getByRole("button", { name: "Undo" }).click();
  await expect(terminal, "the grouped button sends its own action").toContainText("buttons-undo-ok", {
    timeout: 20_000,
  });

  const field = surface.getByRole("group", { name: "Filter" });
  await expect(field.getByRole("textbox", { name: "Query" })).toContainText("abc");
  await field.getByRole("button", { name: "Clear" }).click();
  await expect(terminal, "clear goes to the program").toContainText("input-clear-ok", { timeout: 20_000 });
  await expect(field.getByRole("textbox", { name: "Query" })).toContainText("abc");
  await field.getByRole("button", { name: "Increment" }).click();
  await expect(terminal, "the stepper sends an increment").toContainText("input-inc-ok", { timeout: 20_000 });

  await surface.getByRole("button", { name: "File actions" }).click();
  await surface.getByRole("menuitem", { name: "Open file" }).click();
  await expect(terminal, "the menu row sends its action id").toContainText("menu-open-file-ok", { timeout: 20_000 });

  await surface.getByRole("menuitem", { name: "Deploys" }).click();
  await expect(terminal, "the nav item is selected").toContainText("nav-deploys-ok", { timeout: 20_000 });
  await surface.getByRole("button", { name: "Workspace" }).click();
  await expect(terminal, "the breadcrumb reports the selected crumb").toContainText("breadcrumb-workspace-ok", {
    timeout: 20_000,
  });

  await surface.getByRole("button", { name: "Next page" }).click();
  await expect(terminal, "the next arrow reports page two").toContainText("pager-next-ok", { timeout: 20_000 });
});

test("disabled and empty inputs draw, and only the enabled control sends a change", async ({ page }) => {
  const terminal = await start(page, DRAWS_DISABLED_AND_EMPTY_INPUTS, true, "disabled-empty-inputs");
  const surface = page.locator("[data-dsp-surface]");
  const menu = surface.getByRole("button", { name: "Locked menu" });
  await expect(menu).toBeVisible({ timeout: 20_000 });
  await menu.click();
  const lockedRow = surface.getByRole("menuitem", { name: "Locked row" });
  await expect(lockedRow).toBeDisabled();
  await lockedRow.click({ force: true });
  await expect(lockedRow).toBeVisible();
  await menu.click();
  await expect(lockedRow).not.toBeVisible();

  const lockedSwitch = surface.getByRole("switch", { name: "Locked switch" });
  await expect(lockedSwitch).toBeDisabled();
  await lockedSwitch.click({ force: true });
  await expect(lockedSwitch).toHaveAttribute("aria-checked", "false");

  const lockedSelect = surface.getByRole("combobox", { name: "Locked select" });
  await expect(lockedSelect).toBeDisabled();
  await lockedSelect.click({ force: true });
  await expect(lockedSelect).toHaveAttribute("aria-expanded", "false");

  const buttons = surface.getByRole("group", { name: "Locked actions" });
  const lockedButton = buttons.getByRole("button", { name: "Locked undo" });
  await expect(lockedButton).toBeDisabled();
  await expect(lockedButton).toHaveAttribute("title", "Nothing to undo");
  await lockedButton.click({ force: true });
  await buttons.getByRole("button", { name: "Saving" }).click({ force: true });
  await expect(buttons.locator('button[title="Options"] svg'), "the icon-only button draws a glyph").toBeVisible();

  const emptySelect = surface.getByRole("combobox", { name: "Empty select" });
  await emptySelect.click();
  await expect(surface.getByRole("listbox")).toContainText("No options");
  await emptySelect.click();

  const slider = surface.getByRole("slider", { name: "Freeze" });
  const track = await surface.locator(".sf-slider-track").boundingBox();
  if (track === null) throw new Error("the slider track is on screen");
  const y = track.y + track.height / 2;
  await page.mouse.move(track.x + track.width * 0.3, y);
  await page.mouse.down();
  await expect(terminal, "the slider sends input while enabled").toContainText("slider-press-ok", { timeout: 20_000 });
  await page.keyboard.press("Shift+D");
  await expect(slider, "the program disables the slider during the drag").toHaveAttribute("aria-disabled", "true");
  await page.mouse.move(track.x + track.width * 0.8, y);
  await page.mouse.up();

  const pager = surface.getByRole("navigation", { name: "Pagination" });
  const pageFive = pager.getByRole("button", { name: "Page 5", exact: true });
  await expect(pageFive).toHaveText("5");
  await expect(pageFive).toHaveAttribute("aria-current", "page");
  await expect(pager.getByRole("button", { name: "Next page" })).toBeDisabled();

  const more = surface.getByRole("button", { name: "Load more" });
  await expect(more).toBeDisabled();
  await expect(more).toContainText("Loading…");
  await more.click({ force: true });

  await surface.getByRole("switch", { name: "Enabled switch" }).click();
  await expect(terminal, "the program received the later enabled click").toContainText("enabled-input-ok", {
    timeout: 20_000,
  });
  await expect(terminal, "only the two intended menu toggles were received").toContainText("menu-toggles-ok");
  await expect(terminal, "the empty select opened and closed").toContainText("empty-select-toggles-ok");
  await expect(terminal, "the empty select sent no change or other event").not.toContainText(
    "unexpected-empty-select-event",
  );
  await expect(terminal, "the busy button sent no event").not.toContainText("unexpected-busy-button-event");
  await expect(terminal, "the disabled slider sent no more input or change").not.toContainText(
    /unexpected-slider-(input|change)/,
  );
  await expect(terminal, "the earlier disabled and loading clicks did not arrive").not.toContainText(
    "unexpected-input-event",
  );
});

test("a document mounted with a jump does not scroll", async ({ page }) => {
  const terminal = await start(page, MOUNTS_WITH_A_DOCUMENT_JUMP, true, "doc-mount-jump");
  const doc = page.locator("[data-dsp-surface]").getByRole("region", { name: "Document" });
  await expect(doc.getByRole("heading", { name: "Troubleshooting" })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Shift+K");
  await expect(terminal).toContainText("reader-mounted", { timeout: 20_000 });
  expect(await doc.evaluate((element) => element.scrollTop), "the initial jump must not replay").toBe(0);
});

test("text and work kinds draw and send their events", async ({ page }) => {
  const terminal = await start(page, DRAWS_TEXT_AND_WORK, true, "text-work");
  const surface = page.locator("[data-dsp-surface]");
  const doc = surface.getByRole("region", { name: "Release document" });
  await expect(doc.getByRole("heading", { name: "Release notes" })).toBeVisible({ timeout: 20_000 });
  await expect(doc).toContainText("The release is 100% ready for review.");

  const rows = surface.locator(".sf-rows");
  await expect(rows).toContainText("Build output");
  await expect(rows.getByText("All checks green")).toHaveCSS("color", "rgb(152, 195, 121)");
  const checklist = surface.locator(".sf-checklist");
  await expect(checklist.locator(".st-pending")).toContainText("Publish artifacts");
  await expect(checklist.locator(".st-active")).toContainText("Verify packages");
  await expect(checklist.locator(".st-done")).toContainText("Build packages");

  await expect(surface.locator('[data-side="end"]').getByText("Is it ready to ship?")).toBeVisible();
  const reply = surface.locator('[data-side="start"]').getByRole("button", { name: "Retry release" });
  await expect(surface.getByText("Release bot", { exact: true })).toBeVisible();
  await expect(surface.getByRole("img", { name: "Release bot avatar" })).toBeVisible();
  await expect(surface.getByText("Ready for review.", { exact: true })).toBeVisible();
  await expect(surface.getByRole("button", { name: "👍 2" })).toBeVisible();
  await expect(surface.getByRole("button", { name: "2 library frames" })).toBeVisible();

  await surface.getByRole("listitem").getByText("Run tests").click();
  await expect(terminal, "the suggestion is activated").toContainText("suggestion-activate-ok", { timeout: 20_000 });

  const choice = surface.getByRole("radio", { name: /^b\b/ });
  const next = surface.getByRole("button", { name: "Next", exact: true });
  await expect(next).toBeDisabled();
  await choice.click();
  await expect(choice).toHaveAttribute("aria-checked", "true");
  await expect(terminal, "the first answer is reported").toContainText("question-b-ok", { timeout: 20_000 });
  await next.click();
  await expect(terminal, "Next reports the question it left").toContainText("question-next-ok", { timeout: 20_000 });
  await expect(surface.getByText("Choose a release region")).toBeVisible();

  const pickedFrame = surface.getByRole("option", { name: /signPackage/ });
  await pickedFrame.click();
  await expect(pickedFrame).toHaveAttribute("aria-selected", "true");
  await reply.click();
  await expect(terminal, "the message action is reported").toContainText("message-retry-ok", { timeout: 20_000 });

  const submit = surface.getByRole("button", { name: "Submit" });
  await expect(submit).toBeDisabled();
  await surface.getByRole("radio", { name: /^west\b/ }).click();
  await submit.click();
  await expect(terminal, "Submit carries both answers").toContainText("question-submit-ok", { timeout: 20_000 });
  await expect(terminal, "the frame selection reports the frame's index").toContainText("trace-select-ok", {
    timeout: 20_000,
  });
});

test("empty and long text kinds draw without page errors", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const terminal = await start(page, DRAWS_EMPTY_AND_LONG_TEXT, true, "empty-long-text");
  const surface = page.locator("[data-dsp-surface]");
  const doc = surface.getByRole("region", { name: "Document" });
  const firstHeading = doc.getByRole("heading", { name: "Troubleshooting" });
  await expect(firstHeading).toBeVisible({ timeout: 20_000 });
  await expect(doc).toContainText("The rest of the document is still readable.");
  await expect(doc).toContainText("Unknown inline syntax: [[ticket:release]]");

  await expect(
    surface.locator('[data-id="empty-checklist"], [data-id="empty-suggestions"], [data-id="empty-questions"]'),
  ).toHaveCount(0);
  await expect(surface.getByText("Last question", { exact: true })).toBeVisible();
  await expect(surface.getByText("First question", { exact: true })).toHaveCount(0);
  await expect(surface.getByRole("button", { name: "200 library frames" })).toBeVisible();
  await expect(surface.getByRole("option", { name: /firstAppFrame/ })).toBeVisible();
  await expect(surface.getByRole("option", { name: /lastAppFrame/ })).toBeVisible();
  expect(await surface.locator(".sf-st-frame:visible").count()).toBeLessThan(20);

  await firstHeading.scrollIntoViewIfNeeded();
  await page.keyboard.press("Shift+K");
  await expect(terminal).toContainText("document-jump-sent", { timeout: 20_000 });
  const target = doc.getByRole("heading", { name: "More details", level: 6 });
  const surfaceTop = (await surface.boundingBox())?.y ?? Number.POSITIVE_INFINITY;
  await expect
    .poll(async () => Math.abs(((await target.boundingBox())?.y ?? Number.NEGATIVE_INFINITY) - surfaceTop))
    .toBeLessThan(2);
  expect(pageErrors).toEqual([]);
});

test("a document with edit true is edited as its Markdown source and reports each change", async ({ page }) => {
  const terminal = await start(page, EDITS_A_DOCUMENT, true, "doc-edit");
  const surface = page.locator("[data-dsp-surface]");
  const plan = surface.getByRole("region", { name: "Plan doc" });
  await expect(plan.getByRole("heading", { name: "Plan" })).toBeVisible({ timeout: 20_000 });

  await surface.getByRole("region", { name: "Notes doc" }).getByText("Read only").dblclick();
  await expect(surface.getByRole("textbox"), "a doc without edit stays read-only").toHaveCount(0);

  await plan.getByRole("heading", { name: "Plan" }).dblclick();
  const source = surface.getByRole("textbox", { name: "Plan doc" });
  await expect(source, "a double click shows the Markdown source").toHaveValue("# Plan");
  await expect(terminal, "editing started").toContainText("editing-on-ok", { timeout: 20_000 });

  await source.press("End");
  await source.pressSequentially(" more");
  await expect(terminal, "the whole source goes back once typing pauses").toContainText("change-ok", {
    timeout: 20_000,
  });

  await source.press("Escape");
  await expect(terminal, "Escape ends the editing").toContainText("editing-off-ok", { timeout: 20_000 });
  await expect(surface.getByRole("textbox")).toHaveCount(0);
  await expect(
    plan.getByRole("heading", { name: "Replaced" }),
    "a different text from the program replaces it",
  ).toBeVisible({ timeout: 20_000 });
  await expect(terminal).not.toContainText("unexpected-read-only-edit");
});

/** A program that draws an omo composer with a mid-text cursor and updates it when a Hangul syllable arrives. */
const DRAWS_A_COMPOSER = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col"}],["add","dock","s1",null,{"id":"dock","k":"col","c":[{"id":"dock/editor","k":"editor","p":{"role":"omo.composer","text":"hello","cursor":2,"placeholder":"Message omo"}}]}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do buf="$buf$c"; case "$buf" in *한*) ${frame(2, `[["set","dock/editor",{"text":"he한llo","cursor":3}]]`)}; echo hangul-ok; break;; esac; done`,
  "wait_for Z",
];

/** A program that draws omo's composer bar with its model picker open (tabs by provider and a search line) and a thinking select beside it, in a wrapping row. */
const DRAWS_A_MODEL_PICKER = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col"}],["add","dock","s1",null,{"id":"dock","k":"col","c":[{"id":"bar","k":"row","p":{"wrap":true},"c":[
      {"id":"model","k":"select","p":{"variant":"quiet","size":"sm","aria":"Model","tabs":true,"search":true,"open":true,"value":"claude/haiku","groupLabels":{"claude":"Claude","chatgpt":"ChatGPT","openai":"OpenAI","zen":"OpenCode Zen","go":"OpenCode Go","gateway":"OpenGateway","vertex":"Vertex AI"},"options":[
        {"value":"claude/haiku","label":"Haiku 5.5","detail":"claude-haiku-5-5","group":"claude"},
        {"value":"claude/haiku-old","label":"Haiku 4.5","detail":"claude-haiku-4-5-20251001","group":"claude"},
        {"value":"claude/opus","label":"Opus 4.7","detail":"claude-opus-4-7","group":"claude"},
        {"value":"chatgpt/luna","label":"GPT-5.6 Luna","detail":"gpt-5.6-luna","group":"chatgpt"},
        {"value":"openai/gpt","label":"GPT-6.2 Sol Healthcare","detail":"gpt-6.2-sol-healthcare","group":"openai"},
        {"value":"zen/sonnet","label":"Sonnet 5.5","detail":"claude-sonnet-5-5","group":"zen"},
        {"value":"go/beam","label":"Beam Free","detail":"beam-free","group":"go"},
        {"value":"gateway/ergo","label":"Ergo 1.0 Ultrafast","detail":"amazon/ergo-1.0-ultrafast","group":"gateway"},
        {"value":"vertex/glm","label":"GLM 5.2 (Vertex)","detail":"zai-org/glm-5.2-maas","group":"vertex"}
      ]}},
      {"id":"think","k":"select","p":{"variant":"quiet","size":"sm","aria":"Thinking level","value":"low","options":["low","medium","high"]}}
    ]}]}]]`,
  ),
  "wait_for Z",
];

test("a native composer draws the cursor at the real offset and shows live Hangul IME preedit before commit", async ({
  page,
  browserName,
}) => {
  const terminal = await start(page, [WAIT_FOR, ...DRAWS_A_COMPOSER], true, "composer-ime");
  const composer = page.locator('[data-dsp-surface] [role="textbox"]');
  await expect(composer).toBeVisible({ timeout: 20_000 });
  await expect(composer).toHaveText("hello");
  await expect(composer.locator("[data-dsp-cursor]")).toHaveText("l");

  if (browserName !== "chromium") return;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "ㅎ", selectionStart: 1, selectionEnd: 1 });
  await expect(composer.locator("[data-dsp-preedit]")).toHaveText("ㅎ");
  await expect(composer.locator("[data-dsp-cursor]")).toHaveCount(0);
  await expect(composer).toHaveText("heㅎllo");

  await cdp.send("Input.imeSetComposition", { text: "한", selectionStart: 1, selectionEnd: 1 });
  await expect(composer.locator("[data-dsp-preedit]")).toHaveText("한");
  await expect(composer).toHaveText("he한llo");

  await cdp.send("Input.insertText", { text: "한" });
  await expect(composer.locator("[data-dsp-preedit]")).toHaveCount(0);
  await expect(terminal).toContainText("hangul-ok", { timeout: 20_000 });
  await expect(composer).toHaveText("he한llo");
  await expect(composer.locator("[data-dsp-cursor]")).toHaveText("l");
});

test.describe("on a phone", () => {
  test.use(PHONE);

  endOwnTerminals();

  test("an open model picker stays on the screen, asks for the provider first, and shows its models after a tap", async ({
    page,
  }) => {
    await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
    await openPhoneTerminal(page);
    const path = test.info().outputPath("phone-picker.sh");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${[WAIT_FOR, ...DRAWS_A_MODEL_PICKER].join("\n")}\n`);
    await page.keyboard.type(`bash ${path}\r`);
    const picker = page.getByRole("listbox", { name: "Model" });
    await expect(picker).toBeVisible({ timeout: 20_000 });
    const box = await picker.boundingBox();
    expect(box?.x ?? -1, "the picker's left edge is on the screen").toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0), "its right edge is on the screen").toBeLessThanOrEqual(390);
    await expect(page.getByText("could not be drawn")).toHaveCount(0);

    await expect(picker.getByRole("button", { name: "ChatGPT" })).toBeVisible();
    await expect(picker.getByRole("option"), "no model shows before a provider is picked").toHaveCount(0);

    await picker.getByRole("button", { name: "ChatGPT" }).tap();
    await expect(picker.getByRole("option", { name: /GPT-5.6 Luna/ })).toBeVisible();
    await expect(picker.getByRole("option", { name: /Haiku 5.5/ })).toHaveCount(0);

    await picker.getByRole("button", { name: "Back to providers" }).tap();
    await expect(picker.getByRole("button", { name: "ChatGPT" })).toBeVisible();
  });
});

/** A program that draws a picker of 60 models, the 46th chosen; `tabs` puts every other one under a second provider. */
const drawsALongPicker = (tabs: boolean): readonly string[] => {
  const options = Array.from({ length: 60 }, (_, n) => ({ value: `model-${n}`, group: n % 2 === 0 ? "even" : "odd" }));
  const picker = { id: "model", k: "select", p: { aria: "Model", value: "model-45", tabs, options } };
  return [
    "stty -echo -icanon min 1",
    WAIT_FOR,
    HELLO,
    `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"demo","role":"demo.page"}\\033\\\\'`,
    frame(1, JSON.stringify([["add", "main", "s1", null, { id: "main", k: "col", c: [picker] }]])),
    "wait_for C",
  ];
};

/** The chosen line of the open picker, whole and on the screen. */
async function seesTheChosenLine(page: Page): Promise<void> {
  const chosen = page.getByRole("option", { selected: true });
  await expect(chosen).toHaveText("model-45");
  await expect(chosen).toBeInViewport({ ratio: 1 });
}

test("a drawn picker longer than its list opens with the chosen line in view (#5832)", async ({ page }) => {
  await start(page, drawsALongPicker(false), true, "long-picker");
  await page.getByRole("combobox", { name: "Model" }).click();
  await seesTheChosenLine(page);
});

test("a drawn picker with tabs shows the chosen line in its tab, also when that tab is picked again (#5832)", async ({
  page,
}) => {
  await start(page, drawsALongPicker(true), true, "long-tabs");
  await page.getByRole("combobox", { name: "Model" }).click();
  await seesTheChosenLine(page);
  await page.getByRole("tab", { name: "even" }).click();
  await expect(page.getByRole("option", { selected: true })).toHaveCount(0);
  await page.getByRole("tab", { name: "odd" }).click();
  await seesTheChosenLine(page);
});

test.describe("a long picker on a phone", () => {
  test.use(PHONE);

  test("shows the chosen line once its provider is picked (#5832)", async ({ page }) => {
    await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
    await openPhoneTerminal(page);
    const path = test.info().outputPath("long-phone.sh");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${drawsALongPicker(true).join("\n")}\n`);
    await page.keyboard.type(`bash ${path}\r`);
    await page.getByRole("combobox", { name: "Model" }).click();
    await page.getByRole("button", { name: "odd" }).click();
    await seesTheChosenLine(page);
  });
});
