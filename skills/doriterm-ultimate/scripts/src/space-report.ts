import type { Snapshot } from "./commit.ts";
import { openerOf, type Opener } from "./terminals.ts";

export type SpaceReport = {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly tabs: readonly {
    readonly id: string;
    readonly name: string;
    readonly terminals: readonly {
      readonly address: string;
      readonly name: string | undefined;
      readonly status: string | undefined;
      readonly known: boolean;
      /** Who opened it; undefined for one the core no longer knows. */
      readonly opener: Opener | undefined;
      readonly protected: boolean;
    }[];
  }[];
};

export const report = (snap: Snapshot): readonly SpaceReport[] =>
  snap.spaces.map((space) => ({
    id: space.id,
    name: space.name,
    folder: space.folder,
    tabs: space.tabs.map((tab) => ({
      id: tab.id,
      name: tab.name,
      terminals: tab.terminals.map((address) => {
        const live = snap.terminals.get(address);
        return {
          address,
          name: live?.name,
          status: live?.status ?? live?.state,
          known: live !== undefined,
          opener: live === undefined ? undefined : openerOf(live),
          protected: live === undefined || openerOf(live) === "person",
        };
      }),
    })),
  }));
