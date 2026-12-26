"use client";

import { Loader2, Minus, Plus, RotateCw, Scan } from "lucide-react";
import dynamic from "next/dynamic";
import { type ReactNode, useState } from "react";
import type { PreviewViewerController } from "@/components/portal/document-preview/DocumentPreviewRenderers";
import { Button } from "@/components/ui/application-button";
import { driveFileUrl } from "./passportNameScanPresentation";
import type { PassportCheckScan } from "./usePassportCheck";

function PaneNote({ children }: { children: ReactNode }) {
  return (
    <div className="grid h-full min-h-40 place-items-center p-6 text-center text-brand-muted text-sm">
      {children}
    </div>
  );
}

function PaneLoading() {
  return (
    <PaneNote>
      <p className="flex items-center gap-2" role="status">
        <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />
        Loading the scan…
      </p>
    </PaneNote>
  );
}

/** The viewer that Decrypt & View uses. It loads when the first scan is shown. */
const ScanRenderer = dynamic(
  () =>
    import("@/components/portal/document-preview/DocumentPreviewRenderers").then(
      (module) => module.DocumentPreviewRenderer
    ),
  { loading: PaneLoading, ssr: false }
);

const VIEW_BUTTON =
  "grid min-h-11 min-w-11 place-items-center rounded-md text-brand-dark hover:bg-brand-light lg:min-h-9 lg:min-w-9";

function ScanTools({ viewer }: { viewer: PreviewViewerController }) {
  const { fitPage, rotateClockwise, zoomIn, zoomOut } = viewer;
  const tools = [
    { Icon: Minus, label: "Zoom out", run: zoomOut },
    { Icon: Plus, label: "Zoom in", run: zoomIn },
    { Icon: Scan, label: "Fit the scan", run: fitPage },
    ...(rotateClockwise ? [{ Icon: RotateCw, label: "Turn the scan", run: rotateClockwise }] : []),
  ];
  return (
    <fieldset aria-label="Scan view" className="flex shrink-0 justify-end gap-1 px-2 pt-2">
      {tools.map(({ Icon, label, run }) => (
        <Button
          aria-label={label}
          className={VIEW_BUTTON}
          key={label}
          onClick={() => run()}
          title={label}
          type="button"
        >
          <Icon aria-hidden="true" size={16} />
        </Button>
      ))}
    </fieldset>
  );
}

const ignore = () => undefined;

function ShownScan({
  onFailed,
  scan: { file, objectUrl },
}: {
  onFailed: () => void;
  scan: Extract<PassportCheckScan, { status: "ready" }>;
}) {
  const [viewer, setViewer] = useState<PreviewViewerController | null>(null);
  return (
    <div className="flex h-full min-h-0 flex-col">
      {viewer ? <ScanTools viewer={viewer} /> : null}
      <div className="min-h-0 flex-1 overflow-hidden">
        <ScanRenderer
          bytes={file.bytes}
          fileName={file.fileName}
          kind={file.kind}
          mimeType={file.mimeType}
          objectUrl={objectUrl}
          onController={setViewer}
          onDetail={ignore}
          onError={onFailed}
          onPosition={ignore}
          onWarning={ignore}
          searchQuery=""
        />
      </div>
    </div>
  );
}

/** The CRM stores no scan. Where the details were read from one in Google Drive, that one is offered. */
function NoStoredScan({ driveFileId }: { driveFileId: string | null }) {
  if (!driveFileId) {
    return (
      <PaneNote>
        <p>
          No scan is on file in the CRM. Compare the details with the passport itself or its file in
          Google Drive, or upload the scan from the list first.
        </p>
      </PaneNote>
    );
  }
  return (
    <PaneNote>
      <div>
        <p>These details were read from a scan in Google Drive.</p>
        <a
          className="inline-flex min-h-11 items-center text-citius-blue underline hover:text-citius-blue/80"
          href={driveFileUrl(driveFileId)}
          rel="noopener noreferrer"
          target="_blank"
        >
          Open the scan in Google Drive
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        <p>Google Drive opens it only if your Google account has access.</p>
      </div>
    </PaneNote>
  );
}

const NOT_DRAWN = "This scan could not be drawn. Try again, or use Decrypt & View in the list.";

interface ScanPaneProps {
  /** The scan in Google Drive that the details were read from, when the CRM stores none. */
  driveFileId: string | null;
  onFail: (message: string) => void;
  onRetry: () => void;
  scan: PassportCheckScan;
}

function ScanContents({ driveFileId, onFail, onRetry, scan }: ScanPaneProps) {
  switch (scan.status) {
    case "ready":
      return <ShownScan key={scan.objectUrl} onFailed={() => onFail(NOT_DRAWN)} scan={scan} />;
    case "failed":
      return (
        <PaneNote>
          <div className="space-y-3">
            <p role="alert">{scan.message}</p>
            <Button
              className="portal-small-btn border-brand-border text-brand-dark"
              onClick={onRetry}
              type="button"
            >
              Load the scan again
            </Button>
          </div>
        </PaneNote>
      );
    case "loading":
      return <PaneLoading />;
    default:
      return <NoStoredScan driveFileId={driveFileId} />;
  }
}

/** The passport scan of the check: beside the details on a wide screen, above them on a phone. */
export function PassportCheckScanPane(props: ScanPaneProps) {
  const empty = props.scan.status === "none";
  return (
    <section
      aria-label="Passport scan"
      className={`shrink-0 border-brand-border border-b bg-brand-light lg:h-auto lg:min-h-0 lg:border-r lg:border-b-0 ${empty ? "" : "h-[26rem]"}`}
    >
      <ScanContents {...props} />
    </section>
  );
}
