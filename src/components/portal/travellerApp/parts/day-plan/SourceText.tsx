import { PortalCopyButton } from "@/components/motion-ui/copy-button";

const LINES = /[^\n]*\S[^\n]*/g;

/** Text to write the days from: nothing is read out of it, so nothing is put in the plan by mistake. */
export function SourceText({
  help,
  hideLabel = "Show the phone instead",
  onHide,
  text,
  title,
}: {
  help: string;
  hideLabel?: string;
  /** Puts the phone in its place, where there is one. */
  onHide: (() => void) | null;
  text: string;
  title: string;
}) {
  return (
    <section aria-label={title} className="min-w-0">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold text-brand-dark text-sm">{title}</h3>
        <PortalCopyButton
          aria-label={`Copy: ${title}`}
          className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 shrink-0 justify-center"
          value={text}
        />
      </div>
      <div className="mt-2.5 grid max-h-[60vh] max-w-prose gap-2.5 overflow-y-auto text-brand-dark text-sm [overflow-wrap:anywhere]">
        {[...text.matchAll(LINES)].map(({ 0: line, index }) => (
          <p key={`from ${index}`}>{line}</p>
        ))}
      </div>
      <p className="mt-3 text-[length:var(--portal-meta-size)] text-brand-muted">{help}</p>
      {onHide ? (
        <button className="portal-quiet-btn -ml-[0.6rem] text-sm!" onClick={onHide} type="button">
          {hideLabel}
        </button>
      ) : null}
    </section>
  );
}
