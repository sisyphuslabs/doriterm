/** A terminal's address: `t7` on the core that is asked, `machine/t7` on a machine that core added. */

/** The machine an address names, or undefined for the asked core's own terminal. */
export function machineOf(address: string): string | undefined {
  const slash = address.indexOf("/");
  return slash === -1 ? undefined : address.slice(0, slash);
}

/** The terminal's id on its own machine. */
export const localOf = (address: string): string => address.slice(address.indexOf("/") + 1);

/** The address of `local` on `machine`, or on the asked core when `machine` is null or undefined. */
export const qualify = (local: string, machine: string | null | undefined): string =>
  machine === null || machine === undefined ? local : `${machine}/${local}`;
