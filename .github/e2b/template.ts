// The E2B template every routed CI job starts from (doriterm#3257): 8 vCPU / 8 GiB, the plan's ceiling, with what the
// Linux jobs otherwise install on every run, so a job spends its minutes on the check. bun and Playwright follow this
// repository's own pins; the rest is pinned here with a checksum. Rebuild after a pin moves:
//   E2B_API_KEY=... bun .github/e2b/template.ts
import { defaultBuildLogger, Template } from "e2b";
import { TEMPLATE } from "./naming.ts";

const ROOT = new URL("../../", import.meta.url).pathname;

const NODE = "24.22.3";
const RUNNER = { version: "2.338.2", sha256: "baebf204307bac6193480852732f0aba2ae97b6c5597c244f4d5558390147c40" };
const ANDROID_TOOLS = { build: "16111833", sha256: "0877a1d048fe4a24efe2eff536ca4223f7adeb58648bb81909d33c446918cfa8" };
const ANDROID_PACKAGES = ["platform-tools", "platforms;android-36", "build-tools;35.0.0"];
const ANDROID_HOME = "/opt/android-sdk";
const RUNNER_DIR = "/home/user/actions-runner";
const CHROME = "/usr/local/bin/chromium";

type Manifest = { readonly packageManager?: string; readonly devDependencies?: Readonly<Record<string, string>> };
const manifest = async (path: string): Promise<Manifest> => Bun.file(`${ROOT}${path}`).json();

const bun = (await manifest("package.json")).packageManager?.replace(/^bun@/, "");
const playwright = (await manifest("apps/web/package.json")).devDependencies?.["@playwright/test"];
if (bun === undefined || playwright === undefined) throw new Error("package.json lost its bun or Playwright pin");

const root = { user: "root" } as const;

export const template = Template()
  .fromBaseImage()
  .runCmd(
    [
      "apt-get update",
      "DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends git curl ca-certificates xz-utils jq zstd zip unzip rsync time lsof psmisc procps iproute2 build-essential pkg-config libssl-dev python3 openjdk-17-jre-headless ca-certificates-java xvfb xauth libgtk-3-0 libnotify4 libxss1 libsecret-1-0 libgbm1 libasound2 libnss3",
      "rm -rf /var/lib/apt/lists/*",
    ],
    root,
  )
  // base ships an older node whose npm files break a newer npm laid over them, so they go first.
  .runCmd(
    `rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack && curl -fsSL https://nodejs.org/dist/v${NODE}/node-v${NODE}-linux-x64.tar.xz | tar -xJ -C /usr/local --strip-components=1 --exclude CHANGELOG.md --exclude LICENSE --exclude README.md`,
    root,
  )
  .runCmd(`curl -fsSL https://bun.sh/install | bash -s bun-v${bun}`)
  .runCmd("ln -sf /home/user/.bun/bin/bun /usr/local/bin/bun && ln -sf bun /usr/local/bin/bunx", root)
  .runCmd("curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable")
  .runCmd("for tool in cargo rustc rustup; do ln -sf /home/user/.cargo/bin/$tool /usr/local/bin/$tool; done", root)
  .runCmd(
    [
      `mkdir -p ${ANDROID_HOME}/cmdline-tools`,
      `curl -fsSL https://dl.google.com/android/repository/commandlinetools-linux-${ANDROID_TOOLS.build}_latest.zip -o /tmp/tools.zip`,
      `echo "${ANDROID_TOOLS.sha256}  /tmp/tools.zip" | sha256sum --check --strict`,
      `unzip -q /tmp/tools.zip -d ${ANDROID_HOME}/cmdline-tools && mv ${ANDROID_HOME}/cmdline-tools/cmdline-tools ${ANDROID_HOME}/cmdline-tools/latest && rm /tmp/tools.zip`,
      `yes | ${ANDROID_HOME}/cmdline-tools/latest/bin/sdkmanager --licenses >/dev/null`,
      `${ANDROID_HOME}/cmdline-tools/latest/bin/sdkmanager ${ANDROID_PACKAGES.map((p) => `"${p}"`).join(" ")}`,
      `chown -R user:user ${ANDROID_HOME}`,
    ],
    root,
  )
  .runCmd([
    `mkdir -p ${RUNNER_DIR}`,
    `curl -fsSL https://github.com/actions/runner/releases/download/v${RUNNER.version}/actions-runner-linux-x64-${RUNNER.version}.tar.gz -o /tmp/runner.tgz`,
    `echo "${RUNNER.sha256}  /tmp/runner.tgz" | sha256sum --check --strict`,
    `tar -xzf /tmp/runner.tgz -C ${RUNNER_DIR} && rm /tmp/runner.tgz`,
    // The runner reads .env beside it into every job's environment, as the hosted image's own variables would be.
    `printf 'ANDROID_HOME=${ANDROID_HOME}\\nANDROID_SDK_ROOT=${ANDROID_HOME}\\nLANG=C.UTF-8\\nBUN_CHROME_PATH=${CHROME}\\n' > ${RUNNER_DIR}/.env`,
  ])
  .runCmd(`${RUNNER_DIR}/bin/installdependencies.sh`, root)
  // Debian can configure ca-certificates-java before the JRE it needs, leaving Java's keystore empty; rebuild it.
  .runCmd("update-ca-certificates -f && test -s /etc/ssl/certs/java/cacerts", root)
  // A dev checkout warms bun's install cache, Playwright's browser and Gradle's distribution at this repository's pins.
  .runCmd([
    "git clone -q --depth 1 --branch dev https://github.com/sisyphuslabs/doriterm.git /tmp/warm",
    "cd /tmp/warm && bun install --frozen-lockfile --ignore-scripts",
    "cd /tmp/warm/apps/web && bunx playwright install chromium",
    "cd /tmp/warm/apps/mobile/android && ./gradlew --no-daemon --version",
  ])
  .runCmd("cd /tmp/warm/apps/web && bunx playwright install-deps chromium && rm -rf /var/lib/apt/lists/*", root)
  // The hosted image ships a Chrome that Bun.WebView finds by itself; here it is Playwright's, under one fixed path.
  .runCmd(
    `ln -sf "$(ls -d /home/user/.cache/ms-playwright/chromium-*/chrome-linux*/chrome | head -1)" ${CHROME} && ${CHROME} --version`,
    root,
  )
  .runCmd("rm -rf /tmp/warm");

if (import.meta.main) {
  const info = await Template.build(template, TEMPLATE, {
    cpuCount: 8,
    memoryMB: 8192,
    onBuildLogs: defaultBuildLogger(),
  });
  console.log(`built ${info.name} ${info.templateId} (Playwright ${playwright}, bun ${bun})`);
}
