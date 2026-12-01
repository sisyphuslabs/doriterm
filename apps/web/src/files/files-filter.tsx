import { Input } from "@doriface/ui";
import { useEffect, useRef, useState } from "react";

/**
 * The Files filter: what the person types shows at once and is saved to the space's inspector state; a filter another
 * device or an agent writes (dt.files.filter) replaces the field, while the person's own write coming back changes nothing.
 */
export function useFilesFilter(saved: string | undefined, write: (filter: string) => void) {
  const [typed, setTyped] = useState(saved ?? "");
  const wrote = useRef(saved ?? "");
  useEffect(() => {
    const incoming = saved ?? "";
    if (incoming === wrote.current) return;
    wrote.current = incoming;
    setTyped(incoming);
  }, [saved]);
  const change = (next: string): void => {
    setTyped(next);
    wrote.current = next;
    write(next);
  };
  return { typed, change };
}

export function FilesFilterField({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (next: string) => void;
}) {
  return (
    <div className="shrink-0 px-2 pt-2 pb-1">
      <Input
        type="search"
        aria-label="Filter files"
        placeholder="Filter files"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value !== "") {
            event.preventDefault();
            onChange("");
          }
        }}
      />
    </div>
  );
}
