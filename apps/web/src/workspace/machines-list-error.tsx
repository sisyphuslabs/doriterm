import { Notice, TechnicalDetails } from "@doriface/ui";

/**
 * machine.list failed while this device's link to the host is up: plain words first, the host's own answer behind
 * Details (#545, #3439). While the link itself is down the connection notice says so, and this is not shown.
 */
export function MachinesListError({ cause, className }: { readonly cause: string; readonly className?: string }) {
  return (
    <Notice tone="error" title="Could not list the machines" {...(className === undefined ? {} : { className })}>
      The host did not answer with its machines. It tries again when they change, or reload the page.
      <TechnicalDetails details={cause} label="the machine list" className="mt-2" />
    </Notice>
  );
}
