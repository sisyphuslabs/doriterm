import { randomBytes } from "node:crypto";
import { DoritermError, REPORT_HC } from "./errors.ts";
import { count, isRaw, list, rawOf, text, type Raw } from "./json.ts";
import { onOf, type Rpc } from "./rpc.ts";

export const APP_DOC = "herdr-app";

export type TabView = {
  readonly id: string;
  readonly name: string;
  readonly terminals: readonly string[];
  readonly raw: Raw;
};

export type SpaceView = {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly tabs: readonly TabView[];
  readonly raw: Raw;
};

export type AppDoc = { readonly version: number; readonly value: Raw };

export const idOf = (raw: Raw): string => text(raw, "id") ?? "";

export const newId = (prefix: "sp" | "tb" | "p"): string =>
  `${prefix}${randomBytes(16).toString("hex")}`;

export const terminalsIn = (node: unknown): readonly string[] => {
  if (!isRaw(node)) return [];
  const own = text(rawOf(node["content"]), "terminal");
  return [...(own === undefined ? [] : [own]), ...list(node, "children").flatMap(terminalsIn)];
};

export const tabFor = (name: string, terminal: string, id: string = newId("tb")): Raw => ({
  id,
  name,
  root: {
    id,
    type: "row",
    children: [{ id: newId("p"), type: "block", content: { terminal } }],
  },
});

export const spaceFor = (name: string, folder = "", id: string = newId("sp")): Raw => ({
  id,
  name,
  folder,
  tabs: [],
});

const tabView = (raw: Raw): TabView => ({
  id: idOf(raw),
  name: text(raw, "name") ?? "",
  terminals: terminalsIn(raw["root"]),
  raw,
});

export const viewOf = (value: Raw): readonly SpaceView[] =>
  list(value, "spaces")
    .filter(isRaw)
    .map((raw) => ({
      id: idOf(raw),
      name: text(raw, "name") ?? "",
      folder: text(raw, "folder") ?? "",
      tabs: list(raw, "tabs").filter(isRaw).map(tabView),
      raw,
    }));

const versionIn = (method: string, reply: Raw): number => {
  const version = count(reply, "version");
  if (version === undefined) {
    throw new DoritermError("bad_reply", `${method} ${APP_DOC} returned no version`, REPORT_HC);
  }
  return version;
};

export const readDoc = async (rpc: Rpc, machine: string): Promise<AppDoc> => {
  const reply = rawOf(await rpc("doc.get", { name: APP_DOC, ...onOf(machine) }));
  return { version: versionIn("doc.get", reply), value: rawOf(reply["value"]) };
};

/** Replaces the document while it is still at `doc.version`; returns the version it is at now. */
export const writeDoc = async (rpc: Rpc, machine: string, doc: AppDoc): Promise<number> => {
  const reply = await rpc("doc.set", {
    name: APP_DOC,
    version: doc.version,
    value: doc.value,
    ...onOf(machine),
  });
  return versionIn("doc.set", rawOf(reply));
};
