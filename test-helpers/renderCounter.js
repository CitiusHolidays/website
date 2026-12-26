/**
 * Counts component renders the way React DevTools does: install before react-dom is imported, then
 * read which components did work in the commits since the last `take()`. Needs no code in the app.
 */
export function installRenderCounter(target = globalThis) {
  const PERFORMED_WORK = 1;
  let shown = new Set();
  let counts = new Map();
  const visit = (fiber, seen) => {
    for (let node = fiber; node; node = node.sibling) {
      seen.add(node);
      const component = node.type?.render ?? node.type?.type ?? node.type;
      const name = component?.displayName ?? component?.name;
      // biome-ignore lint/suspicious/noBitwiseOperators: fiber flags are a bit field.
      const worked = (node.flags & PERFORMED_WORK) !== 0;
      if (name && worked && !shown.has(node)) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      visit(node.child, seen);
    }
  };
  target.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    inject: () => 1,
    onCommitFiberRoot: (_id, root) => {
      const seen = new Set();
      visit(root.current, seen);
      shown = seen;
    },
    onCommitFiberUnmount: () => undefined,
    supportsFiber: true,
  };
  return {
    /** Renders by component name since the last call. */
    take() {
      const taken = Object.fromEntries(counts);
      counts = new Map();
      return taken;
    },
  };
}
