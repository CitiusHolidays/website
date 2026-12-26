import { useEffect, useState, useSyncExternalStore } from "react";

interface LoadedRows<Row, Request> {
  /** The search and filters that loaded the rows. */
  request: Request;
  rows: Row[];
  /** Who is looking, and at which list: everything that decides which rows they may see. */
  scope: string;
}

/** Who is looking, for a `scope`: rows are never kept from another person, role or permission. */
export function viewerScope(
  access:
    | { email?: string | null; permissions?: readonly string[]; roles?: readonly string[] }
    | null
    | undefined
) {
  return {
    permissions: [...(access?.permissions ?? [])].sort(),
    roles: [...(access?.roles ?? [])].sort(),
    viewer: access?.email,
  };
}

function createLoadedRowsStore<Row, Request>() {
  let loaded: LoadedRows<Row, Request> | null = null;
  return {
    read: () => loaded,
    // Nothing is notified: the remembered rows only matter to the render that starts a new request,
    // and that render reads them itself.
    subscribe: () => () => undefined,
    write: (next: LoadedRows<Row, Request> | null) => {
      loaded = next;
    },
  };
}

/**
 * Keeps the last loaded rows in view while the first page of another search or filter loads.
 * `scope` is null whenever rows must not be shown from memory, which also forgets them. A filter
 * belongs in `request`; anything that decides what this person may see belongs in `scope`.
 */
export function useRowsDuringSearch<Row, Request>({
  request,
  rows,
  scope,
}: {
  request: Request;
  rows: Row[] | undefined;
  scope: null | string;
}) {
  const [store] = useState(() => createLoadedRowsStore<Row, Request>());
  const last = useSyncExternalStore(store.subscribe, store.read, store.read);

  useEffect(() => {
    if (scope !== null && rows) {
      store.write({ request, rows, scope });
    } else if (store.read()?.scope !== scope) {
      store.write(null);
    }
  }, [request, rows, scope, store]);

  const kept = !rows && last !== null && last.scope === scope && last.rows.length > 0 ? last : null;
  return {
    request: kept ? kept.request : request,
    rows: rows ?? kept?.rows,
    updating: kept !== null,
  };
}
