"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { useLateWindow } from "@/components/portal/useLateCode";
import {
  DOCUMENT_PREVIEW_EVENT,
  type DocumentPreviewRequest,
  openPortalFileLink,
  PREVIEW_HISTORY_PARAM,
} from "@/lib/portal/documentPreview";
import { lateCode } from "@/lib/portal/lateCode";

const documentViewer = lateCode(() =>
  import("./DocumentPreviewHost").then((module) => module.DocumentPreviewHost)
);
const nothing = () => undefined;

/** Stands in for the viewer until it has loaded: keeps the document someone asks for, and fetches it. */
function DocumentViewerRequests({
  onRequest,
  openViewer,
}: {
  onRequest: (request: DocumentPreviewRequest) => void;
  openViewer: () => Promise<void>;
}) {
  const open = useEffectEvent(openViewer);
  const handleRequest = useEffectEvent(({ detail }: CustomEvent<DocumentPreviewRequest>) => {
    onRequest(detail);
    openViewer();
  });
  useEffect(() => {
    // The viewer reads the address itself once it is here.
    const openLinked = () => {
      if (new URL(window.location.href).searchParams.has(PREVIEW_HISTORY_PARAM)) {
        open();
      }
    };
    const request = (event: CustomEvent<DocumentPreviewRequest>) => handleRequest(event);
    openLinked();
    window.addEventListener(DOCUMENT_PREVIEW_EVENT, request);
    window.addEventListener("popstate", openLinked);
    document.addEventListener("click", openPortalFileLink, true);
    return () => {
      window.removeEventListener(DOCUMENT_PREVIEW_EVENT, request);
      window.removeEventListener("popstate", openLinked);
      document.removeEventListener("click", openPortalFileLink, true);
    };
  }, []);
  return null;
}

/** The document viewer of a portal page. It loads after the page, ahead of the first document. */
export function PortalDocumentPreview() {
  const [asked, setAsked] = useState<DocumentPreviewRequest | null>(null);
  const { code: DocumentPreviewHost, openWindow } = useLateWindow(documentViewer, {
    failure: "The document viewer could not be loaded",
    onGiveUp: () => setAsked(null),
    show: nothing,
  });
  return DocumentPreviewHost ? (
    <DocumentPreviewHost firstRequest={asked} />
  ) : (
    <DocumentViewerRequests onRequest={setAsked} openViewer={openWindow} />
  );
}
