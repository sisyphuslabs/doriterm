/**
 * Safari through its own driver. It cannot be given a proxy of its own, so the system is told: a proxy file (PAC) that names
 * our line for the relay's address alone (RELAY_WAY=pac), or the relay's name pointed at this computer (RELAY_WAY=hosts).
 * Everything else of the page, and of the computer, goes its usual way. BROWSER=chromedriver tries the same on Linux.
 */
import { spawn, spawnSync } from "node:child_process";
import { connect, createServer, type Socket } from "node:net";
import { treeOf } from "./processes.ts";
import { PersonDriver } from "./person-driver.ts";
import { Driver, WebDriverPage } from "./webdriver-page.ts";

export const RELAY = "relay-doriface.omo.dev";
const FRONT = 18_080;
const PAC = 18_081;
/** The ports a page tries at the relay. */
const PORTS = [443, 8443, 2053];

let line = 0;
/** Which line the browser's connections take from now on: each run has a line of its own. */
export const useLine = (proxy: string): void => {
  line = Number(new URL(proxy).port);
};

const joined = (near: Socket, far: Socket): void => {
  const end = (): void => {
    near.resetAndDestroy();
    far.resetAndDestroy();
  };
  for (const socket of [near, far]) {
    socket.setNoDelay(true);
    socket.on("error", end);
    socket.on("close", end);
  }
};

const listen = (port: number, serve: (near: Socket) => void): Promise<void> =>
  new Promise((resolve, reject) => {
    const server = createServer(serve);
    server.on("error", reject);
    server.listen(port, () => resolve());
  });

/** For a browser that has a proxy: it says itself where it wants to go. */
const proxyDoor = async (): Promise<void> => {
  await listen(FRONT, (near) => {
    const far = connect({ host: "127.0.0.1", port: line });
    joined(near, far);
    near.pipe(far);
    far.pipe(near);
  });
  Bun.serve({
    port: PAC,
    hostname: "127.0.0.1",
    fetch: () =>
      new Response(
        `function FindProxyForURL(url, host) { return host === "${RELAY}" ? "PROXY 127.0.0.1:${FRONT}" : "DIRECT"; }`,
        { headers: { "content-type": "application/x-ns-proxy-autoconfig" } },
      ),
  });
};

/** For a browser that was told this computer is the relay: the door says it for the browser. */
const nameDoor = async (): Promise<void> => {
  const shift = Number(process.env["PORT_SHIFT"] ?? "0");
  await Promise.all(
    PORTS.map((port) =>
      listen(port + shift, (near) => {
        const far = connect({ host: "127.0.0.1", port: line });
        joined(near, far);
        near.pause();
        far.write(`CONNECT ${RELAY}:${port} HTTP/1.1\r\nhost: ${RELAY}\r\n\r\n`);
        // The line answers with this one head before any byte of the relay.
        far.once("data", (head: Buffer) => {
          const rest = head.subarray(head.indexOf("\r\n\r\n") + 4);
          if (rest.length > 0) near.write(rest);
          near.pipe(far);
          far.pipe(near);
        });
      }),
    ),
  );
};

const doors = new Map<string, Promise<void>>();
/** A door stays open for the whole program; behind it the line changes. */
export const openDoor = (way: string): Promise<void> => {
  const open = doors.get(way) ?? (way === "hosts" ? nameDoor() : proxyDoor());
  doors.set(way, open);
  return open;
};

const said = (command: string, ...args: string[]): string => {
  const { status, stdout, stderr } = spawnSync(command, args, { encoding: "utf8" });
  if (status !== 0) throw new Error(`${command} ${args[0]}: ${stderr.trim() || stdout.trim()}`);
  return stdout;
};

