import type { KeyProtection } from "@doriface/vault";
import { Button, Field, Input, Notice, Sheet, groupHeadingClass } from "@doriface/ui";
import { Monitor } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { SONIOX_DEFAULTS, type SonioxKey, type VaultMember } from "../vault/mesh-vault.ts";
import { isSonioxHost } from "../voice/soniox-recognizer.ts";
import { meshVault } from "../vault/use-mesh-vault.ts";

interface SonioxFields {
  readonly model: string;
  readonly baseUrl: string;
  readonly members: readonly VaultMember[];
}

interface SonioxKeySheetProps extends SonioxFields {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

const PROTECTION_LABEL: Readonly<Record<KeyProtection, string>> = {
  "os-keystore": "OS key store",
  "non-extractable": "Non-extractable browser key",
  unprotected: "Unprotected key",
};

function validateBaseUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return "Enter an https Base URL, e.g. https://api.soniox.com.";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "Enter a valid https URL.";
  }
  if (parsed.protocol !== "https:") return "Base URL must use https.";
  if (!isSonioxHost(parsed.hostname)) return "Base URL must be a soniox.com address.";
  return undefined;
}

/** Saves the Soniox API key, model, and Base URL into the mesh vault, encrypted on this device before it leaves. */
export function SonioxKeySheet({ open, onOpenChange, ...fields }: SonioxKeySheetProps) {
  const [saving, setSaving] = useState(false);
  return (
    <Sheet title="Soniox API key" side="bottom" open={open} onOpenChange={onOpenChange}>
      {/* The sheet can animate out while a write is pending. Drop the draft immediately, but keep the write in flight. */}
      <SonioxForm
        key={open ? "edit" : "closing"}
        {...fields}
        saving={saving}
        setSaving={setSaving}
        close={() => onOpenChange(false)}
      />
    </Sheet>
  );
}

interface SonioxFormProps extends SonioxFields {
  readonly saving: boolean;
  readonly setSaving: (saving: boolean) => void;
  readonly close: () => void;
}

function SonioxForm({ model: savedModel, baseUrl: savedBaseUrl, members, saving, setSaving, close }: SonioxFormProps) {
  // A pending write can finish while the new form is disabled. Once editing starts, keep that draft together.
  const [draft, setDraft] = useState<SonioxKey>();
  const fields = draft ?? { apiKey: "", model: savedModel, baseUrl: savedBaseUrl };
  const { apiKey, model, baseUrl } = fields;
  const [keyError, setKeyError] = useState<string | undefined>();
  const [urlError, setUrlError] = useState<string | undefined>();
  const [saveError, setSaveError] = useState<string | undefined>();

  const keyId = useId();
  const modelId = useId();
  const urlId = useId();
  const membersId = useId();

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const form = event.currentTarget;
    const trimmedKey = apiKey.trim();
    const nextKeyError = trimmedKey === "" ? "Enter your Soniox API key." : undefined;
    const nextUrlError = validateBaseUrl(baseUrl);
    setKeyError(nextKeyError);
    setUrlError(nextUrlError);
    setSaveError(undefined);
    if (nextKeyError !== undefined || nextUrlError !== undefined) return;

    const trimmedModel = model.trim() || SONIOX_DEFAULTS.model;
    const trimmedUrl = baseUrl.trim();
    setSaving(true);
    try {
      await meshVault.saveSoniox({ apiKey: trimmedKey, model: trimmedModel, baseUrl: trimmedUrl });
      if (form.isConnected) close();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      noValidate
      onSubmit={(event) => void handleSubmit(event)}
      className="mx-auto flex w-full max-w-lg flex-col gap-4"
    >
      <Field
        label="API key"
        htmlFor={keyId}
        hint="Paste the key from the Soniox console. It is encrypted on this device before it leaves."
        error={keyError}
      >
        <Input
          id={keyId}
          type="password"
          mono
          autoComplete="off"
          spellCheck={false}
          value={apiKey}
          invalid={keyError !== undefined}
          disabled={saving}
          onValueChange={(next: string) => {
            setDraft({ ...fields, apiKey: next });
            if (keyError !== undefined) setKeyError(undefined);
          }}
        />
      </Field>
      <Field label="Model" htmlFor={modelId}>
        <Input
          id={modelId}
          mono
          autoComplete="off"
          spellCheck={false}
          value={model}
          disabled={saving}
          onValueChange={(next: string) => setDraft({ ...fields, model: next })}
        />
      </Field>
      <Field label="Base URL" htmlFor={urlId} hint="The key is used only with this address." error={urlError}>
        <Input
          id={urlId}
          type="url"
          mono
          autoComplete="off"
          spellCheck={false}
          value={baseUrl}
          invalid={urlError !== undefined}
          disabled={saving}
          onValueChange={(next: string) => {
            setDraft({ ...fields, baseUrl: next });
            if (urlError !== undefined) setUrlError(undefined);
          }}
        />
      </Field>
      <section aria-labelledby={membersId} className="flex flex-col gap-2">
        <h3 id={membersId} className={groupHeadingClass}>
          Who can open it (mesh members)
        </h3>
        {members.length === 0 ? (
          <p className="text-prose text-muted-foreground">No mesh members listed yet.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {members.map((member) => (
              <li key={member.signPub} className="flex min-h-12 items-center gap-3 px-3 py-2.5">
                <Monitor aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p
                    className={
                      member.self
                        ? "truncate text-base text-foreground"
                        : "truncate font-mono text-base text-foreground"
                    }
                  >
                    {member.self ? "This device" : member.signPub.slice(0, 8)}
                  </p>
                  <p className="text-prose text-pretty text-muted-foreground">
                    {member.opens
                      ? "Holds the vault key"
                      : member.needsUpdate
                        ? "Gets it once Doriterm is updated there"
                        : "Gets it when it next connects"}{" "}
                    · {PROTECTION_LABEL[member.protection]}
                  </p>
                </div>
                <span
                  aria-hidden
                  className={
                    member.opens
                      ? "size-2 shrink-0 rounded-full bg-primary"
                      : "size-2 shrink-0 rounded-full border border-muted-foreground/60"
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-prose text-pretty text-muted-foreground">
        Any connected machine can hand over the encrypted entry; each device decrypts it locally. Machines see only
        ciphertext.
      </p>
      {saveError === undefined ? null : (
        <Notice tone="error" title="Could not save the Soniox key">
          {saveError}
        </Notice>
      )}
      <Button type="submit" variant="primary" loading={saving} className="w-full">
        Save to mesh vault
      </Button>
    </form>
  );
}
