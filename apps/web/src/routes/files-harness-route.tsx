import { cn, IconButton } from "@doriface/ui";
import { Folder, GitBranch, Monitor, Search, SquareTerminal } from "lucide-react";
import { useState } from "react";
import { FileTreeView } from "../files/file-tree-view.tsx";
import { fixturePhoneTree, fixtureTree } from "../files/files-fixture.ts";
import { PhoneFiles } from "../files/phone-files.tsx";

const params = new URLSearchParams(location.search);
const phase = (params.get("phase") ?? "read") as "read" | "reading" | "failed";

function InspectorFrame() {
  const [selected, setSelected] = useState<string | null>("src/deploy.ts");
  return (
    <div className="flex h-dvh justify-end bg-canvas p-2">
      <aside
        aria-label="Inspector"
        className="flex w-[300px] min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card"
      >
        <div className="flex h-10 shrink-0 items-center gap-1 px-2">
          {["Files", "Changes", "Worktrees"].map((tab) => (
            <span
              key={tab}
              className={cn(
                "rounded-sm px-2.5 py-1 text-sm text-muted-foreground",
                tab === "Files" && "bg-raised text-foreground",
              )}
            >
              {tab}
            </span>
          ))}
          <IconButton label="Filter files" className="ml-auto" icon={<Search />} onClick={() => {}} />
        </div>
        <FileTreeView tree={fixtureTree(["src"], phase)} rootName="website" selected={selected} onOpen={setSelected} />
      </aside>
    </div>
  );
}

const TABS = [
  ["Terminals", SquareTerminal],
  ["Files", Folder],
  ["Changes", GitBranch],
  ["Devices", Monitor],
] as const;

function PhoneFrame() {
  return (
    <div className="flex h-dvh flex-col bg-canvas">
      <PhoneFiles
        tree={phase === "read" ? fixturePhoneTree() : fixtureTree([], phase)}
        title="website"
        where="build-box · ~/website"
        recent={{ path: "src/deploy.ts", detail: "Modified 2m ago · opened last on studio" }}
        onBack={() => {}}
        onSearch={() => {}}
        onEntry={() => {}}
        onRecent={() => {}}
      />
      <nav
        aria-label="Sections"
        className="flex shrink-0 border-t border-border bg-chrome px-2 pt-1 pb-[max(0.25rem,var(--safe-bottom))]"
      >
        {TABS.map(([label, Icon]) => (
          <span
            key={label}
            aria-current={label === "Files" ? "page" : undefined}
            className="flex min-h-(--control) flex-1 flex-col items-center justify-center gap-0.5 text-2xs font-normal text-muted-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
          >
            <Icon aria-hidden className="size-5" />
            {label}
          </span>
        ))}
      </nav>
    </div>
  );
}

/** Temporary (until the inspector registry lands, CONTRACT C1): the Files tab and the phone Files screen on fixtures. */
export function FilesHarnessRoute() {
  return params.get("screen") === "phone" ? <PhoneFrame /> : <InspectorFrame />;
}
