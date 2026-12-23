import { SkeletonMobileCards, SkeletonTable } from "@/components/motion-ui/skeleton";
import type { ListBody } from "./listBodies";

/** One table page. */
const ROW_COUNT = 25;

function LoadingBlock({ className }: { className: string }) {
  return (
    <div
      aria-hidden
      className={`rounded-md bg-brand-light motion-safe:animate-pulse ${className}`}
    />
  );
}

/** A table's place: its rows from a tablet up, and its cards on a phone. */
export function TableLoading({
  columnCount,
  rowCount = ROW_COUNT,
}: {
  columnCount: number;
  rowCount?: number;
}) {
  return (
    <div>
      <SkeletonMobileCards />
      <div className="hidden md:block">
        <SkeletonTable columnCount={columnCount} rowCount={rowCount} />
      </div>
    </div>
  );
}

/** The head every list page shares: a title row, then the search and, below it on a phone, the controls. */
export function ListHeadLoading({
  longTitle = false,
  note = false,
  phoneControls = true,
  search = true,
}: {
  /** On a phone the title breaks into two lines beside its buttons. */
  longTitle?: boolean;
  /** From a tablet up the page says in one line what it is for. */
  note?: boolean;
  /** False where a phone shows the search alone. */
  phoneControls?: boolean;
  search?: boolean;
}) {
  return (
    <div className="portal-list-head -mt-3 mb-4 grid gap-3 border-brand-border border-b bg-white py-3">
      <div
        className={`flex h-(--portal-toolbar-height) items-center ${longTitle ? "max-md:h-11.5" : ""}`}
      >
        <LoadingBlock className="h-5 w-40" />
      </div>
      {note ? (
        <div className="-mt-2 flex h-5 items-center max-md:hidden">
          <LoadingBlock className="h-3.5 w-full max-w-3xl" />
        </div>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-2 md:flex-nowrap">
        {search ? (
          <LoadingBlock className="h-[var(--portal-toolbar-height)] min-w-20 flex-1 max-md:basis-full md:max-w-72" />
        ) : null}
        <LoadingBlock
          className={`h-[var(--portal-toolbar-height)] w-11 shrink-0 md:w-24 ${phoneControls ? "" : "max-md:hidden"}`}
        />
        {search ? (
          <LoadingBlock
            className={`ms-auto h-[var(--portal-toolbar-height)] w-11 shrink-0 md:w-28 ${phoneControls ? "" : "max-md:hidden"}`}
          />
        ) : null}
      </div>
    </div>
  );
}

/** The content of a list page below its head. */
export function ListBodyLoading({ columnCount, figures = false, viewSwitch = false }: ListBody) {
  return (
    <div>
      {viewSwitch ? <LoadingBlock className="mb-4 h-[2.625rem] w-64 max-md:h-[3.125rem]" /> : null}
      {figures ? (
        <div className="mb-4 flex h-[6.5625rem] items-center md:h-[4.125rem] xl:h-9">
          <LoadingBlock className="h-3.5 w-full max-w-3xl" />
        </div>
      ) : null}
      <TableLoading columnCount={columnCount} />
    </div>
  );
}

/** Holds the place of a list head and its full-width table while their route loads. */
export function ListLoadingPanel({
  longTitle,
  note,
  phoneControls,
  title,
  ...body
}: ListBody & {
  longTitle?: boolean;
  note?: boolean;
  phoneControls?: boolean;
  title: string;
}) {
  return (
    <section aria-busy="true" aria-label={`Loading ${title}`}>
      <div className="sr-only" role="status">
        Loading {title}
      </div>
      <ListHeadLoading longTitle={longTitle} note={note} phoneControls={phoneControls} />
      <ListBodyLoading {...body} />
    </section>
  );
}
