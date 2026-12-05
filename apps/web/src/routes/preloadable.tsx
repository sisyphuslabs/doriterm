import { lazy, type ComponentType, type JSX } from "react";

/** A component whose code can start loading before it is first drawn (#3459 S5). */
export interface Preloadable<P extends object> {
  /** Starts loading the code (once; later calls return the same promise). */
  readonly preload: () => Promise<ComponentType<P>>;
  /** Draws the component, suspending only while its code is still loading. */
  readonly Component: (props: P) => JSX.Element;
}

export function preloadable<P extends object>(load: () => Promise<ComponentType<P>>): Preloadable<P> {
  let loading: Promise<ComponentType<P>> | undefined;
  const preload = (): Promise<ComponentType<P>> => (loading ??= load());
  const Lazy = lazy(async () => ({ default: await preload() }));
  function Component(props: P): JSX.Element {
    return <Lazy {...props} />;
  }
  return { preload, Component };
}
