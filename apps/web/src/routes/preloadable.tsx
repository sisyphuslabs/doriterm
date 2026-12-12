import { use, type ComponentType, type JSX } from "react";

/** A component whose code can start loading before it is first drawn (#3459 S5). */
export interface Preloadable<P extends object> {
  /**
   * Starts loading the code (once; later calls return the same promise). A load that fails stays failed, as React.lazy's
   * does: the error boundary shows it and a reload loads again, so a chunk that cannot load is not requested in a loop.
   */
  readonly preload: () => Promise<ComponentType<P>>;
  /** Draws the component, suspending only while its code is still loading. */
  readonly Component: (props: P) => JSX.Element;
}

/**
 * React.lazy suspends on its first draw even when its code has loaded, and the fallback it commits holds the real screen
 * back by React's 300 ms Suspense throttle. use() reads a promise that carries its settled status in the same draw, so the
 * status is stamped on the promise as it settles.
 */
function settling<T>(promise: Promise<T>): Promise<T> {
  // The handlers return nothing: returning the promise itself would make the derived promise adopt a rejection that
  // nobody handles.
  promise.then(
    (value) => void Object.assign(promise, { status: "fulfilled", value }),
    (reason: unknown) => void Object.assign(promise, { status: "rejected", reason }),
  );
  return promise;
}

export function preloadable<P extends object>(load: () => Promise<ComponentType<P>>): Preloadable<P> {
  let loading: Promise<ComponentType<P>> | undefined;
  const preload = (): Promise<ComponentType<P>> => (loading ??= settling(load()));
  function Component(props: P): JSX.Element {
    const Loaded = use(preload());
    return <Loaded {...props} />;
  }
  return { preload, Component };
}
