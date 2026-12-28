import { useValue, ValueStore } from "../storage/value-store.ts";

export interface SidebarFilterState {
  /** The field is out: it was asked for, or it still holds a query. */
  readonly open: boolean;
  readonly query: string;
  /** Counts the asks for the field, so each one puts focus in it even when it is already out. */
  readonly asks: number;
}

/** The sidebar's filter for this window only: a reload starts with the lists whole. */
class SidebarFilterStore extends ValueStore<SidebarFilterState> {
  ask(): void {
    this.set({ ...this.value, open: true, asks: this.value.asks + 1 });
  }
  type(query: string): void {
    this.set({ ...this.value, query });
  }
  close(): void {
    this.set({ ...this.value, open: false, query: "" });
  }
}

export const sidebarFilter = new SidebarFilterStore({ open: false, query: "", asks: 0 });

export const useSidebarFilter = (): SidebarFilterState => useValue(sidebarFilter);
