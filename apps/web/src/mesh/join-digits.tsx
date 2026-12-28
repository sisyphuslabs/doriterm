import { Notice } from "@doriface/ui";

/** The digits this computer's join waits with: a person types them on the computer that made the invite. */
export function JoinDigits({ digits, inviter }: { readonly digits: string; readonly inviter: string }) {
  return (
    <Notice title="Type these six digits where the invite was made">
      <p aria-label="Digits of this computer" data-selectable="all" className="font-mono text-2xl tabular-nums">
        {digits}
      </p>
      <p>{`This computer joins once they are typed on ${inviter}.`}</p>
    </Notice>
  );
}
