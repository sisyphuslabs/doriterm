import { cn, IconButton, Tab, TabList, Tabs } from "@doriface/ui";
import type { InspectorTab } from "@doriface/protocol/panels";
import { X } from "lucide-react";
import type { Inspector } from "./use-inspector.ts";

export interface InspectorColumnProps {
  readonly inspector: Inspector;
  /** Renders full-height inside the medium-tier overlay drawer with a close button. */
  readonly drawer?: boolean;
  readonly onClose?: () => void;
}

/**
 * A space's inspector column (mockups 01, 02): one more pane card at the trailing end of the tab content, its tabs in
 * a strip on top, the selected tab's body below as the column's one scroller (#3130).
 */
export function InspectorColumn({ inspector, drawer = false, onClose }: InspectorColumnProps) {
  const { tabs, tab, context, readOnly } = inspector;
  return (
    <aside
      aria-label="Inspector"
      data-slot="inspector"
      className={cn(
        "flex min-w-0 shrink-0 flex-col overflow-hidden bg-card",
        drawer
          ? "h-full w-full border-l border-border shadow-overlay"
          : "my-2 mr-2 w-(--inspector-width) rounded-lg border border-border",
      )}
    >
      <Tabs
        value={tab.id}
        onValueChange={(value: InspectorTab) => {
          if (readOnly === null) void context.setState({ tab: value });
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        {drawer && onClose !== undefined ? (
          <div className="flex items-center justify-between gap-1 border-b border-border pr-1.5">
            <div className="min-w-0 flex-1 [&>[data-tab-overflow]]:border-b-0">
              <TabList aria-label="Inspector tabs" className="px-1.5 py-1.5">
                {tabs.map((each) => (
                  <Tab key={each.id} value={each.id} className="rounded-sm">
                    {each.label}
                  </Tab>
                ))}
              </TabList>
            </div>
            <IconButton label="Close inspector" icon={<X />} onClick={onClose} />
          </div>
        ) : (
          <TabList aria-label="Inspector tabs" className="px-1.5 py-1.5">
            {tabs.map((each) => (
              <Tab key={each.id} value={each.id} className="rounded-sm">
                {each.label}
              </Tab>
            ))}
          </TabList>
        )}
        <div data-slot="inspector-body" className="min-h-0 flex-1 overflow-y-auto">
          {tab.render(context)}
        </div>
      </Tabs>
    </aside>
  );
}
