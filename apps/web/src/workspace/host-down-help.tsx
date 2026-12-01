import { Button } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { useHostDownWhy, useHostNeedsPerson } from "./host-down.ts";
import { firstSentence } from "./first-sentence.ts";
import { PHONE_LINE, PHONE_LINE_TEXT } from "./phone-line.ts";

/** The one thing a person can do for a host that no redial will reach: change what this device connects to. */
function SettingsAction({ className = "" }: { readonly className?: string }) {
  return (
    <Button size="sm" variant="secondary" className={className} render={<Link to="/settings" />}>
      Settings
    </Button>
  );
}

/**
 * Past the grace, why the host cannot be reached, said small and outside the terminal (#2464): in the status bar on a
 * desktop, in one line under the header on a phone, the whole sentence in its tooltip. The page keeps redialing by
 * itself, so a redial is never offered; only a failure no redial can fix (this device unpaired, a core to update, a
 * token refused) offers Settings, where it is fixed.
 */
export function HostDownHelp({ phone = false }: { readonly phone?: boolean }) {
  const why = useHostDownWhy();
  const needsPerson = useHostNeedsPerson();
  if (why === null) return null;
  if (phone) {
    return (
      <div className={PHONE_LINE} data-host-down>
        <p className={PHONE_LINE_TEXT}>
          <span className="min-w-0 truncate" title={why}>
            {firstSentence(why)}
          </span>
        </p>
        {needsPerson ? <SettingsAction className="-my-1 shrink-0" /> : null}
      </div>
    );
  }
  return (
    <span data-host-down className="flex shrink-0 items-center gap-2">
      <span className="text-xs whitespace-nowrap text-foreground" title={why} aria-label={why}>
        {firstSentence(why)}
      </span>
      {needsPerson ? <SettingsAction /> : null}
    </span>
  );
}