/** Only on a machine GitHub made for this job: these are settings of the whole computer. */
function tellSystem(way: string): void {
  if (process.platform !== "darwin") return;
  if (process.env["GITHUB_ACTIONS"] !== "true") throw new Error("this changes the computer's own settings");
  const device = /interface: (\S+)/.exec(said("route", "-n", "get", "default"))?.[1] ?? "";
  const order = said("networksetup", "-listnetworkserviceorder");
  const service = new RegExp(`\\(\\d+\\) (.+)\\n\\(Hardware Port: [^\\n]*Device: ${device}\\)`).exec(order)?.[1] ?? "";
  if (service === "") throw new Error(`no network service for ${device}: ${order}`);
  if (way === "pac") {
    said("sudo", "sed", "-i", "", `/${RELAY}/d`, "/etc/hosts");
    said("sudo", "networksetup", "-setautoproxyurl", service, `http://127.0.0.1:${PAC}/line.pac`);
  } else {
    said("sudo", "networksetup", "-setautoproxystate", service, "off");
    said(
      "sudo",
      "sh",
      "-c",
      `grep -q ${RELAY} /etc/hosts || printf '127.0.0.1 ${RELAY}\\n::1 ${RELAY}\\n' >> /etc/hosts; dscacheutil -flushcache; killall -HUP mDNSResponder`,
    );
  }
}

/**
 * Another of Cloudflare's addresses: it leads to the relay too, by the name in the handshake. Our line takes it, so that the
 * relay's published addresses can be shut for the whole computer. A browser may learn those without asking for the name's
 * address: the name's HTTPS record carries them as hints, and /etc/hosts says nothing about that record.
 */
const OTHER_DOOR = "104.16.1.1";
let published: readonly string[] = [];
async function askPublished(): Promise<void> {
  const asked = await Promise.all(
    ["A", "AAAA"].map(async (type) => {
      const answer = await fetch(`https://1.1.1.1/dns-query?name=${RELAY}&type=${type}`, {
        headers: { accept: "application/dns-json" },
      });
      return ((await answer.json()) as { Answer?: { data: string }[] }).Answer ?? [];
    }),
  );
  published = asked.flat().map(({ data }) => data);
  if (published.length === 0) throw new Error(`no address for ${RELAY}`);
}

const reaches = (address: string): boolean => {
  const at = address.includes(":") ? `[${address}]` : address;
  return (
    spawnSync("curl", [
      "-sS",
      "-m",
      "5",
      "-o",
      "/dev/null",
      "--resolve",
      `${RELAY}:443:${at}`,
      `https://${RELAY}/healthz`,
    ]).status === 0
  );
};
/** Shuts the published addresses for everything on this computer, and looks whether they are shut. */
function shutPublished(): void {
  for (const address of published)
    spawnSync("sudo", [
      "route",
      "-n",
      "add",
      address.includes(":") ? "-inet6" : "-inet",
      "-host",
      address,
      address.includes(":") ? "::1" : "127.0.0.1",
      "-reject",
    ]);
  if (published.some(reaches)) {
    console.log("a route does not shut the relay's addresses; the packet filter is asked");
    spawnSync("sudo", ["pfctl", "-ef", "-"], {
      input: `block return out quick to { ${published.join(", ")} }\npass all\n`,
    });
  }
  const open = published.filter(reaches);
  if (open.length > 0) throw new Error(`still reachable outside our line: ${open.join(", ")}`);
  console.log(`shut for this computer: ${published.join(", ")}; our line goes by ${process.env["RELAY_ADDRESS"]}`);
}

