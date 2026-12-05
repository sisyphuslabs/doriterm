import { Tab, TabList, Tabs } from "@doriface/ui";
import type { InspectorTab } from "@doriface/protocol/panels";
import type { Inspector } from "./use-inspector.ts";

/**
 * A space's inspector column (mockups 01, 02): one more pane card at the trailing end of the tab content, its tabs in
 * a strip on top, the selected tab's body below as the column's one scroller (#3130).
 */
export function InspectorColumn({ inspector }: { readonly inspector: Inspector }) {
  const { tabs, tab, context, readOnly } = inspector;
  return (
    <aside
      aria-label="Inspector"
      data-slot="inspector"
      className="my-2 mr-2 flex w-(--inspector-width) min-w-0 shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-card"
    >
      <Tabs
        value={tab.id}
        onValueChange={(value: InspectorTab) => {
          if (readOnly === null) void context.setState({ tab: value });
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabList aria-label="Inspector tabs" className="px-1.5 py-1.5">
          {tabs.map((each) => (
            <Tab key={each.id} value={each.id} className="rounded-sm">
              {each.label}
            </Tab>
          ))}
        </TabList>
        <div data-slot="inspector-body" className="min-h-0 flex-1 overflow-y-auto">
          {tab.render(context)}
        </div>
      </Tabs>
    </aside>
  );
}
