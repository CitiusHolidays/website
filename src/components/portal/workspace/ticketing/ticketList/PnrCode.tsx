import { PortalCopyButton } from "@/components/motion-ui/copy-button";

function CopyPnr({ className = "", code }: { className?: string; code: string }) {
  return (
    <PortalCopyButton
      aria-label={`Copy PNR ${code}`}
      className={`justify-center max-md:min-h-11 max-md:min-w-11 ${className}`}
      value={code}
    />
  );
}

/** A booking reference with a button to copy it. */
export function PnrCode({ code }: { code: string }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span className="tabular-nums">{code}</span>
      <CopyPnr code={code} />
    </span>
  );
}

/**
 * A booking reference with its flight on a quiet line under it. The copy button keeps to the end of
 * the cell, so it stays in one place down the list.
 */
export function PnrWithFlight({ code, flight }: { code: string; flight: string }) {
  return (
    <span className="grid grid-cols-[auto_1fr] items-center gap-x-1 leading-[1.125rem] md:grid-cols-[minmax(0,1fr)_auto]">
      <span className="tabular-nums">{code}</span>
      <CopyPnr className={`justify-self-start ${flight ? "md:row-span-2" : ""}`} code={code} />
      {flight ? (
        <span
          className="text-[length:var(--portal-meta-size)] text-brand-muted max-md:col-span-2 md:truncate"
          title={flight}
        >
          {flight}
        </span>
      ) : null}
    </span>
  );
}
