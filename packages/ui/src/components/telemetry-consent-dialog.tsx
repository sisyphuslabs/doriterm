import { useState } from "react";
import { cn } from "../lib/cn.ts";
import { Button } from "./button.tsx";
import { Dialog } from "./dialog.tsx";
import { Switch } from "./switch.tsx";

export interface TelemetryConsentChoice {
  readonly usageAnalytics: "accepted" | "declined";
  readonly crashReporting: "accepted" | "declined";
}

export interface TelemetryConsentDialogProps {
  readonly open: boolean;
  readonly privacyUrl: string;
  readonly telemetryUrl: string;
  readonly usageDisabledReason?: string | undefined;
  readonly crashDisabledReason?: string | undefined;
  readonly onOpenLink?: (href: string) => void;
  readonly onSubmit: (choice: TelemetryConsentChoice) => void;
  readonly onDeclineAll: () => void;
}

/**
 * One-time first-run telemetry and diagnostics choice modal (Policy A, #3471).
 *
 * Non-dismissable until a choice is recorded (`alert` dialog): nothing is sent before the person answers, and
 * Decline all turns everything off in one click.
 */
export function TelemetryConsentDialog({
  open,
  privacyUrl,
  telemetryUrl,
  usageDisabledReason,
  crashDisabledReason,
  onOpenLink,
  onSubmit,
  onDeclineAll,
}: TelemetryConsentDialogProps) {
  // Both start off: sharing is something the person turns on, never something they have to find and turn off.
  const [usageOn, setUsageOn] = useState(false);
  const [crashOn, setCrashOn] = useState(false);
  const [refused, setRefused] = useState(false);

  const effectiveUsage = usageDisabledReason === undefined && usageOn;
  const effectiveCrash = crashDisabledReason === undefined && crashOn;
  const primaryLabel = effectiveUsage || effectiveCrash ? "Allow selected" : "Continue without sending";

  const linkProps = (href: string) =>
    onOpenLink === undefined
      ? { href, target: "_blank", rel: "noopener noreferrer" }
      : {
          href,
          onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
            event.preventDefault();
            onOpenLink(href);
          },
        };

  return (
    <Dialog
      open={open}
      alert
      onOpenChange={(next) => {
        if (!next) setRefused(true);
      }}
      title="Diagnostics and usage analytics"
      description="Choose what Doriterm may share to improve reliability. Terminal output, commands, file paths, keys, and secrets are never collected."
      className="w-[min(32rem,calc(100%-2rem))]"
      actions={
        <>
          <Button variant="secondary" onClick={onDeclineAll}>
            Decline all
          </Button>
          <Button
            variant="primary"
            onClick={() =>
              onSubmit({
                usageAnalytics: effectiveUsage ? "accepted" : "declined",
                crashReporting: effectiveCrash ? "accepted" : "declined",
              })
            }
          >
            {primaryLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
          <div className="flex items-start justify-between gap-4 p-3.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">Usage analytics</p>
              <p className="mt-0.5 text-xs leading-5 text-pretty text-muted-foreground">
                Anonymous app launch, pairing, session, and mesh events sent over OTLP to t.omo.dev using a random
                install ID.
              </p>
              {usageDisabledReason === undefined ? null : (
                <p className="mt-1 text-xs text-muted-foreground">{usageDisabledReason}</p>
              )}
            </div>
            <Switch
              aria-label="Usage analytics"
              checked={effectiveUsage}
              disabled={usageDisabledReason !== undefined}
              onCheckedChange={(checked) => setUsageOn(checked)}
            />
          </div>
          <div className="flex items-start justify-between gap-4 p-3.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">Crash reports</p>
              <p className="mt-0.5 text-xs leading-5 text-pretty text-muted-foreground">
                Error and crash diagnostics only, with a random id made for crash reports only. Performance traces,
                terminal buffers, and IP addresses are never sent.
              </p>
              {crashDisabledReason === undefined ? null : (
                <p className="mt-1 text-xs text-muted-foreground">{crashDisabledReason}</p>
              )}
            </div>
            <Switch
              aria-label="Crash reports"
              checked={effectiveCrash}
              disabled={crashDisabledReason !== undefined}
              onCheckedChange={(checked) => setCrashOn(checked)}
            />
          </div>
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          Read our{" "}
          <a
            {...linkProps(privacyUrl)}
            className="text-foreground underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Privacy Policy
          </a>{" "}
          and{" "}
          <a
            {...linkProps(telemetryUrl)}
            className="text-foreground underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Telemetry Notice
          </a>
          .
        </p>
        <p
          data-consent-hint=""
          className={cn(
            "text-xs leading-5 transition-colors",
            refused ? "font-medium text-foreground" : "text-muted-foreground",
          )}
        >
          Nothing is sent until you choose. You can change your choice or delete your data anytime in Settings &gt;
          Privacy.
        </p>
      </div>
    </Dialog>
  );
}
