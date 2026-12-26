import { useValue, ValueStore } from "../storage/value-store.ts";

/**
 * Whether start-up has read what this device is joined to and started its connection. Until then the connection reads
 * `unconfigured` because nothing has been loaded, not because nothing is joined, so a screen that chooses between the
 * workspace and Join a mesh waits for this (#3022).
 */
export class BootState extends ValueStore<boolean> {
  constructor() {
    super(false);
  }

  get settled(): boolean {
    return this.value;
  }

  settle(): void {
    this.set(true);
  }
}

export const bootState = new BootState();

export const useBootSettled = (state: BootState = bootState): boolean => useValue(state);