let driverPid: number | undefined;
/** Connections to the relay that are not our line's, as the system lists them; on Linux only the browser's processes count. */
export async function outside(): Promise<{ readonly around: string[]; readonly ours: number }> {
  if (published.length === 0) await askPublished();
  const mac = process.platform === "darwin";
  const asked = spawn(mac ? "sudo" : "lsof", [...(mac ? ["lsof"] : []), "-nP", "+c", "0", "-i"], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  let listed = "";
  asked.stdout.on("data", (bytes: Buffer) => (listed += bytes.toString()));
  await new Promise((resolve) => asked.on("close", resolve));
  const mine = new Set(mac ? [] : treeOf(driverPid));
  let ours = 0;
  const around: string[] = [];
  for (const row of listed.split("\n")) {
    const [command = "", pid = ""] = row.split(/\s+/);
    const far = /->\[?([0-9a-f.:]+?)\]?:(\d+)(?: \((\w+)\))?$/i.exec(row.trim());
    if (far === null || /^(?:CLOSED|TIME_WAIT|FIN_WAIT|LAST_ACK|CLOSING)/.test(far[3] ?? "")) continue;
    const address = far[1] ?? "";
    if (address !== OTHER_DOOR && !published.includes(address)) continue;
    if (Number(pid) === process.pid) ours += 1;
    else if (mac || mine.has(Number(pid))) around.push(`${command} ${address}:${far[2]} ${far[3] ?? "UDP"}`);
  }
  return { around, ours };
}

let told = "";
/** The system settings for this way, once. */
export async function tellOnce(way: string): Promise<void> {
  if (told === way) return;
  if (way === "hosts") process.env["RELAY_ADDRESS"] = OTHER_DOOR;
  await askPublished();
  if (process.platform === "darwin" && process.env["GITHUB_ACTIONS"] !== "true")
    throw new Error("this changes the computer's own settings");
  tellSystem(way);
  if (way === "hosts" && process.platform === "darwin") shutPublished();
  told = way;
  if (process.platform === "darwin") await Bun.sleep(3_000);
}

export interface OpenedBrowser {
  readonly page: WebDriverPage;
  readonly about: string;
  readonly end: () => Promise<void>;
}

export async function openBrowser(way = process.env["RELAY_WAY"] ?? "pac"): Promise<OpenedBrowser> {
  await openDoor(way);
  await tellOnce(way);
  if (process.env["PERSON"] === "true") {
    const person = new PersonDriver();
    const { browserName, browserVersion } = Object(await person.start()) as Record<string, string>;
    return {
      page: new WebDriverPage(person),
      about: `${browserName} ${browserVersion}`,
      end: async () => void (await person.do("DELETE", "").catch(() => undefined)),
    };
  }
  const program = process.env["BROWSER"] ?? "safaridriver";
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const child = spawn(program, program.endsWith("chromedriver") ? [`--port=${port}`] : ["-p", String(port)], {
    stdio: "ignore",
  });
  driverPid = child.pid;
  const driver = new Driver(`http://127.0.0.1:${port}`);
  const answers = (): Promise<boolean> =>
    fetch(`http://127.0.0.1:${port}/status`).then(
      ({ ok }) => ok,
      () => false,
    );
  const deadline = Date.now() + 30_000;
  // oxlint-disable-next-line no-await-in-loop -- asked until the driver answers
  while (!(await answers())) {
    if (Date.now() > deadline || child.exitCode !== null) throw new Error(`${program} does not answer`);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await Bun.sleep(100);
  }
  const chrome = process.env["CHROME"];
  try {
    const start = () =>
      driver.start(
        chrome === undefined
          ? { browserName: "safari" }
          : {
              browserName: "chrome",
              "goog:chromeOptions": {
                binary: chrome,
                args: [
                  "--headless=new",
                  "--no-sandbox",
                  // Chromium asks before a public page may reach this computer; Safari does not.
                  "--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets",
                  way === "hosts"
                    ? `--host-resolver-rules=${PORTS.map((at) => `MAP ${RELAY}:${at} 127.0.0.1:${at + Number(process.env["PORT_SHIFT"] ?? "0")}`).join(",")}`
                    : `--proxy-pac-url=http://127.0.0.1:${PAC}/line.pac`,
                ],
              },
            },
      );
    // Safari itself sometimes does not come up on a new machine; that is said, and is no part of what is checked.
    const got = Object(
      await start().catch((error: unknown) => {
        console.log(`the browser did not start, once more: ${String(error).slice(0, 120)}`);
        return start();
      }),
    ) as { browserName?: string; browserVersion?: string };
    await driver.do("POST", "/window/rect", { x: 0, y: 0, width: 1200, height: 800 });
    return {
      page: new WebDriverPage(driver),
      about: `${got.browserName} ${got.browserVersion}`,
      end: async () => {
        await driver.do("DELETE", "").catch(() => undefined);
        child.kill();
      },
    };
  } catch (error) {
    child.kill();
    throw error;
  }
}
