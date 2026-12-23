import { ChevronRight } from "lucide-react";

/** The page's eight sections, each with its name and the start of its text. */
const SECTIONS = ["w-24", "w-14", "w-10", "w-32", "w-24", "w-36", "w-28", "w-14"];
const BLOCK = "rounded bg-brand-dark/5";
const BOX = "rounded-[var(--portal-control-radius)] bg-brand-dark/5";

/** A field on its way: its name, its box and the line under it. */
function Field({ box, help = "", name }: { box: string; help?: string; name: string }) {
  return (
    <div>
      <div className={`my-0.75 h-3.5 ${name} ${BLOCK}`} />
      <div className={`mt-2.25 ${box} ${BOX}`} />
      {help ? <div className={`mt-2.5 mb-1 h-3 max-w-full ${help} ${BLOCK}`} /> : null}
    </div>
  );
}

/** The way back, the state and the button, in one row or two as the page's own head. */
function Head() {
  return (
    <div className="@container -mx-4 -mt-4 border-brand-border border-b sm:-mx-6 sm:-mt-6 lg:-mt-5">
      <div className="@3xl:flex @3xl:items-center">
        <div className="flex @3xl:min-h-15 min-h-12 flex-1 items-center gap-1 px-4 text-[length:var(--portal-meta-size)] text-brand-muted sm:px-6">
          Destination pages
          <ChevronRight size={14} />
          <span className={`ml-1 h-4 w-28 ${BLOCK}`} />
        </div>
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 @3xl:pb-0 pb-3 sm:px-6">
          <span className={`h-5 w-32 ${BLOCK}`} />
          <span className="flex @md:w-auto w-full gap-2">
            <span className={`pointer-coarse:size-11 size-9 max-lg:size-11 ${BOX}`} />
            <span
              className={`h-9 pointer-coarse:h-11 @md:w-24 @md:flex-none flex-1 max-lg:h-11 ${BOX}`}
            />
          </span>
        </div>
      </div>
    </div>
  );
}

/** One destination page before its text arrives: every part in its place, still empty. */
export function DestinationPageLoading() {
  return (
    <div aria-busy="true" className="@container/part" data-testid="destination-page-loading">
      <p className="sr-only" role="status">
        Loading this destination page…
      </p>
      <div aria-hidden="true">
        <Head />
        <div className="@3xl/part:pt-7 pt-6">
          <div
            className={`h-[calc(var(--portal-record-title-size)*1.25)] w-2/5 max-w-60 ${BLOCK}`}
          />
          <div
            className={`mt-3.5 @[44rem]/part:hidden h-10 pointer-coarse:h-12 w-44 max-md:h-12 max-md:w-full ${BOX}`}
          />
          <div className="mt-5 grid @[44rem]/part:grid-cols-[minmax(0,1fr)_16.75rem] @[64rem]/part:grid-cols-[minmax(0,1fr)_19rem] grid-cols-1 gap-8">
            <div className="@container/fields min-w-0">
              <div className="mb-5 flex @max-[40rem]/fields:min-h-14.75 items-center gap-4">
                <div className={`h-12.5 w-22 shrink-0 ${BOX}`} />
                <div className="min-w-0 flex-1">
                  <div className={`h-4 w-12 ${BLOCK}`} />
                  <div className={`mt-1.5 h-3.5 w-60 max-w-full ${BLOCK}`} />
                </div>
              </div>
              <div className="grid @[40rem]/fields:grid-cols-2 grid-cols-1 items-start gap-x-5 gap-y-4">
                <div className="@[40rem]/fields:col-span-2">
                  <Field box="h-11" name="w-12" />
                </div>
                <Field box="h-27" help="w-36" name="w-24" />
                <Field box="h-11 pointer-coarse:h-14.5" help="w-64" name="w-40" />
              </div>
              <div className="mt-5 border-brand-border border-t">
                {SECTIONS.map((width, index) => (
                  <div
                    className="grid min-h-11.25 @[40rem]/fields:grid-cols-[1.125rem_9.25rem_minmax(0,1fr)] grid-cols-[1.125rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-brand-border border-b py-2.5"
                    // biome-ignore lint/suspicious/noArrayIndexKey: a fixed drawing of empty rows.
                    key={index}
                  >
                    <div className={`size-4.5 ${BLOCK}`} />
                    <div className={`h-4 max-w-full ${width} ${BLOCK}`} />
                    <div
                      className={`@max-[40rem]/fields:col-start-2 @max-[40rem]/fields:h-9 h-4 ${BLOCK}`}
                    />
                  </div>
                ))}
              </div>
            </div>
            <div className="@max-[44rem]/part:hidden">
              <div className={`h-10 ${BOX}`} />
              <div className="mx-auto mt-3 aspect-[402/874] w-[92.5%] rounded-[2rem] bg-brand-dark/5" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
