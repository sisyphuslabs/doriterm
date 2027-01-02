import type { ConnectionSettings, MemberTarget } from "./settings.ts";
import { normalizeSettings, savedMembers, saveSettings } from "./settings.ts";

/** One change to the paired machines, made on this window's own list and on the one storage holds. */
export type RosterEdit = (members: readonly MemberTarget[]) => readonly MemberTarget[];

export const unchanged: RosterEdit = (members) => members;

/** This window's settings with its paired machines, and the one place that writes them. */
export class SavedRoster {
  #settings: ConnectionSettings;
  /** Whether storage held this window's last write; when it did not, only `#settings` has this window's machines. */
  #kept = true;

  constructor(settings: ConnectionSettings) {
    this.#settings = normalizeSettings(settings);
  }

  get settings(): ConnectionSettings {
    return this.#settings;
  }

  /**
   * Takes `settings` with `roster` made on them, and saves them with `roster` made on the machines storage holds now:
   * another open window may have paired one since this window read them, and a write from here must not unpair it.
   */
  save(settings: ConnectionSettings, roster: RosterEdit = unchanged): void {
    const saved = this.#kept ? savedMembers() : null;
    this.#settings = normalizeSettings({ ...settings, members: roster(settings.members) });
    this.#kept = saveSettings({ ...this.#settings, members: saved === null ? this.#settings.members : roster(saved) });
  }

  /** The paired machines, plus the selected host when the two disagree so it is never left unreachable. */
  paired(): readonly MemberTarget[] {
    const { members, hostId, hostName, hostKey, directUrl } = this.#settings;
    const selected: MemberTarget = { hostId, hostName, hostKey, directUrl };
    if (members.length > 0) {
      return hostId !== "" && !members.some((member) => member.hostId === hostId) ? [selected, ...members] : members;
    }
    // No roster yet: this computer's own host over loopback is the one machine there is. In relay mode with nothing paired
    // there is nothing to dial at all.
    return hostId === "" && this.#settings.mode !== "loopback" ? [] : [selected];
  }

  isPaired(hostId: string): boolean {
    return this.paired().some((member) => member.hostId === hostId);
  }
}
