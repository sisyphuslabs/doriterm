import type { HcConnection } from "@doriface/client";
import type { CachedScreen } from "../storage/screen-cache.ts";

/** The screens an earlier page kept, by the ended connection its workspace is shown on (#3232). */
const screens = new WeakMap<HcConnection, ReadonlyMap<string, CachedScreen>>();

export const holdScreens = (connection: HcConnection, kept: ReadonlyMap<string, CachedScreen>): void =>
  void screens.set(connection, kept);

/** Whether `connection` stands for an earlier page's: nothing can be asked on it, and it never was this page's. */
export const isRemembered = (connection: HcConnection): boolean => screens.has(connection);

export const rememberedScreen = (connection: HcConnection, address: string): CachedScreen | undefined =>
  screens.get(connection)?.get(address);
