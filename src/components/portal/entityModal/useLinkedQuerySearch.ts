import { api } from "@convex/_generated/api";
import { useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useEffectEvent, useState } from "react";

type QueryRow = FunctionReturnType<typeof api.crm.queries.listPage>["page"][number];

/** Long enough to finish a word, short enough to feel like typing. */
const TYPING_MS = 250;
const PAGE_SIZE = 50;
/** A page can hold only queries this person may not see, so it reads on, but not without end. */
const MAX_PAGES = 5;
/** Open queries, which are what a proposal is linked to. Decided ones come along and do not count. */
const ENOUGH = 8;
const DECIDED = new Set(["Order Confirmed", "Order Lost"]);
const NOTHING = { failed: false, ids: new Set<string>(), more: false, term: "" };

const isOpen = ({ contractingStatus, salesStatus }: QueryRow) =>
  ![contractingStatus, salesStatus].some((status) => DECIDED.has(status ?? ""));

/**
 * Looks for queries on the server, among all that this person may see, for a form whose own list
 * holds only the rows the page behind it has loaded.
 */
export function useLinkedQuerySearch() {
  const convex = useConvex();
  const [term, setTerm] = useState("");
  const [answer, setAnswer] = useState(NOTHING);
  // Kept from one search to the next: a chosen query needs its row for as long as the form is open.
  const [rows, setRows] = useState<QueryRow[]>([]);
  const wanted = term.trim();

  const search = useEffectEvent(async (text: string, isCurrent: () => boolean) => {
    const found: QueryRow[] = [];
    let cursor: string | null = null;
    let more = true;
    try {
      for (let page = 0; page < MAX_PAGES && found.filter(isOpen).length < ENOUGH; page += 1) {
        const next: FunctionReturnType<typeof api.crm.queries.listPage> =
          // biome-ignore lint/performance/noAwaitInLoops: each page starts where the last one ended.
          await convex.query(api.crm.queries.listPage, {
            paginationOpts: { cursor, numItems: PAGE_SIZE },
            search: text,
          });
        if (!isCurrent()) {
          return;
        }
        found.push(...next.page);
        if (next.isDone) {
          more = false;
          break;
        }
        cursor = next.continueCursor;
      }
      setRows((known) => [
        ...known.filter((row) => !found.some(({ id }) => id === row.id)),
        // Open ones first: a long list opens with only its first few choices.
        ...found.filter(isOpen),
        ...found.filter((row) => !isOpen(row)),
      ]);
      setAnswer({
        failed: false,
        ids: new Set(found.map(({ id }) => String(id))),
        more,
        term: text,
      });
    } catch {
      if (isCurrent()) {
        setAnswer({ failed: true, ids: new Set(), more: false, term: text });
      }
    }
  });

  useEffect(() => {
    if (!wanted) {
      return;
    }
    let current = true;
    const timer = setTimeout(() => search(wanted, () => current), TYPING_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [wanted]);

  const answered = answer.term === wanted;
  return {
    finder: {
      failed: Boolean(wanted) && answered && answer.failed,
      /** What the server found for the words in the box. */
      found: wanted && answered ? answer.ids : NOTHING.ids,
      /** There are matches on the server beyond the ones found here. */
      more: Boolean(wanted) && answered && answer.more,
      onFind: setTerm,
      waiting: Boolean(wanted) && !answered,
    },
    rows,
  };
}
