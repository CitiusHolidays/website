"use client";

import { Download, ImagePlus, Loader2, Minus, Plus, RotateCw, Scan } from "lucide-react";
import dynamic from "next/dynamic";
import { type ChangeEvent, type DragEvent, type ReactNode, useId, useState } from "react";
import type { PreviewViewerController } from "@/components/portal/document-preview/DocumentPreviewRenderers";
import { FileField } from "@/components/portal/PortalModalForm";
import { Button } from "@/components/ui/application-button";
import { portalFileDownloadUrl } from "@/lib/portal/documentPreview";
import { passportScanUrl } from "./passportScan";
import { PICTURE_TYPES } from "./sendPassportPicture";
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
      <p aria-busy="true" className="flex items-center gap-2" role="status">
        <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />
        Loading the scan…
      </p>
    </PaneNote>
  );
}

/** The viewer of every private file. It loads when the first scan is shown. */
const ScanRenderer = dynamic(
  () =>
    import("@/components/portal/document-preview/DocumentPreviewRenderers").then(
      (module) => module.DocumentPreviewRenderer
    ),
  { loading: PaneLoading, ssr: false }
);

const VIEW_BUTTON =
  "grid min-h-11 min-w-11 place-items-center rounded-md text-brand-dark hover:bg-brand-light lg:min-h-9 lg:min-w-9";

/** The file as it is stored, by the route that asks for the right to it and records each download. */
function DownloadScan({ travellerId }: { travellerId: string }) {
  return (
    <a
      className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 font-medium text-brand-dark text-sm hover:bg-brand-light lg:min-h-9"
      download
      href={portalFileDownloadUrl(passportScanUrl(travellerId))}
    >
      <Download aria-hidden="true" size={16} /> Download
    </a>
  );
}

function ScanTools({ viewer }: { viewer: PreviewViewerController }) {
  const { fitPage, rotateClockwise, zoomIn, zoomOut } = viewer;
  const tools = [
    { Icon: Minus, label: "Zoom out", run: zoomOut },
    { Icon: Plus, label: "Zoom in", run: zoomIn },
    { Icon: Scan, label: "Fit the scan", run: fitPage },
    ...(rotateClockwise ? [{ Icon: RotateCw, label: "Turn the scan", run: rotateClockwise }] : []),
  ];
  return (
    <fieldset aria-label="Scan view" className="ml-auto flex gap-1">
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
  download,
  onFailed,
  scan: { file, objectUrl },
}: {
  download: ReactNode;
  onFailed: () => void;
  scan: Extract<PassportCheckScan, { status: "ready" }>;
}) {
  const [viewer, setViewer] = useState<PreviewViewerController | null>(null);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap gap-1 px-2 pt-2">
        {download}
        {viewer ? <ScanTools viewer={viewer} /> : null}
      </div>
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

interface UploadProps {
  onUpload: (file: File) => Promise<string>;
  /** What to say above the way to upload: why there is no picture. */
  why: string;
}

/** The picture's own place, where there is none: choosing or dropping a file here puts one in it. */
function PictureUpload({ onUpload, why }: UploadProps) {
  const inputId = useId();
  const [state, setState] = useState({ problem: "", sending: false });
  const [isOver, setIsOver] = useState(false);
  const send = async (file: File | undefined) => {
    if (!file || state.sending) {
      return;
    }
    setState({ problem: "", sending: true });
    const problem = await onUpload(file);
    setState({ problem, sending: false });
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setIsOver(false);
    send(event.dataTransfer.files[0]);
  };
  const over = (event: DragEvent) => {
    event.preventDefault();
    setIsOver(true);
  };
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Dropping is a second way in; the button inside does the same by keyboard.
    <section
      aria-label="Add the picture"
      className={`m-4 grid min-h-60 place-items-center rounded-[var(--portal-surface-radius)] border-[1.5px] border-dashed p-6 text-center text-brand-muted text-sm lg:h-[calc(100%-2rem)] ${isOver ? "border-[var(--portal-accent)] bg-[var(--portal-accent-soft)]" : "border-[var(--portal-control-line)] bg-white"}`}
      onDragLeave={() => setIsOver(false)}
      onDragOver={over}
      onDrop={drop}
    >
      <div className="max-w-sm space-y-3">
        <ImagePlus aria-hidden="true" className="mx-auto text-brand-dark" size={28} />
        <p className="font-semibold text-base text-brand-dark">No picture yet</p>
        <p>{why} Drop it here. A phone photo is fine.</p>
        <FileField
          accept={PICTURE_TYPES}
          help="JPEG, PNG, HEIC or PDF, up to 10 MB."
          inputId={inputId}
          label="Upload the passport"
          onChange={(event: ChangeEvent<HTMLInputElement>) => send(event.target.files?.[0])}
        />
        {state.sending ? <p role="status">Uploading the passport…</p> : null}
        {state.problem ? (
          <p className="text-red-700" role="alert">
            {state.problem}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** No picture, and nothing this person may do about it here. */
function NoPicture({ why }: { why: string }) {
  return (
    <PaneNote>
      <p>{why}</p>
    </PaneNote>
  );
}

const NEVER_HAD_ONE = "The CRM has no picture of this passport yet.";

const NOT_DRAWN = "This scan could not be drawn. Try again";

interface ScanPaneProps {
  /** Whose stored scan can be downloaded here. Absent where none is stored, or for nobody's yet. */
  downloadOf?: string;
  onFail: (message: string) => void;
  onRetry: () => void;
  /** Absent for someone who may only look. */
  onUpload?: (file: File) => Promise<string>;
  scan: PassportCheckScan;
}

function ScanContents({ downloadOf, onFail, onRetry, onUpload, scan }: ScanPaneProps) {
  const download = downloadOf ? <DownloadScan travellerId={downloadOf} /> : null;
  switch (scan.status) {
    case "ready":
      return (
        <ShownScan
          download={download}
          key={scan.objectUrl}
          onFailed={() => onFail(`${NOT_DRAWN}${downloadOf ? ", or download it" : ""}.`)}
          scan={scan}
        />
      );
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
            {download}
          </div>
        </PaneNote>
      );
    case "loading":
      return <PaneLoading />;
    default: {
      const why = scan.status === "missing" ? scan.message : NEVER_HAD_ONE;
      return onUpload ? <PictureUpload onUpload={onUpload} why={why} /> : <NoPicture why={why} />;
    }
  }
}

/** The passport scan of the check: beside the details on a wide screen, above them on a phone. */
export function PassportCheckScanPane(props: ScanPaneProps) {
  const empty = props.scan.status === "none" || props.scan.status === "missing";
  return (
    <section
      aria-label="Passport scan"
      className={`shrink-0 border-brand-border border-b bg-brand-light lg:h-auto lg:min-h-0 lg:border-r lg:border-b-0 ${empty ? "" : "h-[26rem]"}`}
    >
      <ScanContents {...props} />
    </section>
  );
}
