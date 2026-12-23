/**
 * get.doriterm.com on this computer, for one release that is not published. The app is not told about it: it reaches the
 * real name through a proxy that knows only this server, so an app started with the proxy in its environment, or started
 * again by its own update, can reach nothing else.
 */
import { signRelease } from "@doriface/crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer as createProxy } from "node:http";
import { createServer, type Server } from "node:https";
import { connect, type AddressInfo } from "node:net";
import { basename, join } from "node:path";
import { E2E_RELEASE_SECRET } from "../../e2e/release-secret.ts";

const HOST = "get.doriterm.com";

export interface LocalFeed {
  /** The environment of an app that finds this release as its update. */
  readonly env: Readonly<Record<string, string>>;
  /** What the first start needs besides: this server's certificate is its own. */
  readonly args: readonly string[];
  /** Every path the app asked for here, and every other address it was refused. */
  readonly asked: readonly string[];
  readonly refused: readonly string[];
  close(): void;
}

const listen = (server: { listen(port: number, host: string, done: () => void): unknown; address(): unknown }) =>
  new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)),
  );

export async function localFeed(image: string, version: string, sha256: string, scratch: string): Promise<LocalFeed> {
  const [key, cert] = [join(scratch, "key.pem"), join(scratch, "cert.pem")];
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "2",
      "-subj",
      `/CN=${HOST}`,
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  const name = basename(image);
  const sums = Buffer.from(`${sha256}  ${name}\n`);
  // As the get Worker composes it: the file's path starts with its version.
  const linux = process.arch === "arm64" ? "latest-linux-arm64.yml" : "latest-linux.yml";
  const list = process.platform === "win32" ? "latest.yml" : process.platform === "darwin" ? "latest-mac.yml" : linux;
  const feed = readFileSync(join(image, "..", list), "utf8").replaceAll(/(url|path): (?=Doriterm)/g, `$1: ${version}/`);
  const texts: Readonly<Record<string, string | Buffer>> = {
    [`/desktop/stable/${list}`]: feed,
    [`/v/${version}/SHA256SUMS.txt`]: sums,
    [`/v/${version}/SHA256SUMS.txt.sig`]: signRelease(sums, E2E_RELEASE_SECRET),
  };
  const asked: string[] = [];
  const refused: string[] = [];
  const server: Server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (request, response) => {
    const path = new URL(request.url ?? "/", `https://${HOST}`).pathname;
    asked.push(path);
    const text = texts[path];
    if (text !== undefined) response.end(text);
    else if (path === `/desktop/stable/${version}/${name}`) {
      // The whole file, whatever part was asked for: a server may, and the app then downloads it in full.
      response.writeHead(200, { "content-length": statSync(image).size });
      createReadStream(image).pipe(response);
    } else response.writeHead(404).end();
  });
  const port = await listen(server);
  const proxy = createProxy((_request, response) => response.writeHead(403).end());
  proxy.on("connect", (request, client) => {
    client.on("error", () => client.destroy());
    if (request.url !== `${HOST}:443`) {
      refused.push(request.url ?? "");
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const upstream = connect(port, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 Connection established\r\n\r\n");
      upstream.pipe(client).pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
  });
  const at = `http://127.0.0.1:${await listen(proxy)}`;
  return {
    env: { https_proxy: at, http_proxy: at, HTTPS_PROXY: at, HTTP_PROXY: at, no_proxy: "127.0.0.1,localhost" },
    // Chromium reads the proxy from the environment on Linux only.
    args: ["--ignore-certificate-errors", `--proxy-server=${at}`],
    asked,
    refused,
    close: () => {
      server.closeAllConnections();
      server.close();
      proxy.close();
    },
  };
}
