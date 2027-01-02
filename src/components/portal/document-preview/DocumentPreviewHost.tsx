// biome-ignore-all lint/performance/noJsxPropsBind: viewer controls intentionally close over the active private document.

"use client";

import {
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useReducer, useRef, useState } from "react";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { Button } from "@/components/ui/application-button";
import { ControlledDialog, ControlledDialogTitle } from "@/components/ui/application-dialog";
import { Input } from "@/components/ui/application-field";
import {
  classifyDocumentPreview,
  DOCUMENT_PREVIEW_EVENT,
  type DocumentPreviewRequest,
  fileNameFromContentDisposition,
  isSensitivePortalFileUrl,
  openPortalFileLink,
  PREVIEW_HISTORY_PARAM,
  portalFileDownloadUrl,
  portalFilePreviewUrl,
  requestDocumentPreview,
} from "@/lib/portal/documentPreview";
import { openLayer } from "@/lib/portal/pageLeave";
import { mapMutationError } from "@/lib/portal/runMutation";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { PRIVATE_FORM } from "@/lib/privateForm";
import {
  isRuntimeBoolean,
  isRuntimeFunction,
  isRuntimeObject,
  isRuntimeString,
} from "@/lib/runtimeValues";
import type { PreviewSearchResult, PreviewViewerController } from "./DocumentPreviewRenderers";

/**
 * The renderers (PDF, spreadsheet, Office, image, text) load only when someone
 * opens a preview, so they don't slow every portal page on a slow connection.
 * Opening a preview starts this download alongside the document itself.
 */
const loadRenderers = () => import("./DocumentPreviewRenderers");

function RendererLoading() {
  return (
    <div className="grid h-full min-h-80 place-items-center p-8 text-center text-slate-700">
      <Loader2 aria-hidden="true" className="mx-auto animate-spin" size={28} />
    </div>
  );
}

const DocumentPreviewRenderer = dynamic(
  () => loadRenderers().then((module) => module.DocumentPreviewRenderer),
  { loading: RendererLoading, ssr: false }
);

type PreviewLoadState = "closed" | "loading" | "preparing" | "ready" | "unavailable";

function formatSearchResult(result: PreviewSearchResult | null) {
  if (!result) {
    return "";
  }
  if (result.total === 0) {
    return "0 matches";
  }
  const noun = result.total === 1 ? "match" : "matches";
  return `${result.current} of ${result.total} ${noun}`;
}

interface LoadedDocument {
  bytes: ArrayBuffer;
  fileName: string;
  mimeType: string;
}

const PREPARING_POLL_MS = 1500;

interface PreviewPayloadJsonObject {
  [key: string]: PreviewPayloadJson;
}

type PreviewPayloadJson =
  | boolean
  | null
  | number
  | PreviewPayloadJsonObject
  | PreviewPayloadJson[]
  | string;

interface PreviewErrorPayload {
  canRetry?: boolean;
  error?: string;
  errorCode?: string;
  status?: string;
}

function previewWarningMessage(code: string) {
  switch (code) {
    case "embedded_content_omitted":
      return "Moving parts of this file are not shown here.";
    case "external_content_omitted":
      return "Content from outside this file is not shown here.";
    case "formula_not_recalculated":
      return "Some formulas show the last result saved in the file.";
    case "unsupported_content_omitted":
      return "Some parts of this file cannot be shown here.";
    default:
      return "";
  }
}

function parsePreviewErrorPayload(value: PreviewPayloadJson): PreviewErrorPayload {
  if (!(isRuntimeObject(value) && !Array.isArray(value))) {
    return {};
  }
  return {
    canRetry: isRuntimeBoolean(value.canRetry) ? value.canRetry : undefined,
    error: isRuntimeString(value.error) ? value.error : undefined,
    errorCode: isRuntimeString(value.errorCode) ? value.errorCode : undefined,
    status: isRuntimeString(value.status) ? value.status : undefined,
  };
}

function previewError(status: number, payload?: { error?: string; errorCode?: string }) {
  if (status === 401 || status === 403) {
    return "You no longer have access to preview this file. Close the viewer and refresh your workspace.";
  }
  if (payload?.errorCode === "encrypted") {
    return "This file has a password, so it cannot be shown here. Download it and open it with the password.";
  }
  if (payload?.errorCode === "corrupt") {
    return "This file is damaged, so it cannot be shown here. Download it to open it.";
  }
  return payload?.error || "This file cannot be shown here. Download it to open it.";
}

function closeDocumentPreview(
  pollTimerRef: React.RefObject<number | null>,
  dispatch: React.Dispatch<DocumentPreviewAction>
) {
  if (pollTimerRef.current !== null) {
    window.clearTimeout(pollTimerRef.current);
    pollTimerRef.current = null;
  }
  dispatch({ type: "close" });
  const location = new URL(window.location.href);
  if (location.searchParams.has(PREVIEW_HISTORY_PARAM)) {
    location.searchParams.delete(PREVIEW_HISTORY_PARAM);
    window.history.replaceState(
      window.history.state,
      "",
      `${location.pathname}${location.search}${location.hash}`
    );
  }
}

interface DocumentPreviewState {
  activeSearchQuery: string;
  canRetry: boolean;
  controller: PreviewViewerController | null;
  loaded: LoadedDocument | null;
  loadState: PreviewLoadState;
  message: string;
  position: string;
  request: DocumentPreviewRequest | null;
  retryNonce: number;
  searchQuery: string;
  searchResult: PreviewSearchResult | null;
  selectionDetail: string;
  warning: string;
}

const CLOSED_PREVIEW_STATE: DocumentPreviewState = {
  activeSearchQuery: "",
  canRetry: false,
  controller: null,
  loaded: null,
  loadState: "closed",
  message: "",
  position: "",
  request: null,
  retryNonce: 0,
  searchQuery: "",
  searchResult: null,
  selectionDetail: "",
  warning: "",
};

type DocumentPreviewAction =
  | { request: DocumentPreviewRequest; type: "open" }
  | { patch: Partial<DocumentPreviewState>; type: "patch" }
  | { type: "close" }
  | { type: "retry" }
  | { type: "warning"; warning: string };

function documentPreviewReducer(
  state: DocumentPreviewState,
  action: DocumentPreviewAction
): DocumentPreviewState {
  switch (action.type) {
    case "close":
      return CLOSED_PREVIEW_STATE;
    case "open":
      return { ...CLOSED_PREVIEW_STATE, loadState: "loading", request: action.request };
    case "patch":
      return { ...state, ...action.patch };
    case "retry":
      return {
        ...state,
        canRetry: false,
        loadState: "loading",
        message: "Retrying secure preview…",
        retryNonce: state.retryNonce + 1,
      };
    case "warning":
      if (!action.warning || state.warning.includes(action.warning)) {
        return state;
      }
      return {
        ...state,
        warning: state.warning ? `${state.warning} ${action.warning}` : action.warning,
      };
    default: {
      const exhaustiveAction: never = action;
      return exhaustiveAction;
    }
  }
}

type PreviewFetchResult =
  | { canRetry: boolean; message: string; type: "error" }
  | { message: string; type: "preparing" }
  | { document: LoadedDocument; warning: string; type: "ready" };

function dispatchCompletedPreview(
  result: Exclude<PreviewFetchResult, { type: "preparing" }>,
  dispatch: React.Dispatch<DocumentPreviewAction>
) {
  if (result.type === "error") {
    dispatch({
      patch: {
        canRetry: result.canRetry,
        loadState: "unavailable",
        message: result.message,
      },
      type: "patch",
    });
    return;
  }
  dispatch({ type: "warning", warning: result.warning });
  dispatch({
    patch: {
      canRetry: false,
      loaded: result.document,
      loadState: "ready",
      message: "Document ready",
    },
    type: "patch",
  });
}

async function fetchPreview(
  request: DocumentPreviewRequest,
  retry: boolean,
  signal: AbortSignal
): Promise<PreviewFetchResult> {
  const previewUrl = new URL(portalFilePreviewUrl(request.sourceUrl), window.location.origin);
  if (retry) {
    previewUrl.searchParams.set("retry", "1");
  }
  const response = await fetch(`${previewUrl.pathname}${previewUrl.search}`, {
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  const contentType = response.headers.get("Content-Type") || "";
  if (contentType.includes("application/json")) {
    const payloadJson: PreviewPayloadJson = await response.json();
    const payload = parsePreviewErrorPayload(payloadJson);
    if (response.status === 202 || payload.status === "preparing") {
      return { message: "Preparing a secure preview…", type: "preparing" };
    }
    return {
      canRetry: Boolean(payload.canRetry),
      message: previewError(response.status, payload),
      type: "error",
    };
  }
  if (!response.ok) {
    return { canRetry: false, message: previewError(response.status), type: "error" };
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength < 1) {
    return {
      canRetry: false,
      message: "The file is empty, so there is nothing to preview.",
      type: "error",
    };
  }
  return {
    document: {
      bytes,
      fileName:
        fileNameFromContentDisposition(response.headers.get("Content-Disposition")) ||
        request.fileName ||
        "Document",
      mimeType: contentType.split(";", 1)[0] || request.mimeType || "application/octet-stream",
    },
    type: "ready",
    warning: (response.headers.get("X-Document-Preview-Warnings") || "")
      .split(",")
      .map(previewWarningMessage)
      .filter(Boolean)
      .join(" "),
  };
}

function useDocumentPreviewController(firstRequest: DocumentPreviewRequest | null) {
  const [state, dispatch] = useReducer(documentPreviewReducer, CLOSED_PREVIEW_STATE);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const pollTimerRef = useRef<number | null>(null);
  const firstRequestRef = useRef(firstRequest);
  const { loadState, request, retryNonce } = state;

  const close = () => closeDocumentPreview(pollTimerRef, dispatch);
  // Its own step in history closes it, before anything under it.
  const showing = request !== null;
  useEffect(() => (showing ? openLayer({ back: null }).remove : undefined), [showing]);
  const handleRendererError = (message: string) => {
    dispatch({ patch: { loadState: "unavailable", message }, type: "patch" });
  };
  const handleWarning = (warning: string) => {
    dispatch({ type: "warning", warning });
  };

  useEffect(() => {
    if (loadState === "unavailable") {
      errorSummaryRef.current?.focus();
    }
  }, [loadState]);

  useEffect(() => {
    const closePreview = () => closeDocumentPreview(pollTimerRef, dispatch);
    const handleRequest = (event: CustomEvent<DocumentPreviewRequest>) => {
      const { detail } = event;
      let sourceUrl: string;
      try {
        sourceUrl = portalFileDownloadUrl(detail.sourceUrl);
      } catch {
        return;
      }
      const historyMode = detail.historyMode ?? "push";
      if (historyMode !== "none") {
        const location = new URL(window.location.href);
        location.searchParams.set(PREVIEW_HISTORY_PARAM, sourceUrl);
        window.history[historyMode === "replace" ? "replaceState" : "pushState"](
          window.history.state,
          "",
          `${location.pathname}${location.search}${location.hash}`
        );
      }
      loadRenderers();
      dispatch({ request: { ...detail, sourceUrl }, type: "open" });
    };
    const handlePopState = () => {
      const sourceUrl = new URL(window.location.href).searchParams.get(PREVIEW_HISTORY_PARAM);
      if (!sourceUrl) {
        closePreview();
        return;
      }
      try {
        requestDocumentPreview({ historyMode: "none", sourceUrl });
      } catch {
        closePreview();
      }
    };
    window.addEventListener(DOCUMENT_PREVIEW_EVENT, handleRequest);
    window.addEventListener("popstate", handlePopState);
    document.addEventListener("click", openPortalFileLink, true);
    const linkedSource = new URL(window.location.href).searchParams.get(PREVIEW_HISTORY_PARAM);
    if (firstRequestRef.current) {
      requestDocumentPreview(firstRequestRef.current);
      firstRequestRef.current = null;
    } else if (linkedSource) {
      try {
        requestDocumentPreview({ historyMode: "none", sourceUrl: linkedSource });
      } catch {
        closePreview();
      }
    }
    return () => {
      window.removeEventListener(DOCUMENT_PREVIEW_EVENT, handleRequest);
      window.removeEventListener("popstate", handlePopState);
      document.removeEventListener("click", openPortalFileLink, true);
    };
  }, []);

  useEffect(() => {
    if (!request) {
      return;
    }
    const abortController = new AbortController();
    let disposed = false;
    let shouldRetry = retryNonce > 0;
    const load = async () => {
      dispatch({
        patch: { loadState: "loading" },
        type: "patch",
      });
      try {
        const result = await fetchPreview(request, shouldRetry, abortController.signal);
        shouldRetry = false;
        if (disposed) {
          return;
        }
        if (result.type === "preparing") {
          dispatch({
            patch: { loadState: "preparing", message: result.message },
            type: "patch",
          });
          pollTimerRef.current = window.setTimeout(() => {
            pollTimerRef.current = null;
            load().catch(() => undefined);
          }, PREPARING_POLL_MS);
          return;
        }
        dispatchCompletedPreview(result, dispatch);
      } catch (error) {
        if (!(disposed || abortController.signal.aborted)) {
          dispatch({
            patch: {
              loadState: "unavailable",
              message: mapMutationError(error, previewError(500)),
            },
            type: "patch",
          });
        }
      }
    };
    load().catch(() => undefined);
    return () => {
      disposed = true;
      abortController.abort();
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [request, retryNonce]);

  return {
    close,
    closeButtonRef,
    dispatch,
    errorSummaryRef,
    handleRendererError,
    handleWarning,
    state,
  };
}

function DocumentPreviewHeader({
  canSearch,
  close,
  closeButtonRef,
  dispatch,
  fileName,
  navigation,
  runSearch,
  sensitive,
  state,
  stepSearch,
}: {
  canSearch: boolean;
  close: () => void;
  closeButtonRef: React.RefObject<HTMLButtonElement | null>;
  dispatch: React.Dispatch<DocumentPreviewAction>;
  fileName: string;
  navigation: DocumentPreviewRequest["navigation"] | null;
  runSearch: () => Promise<void>;
  sensitive: boolean;
  state: DocumentPreviewState;
  stepSearch: (direction: -1 | 1) => Promise<void>;
}) {
  const { activeSearchQuery, controller, message, position, request, searchQuery, searchResult } =
    state;
  const canGoToPreviousFile = Boolean(navigation && navigation.currentIndex > 0);
  const canGoToNextFile = Boolean(
    navigation && navigation.currentIndex < navigation.items.length - 1
  );
  const navigateFile = (offset: -1 | 1) => {
    if (!navigation) {
      return;
    }
    const currentIndex = navigation.currentIndex + offset;
    const target = navigation.items[currentIndex];
    if (target) {
      requestDocumentPreview({
        ...target,
        historyMode: "replace",
        navigation: { ...navigation, currentIndex },
      });
    }
  };

  return (
    <div className="flex min-h-16 shrink-0 flex-wrap items-center gap-3 border-slate-700 border-b bg-slate-950 px-4 py-3 text-white">
      <div className="min-w-0 flex-1">
        <ControlledDialogTitle className="truncate font-heading font-semibold text-base text-white">
          {fileName}
        </ControlledDialogTitle>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-slate-300 text-xs">
          <span aria-live="polite">{message || "Loading document…"}</span>
          {position ? <span>· {position}</span> : null}
          {sensitive ? <span>· Sensitive document</span> : null}
        </div>
      </div>
      {canSearch ? (
        <form
          {...PRIVATE_FORM}
          className="flex min-w-64 items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            runSearch();
          }}
        >
          <label className="relative min-w-0 flex-1" htmlFor="document-preview-search">
            <span className="sr-only">Search this document</span>
            <Search
              className="pointer-events-none absolute top-3 left-3 text-slate-400"
              size={16}
            />
            <Input
              className="h-11 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-9 text-slate-950 text-sm caret-slate-950 placeholder:text-slate-500"
              id="document-preview-search"
              onChange={(event) => {
                const nextQuery = event.target.value;
                dispatch({ patch: { searchQuery: nextQuery }, type: "patch" });
                if (nextQuery.trim() !== activeSearchQuery) {
                  controller?.clearSearch();
                  dispatch({
                    patch: { activeSearchQuery: "", searchResult: null },
                    type: "patch",
                  });
                }
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  event.shiftKey &&
                  searchQuery.trim() === activeSearchQuery &&
                  searchResult?.total
                ) {
                  event.preventDefault();
                  stepSearch(-1);
                }
              }}
              placeholder="Search this document"
              style={{ backgroundColor: "#fff", caretColor: "#0f172a", color: "#0f172a" }}
              value={searchQuery}
            />
          </label>
          <Button
            className="h-11 min-w-11 bg-white/10 px-3 text-white hover:bg-white/15"
            type="submit"
          >
            Find
          </Button>
        </form>
      ) : null}
      {controller ? (
        <fieldset className="flex items-center gap-1">
          <legend className="sr-only">Preview zoom controls</legend>
          <ToolbarButton label="Zoom out" onClick={controller.zoomOut}>
            <Minus size={17} />
          </ToolbarButton>
          <ToolbarButton label="Fit width" onClick={controller.fitWidth}>
            <Maximize2 size={17} />
          </ToolbarButton>
          <ToolbarButton label="Zoom in" onClick={controller.zoomIn}>
            <Plus size={17} />
          </ToolbarButton>
          {controller.rotateClockwise ? (
            <ToolbarButton label="Rotate clockwise" onClick={controller.rotateClockwise}>
              <RotateCw size={17} />
            </ToolbarButton>
          ) : null}
        </fieldset>
      ) : null}
      {navigation && navigation.items.length > 1 ? (
        <fieldset className="flex items-center gap-1">
          <legend className="sr-only">File navigation</legend>
          <Button
            aria-label="View previous file"
            className="grid size-11 place-items-center rounded-lg text-white hover:bg-white/10 disabled:opacity-40"
            disabled={!canGoToPreviousFile}
            onClick={() => navigateFile(-1)}
            type="button"
          >
            <ChevronLeft size={18} />
          </Button>
          <span className="px-1 text-slate-300 text-xs">
            {navigation.currentIndex + 1} / {navigation.items.length}
          </span>
          <Button
            aria-label="View next file"
            className="grid size-11 place-items-center rounded-lg text-white hover:bg-white/10 disabled:opacity-40"
            disabled={!canGoToNextFile}
            onClick={() => navigateFile(1)}
            type="button"
          >
            <ChevronRight size={18} />
          </Button>
        </fieldset>
      ) : null}
      {request ? (
        <a
          className="inline-flex h-11 items-center gap-2 rounded-lg border border-slate-600 px-3 font-semibold text-sm text-white hover:bg-white/10"
          download={fileName}
          href={portalFileDownloadUrl(request.sourceUrl)}
        >
          <Download size={16} /> Download
        </a>
      ) : null}
      <Button
        aria-label="Close document preview"
        className="grid size-11 place-items-center rounded-lg text-white hover:bg-white/10"
        onClick={close}
        ref={closeButtonRef}
        type="button"
      >
        <X size={20} />
      </Button>
    </div>
  );
}

async function runDocumentPreviewSearch(
  state: DocumentPreviewState,
  kind: ReturnType<typeof classifyDocumentPreview>,
  dispatch: React.Dispatch<DocumentPreviewAction>
) {
  const { activeSearchQuery, controller, loaded, searchQuery, searchResult } = state;
  const query = searchQuery.trim();
  if (!query) {
    controller?.clearSearch();
    dispatch({ patch: { activeSearchQuery: "", searchResult: null }, type: "patch" });
    return;
  }
  if (kind === "text" && loaded) {
    dispatch({ patch: { activeSearchQuery: query }, type: "patch" });
    const text = new TextDecoder().decode(loaded.bytes).toLocaleLowerCase();
    const needle = query.toLocaleLowerCase();
    let count = 0;
    let offset = text.indexOf(needle);
    while (offset >= 0) {
      count += 1;
      offset = text.indexOf(needle, offset + needle.length);
    }
    dispatch({
      patch: { searchResult: { current: count > 0 ? 1 : 0, total: count } },
      type: "patch",
    });
    return;
  }
  if (!controller) {
    return;
  }
  if (query === activeSearchQuery && searchResult?.total) {
    dispatch({ patch: { searchResult: await controller.findNext() }, type: "patch" });
    return;
  }
  dispatch({
    patch: { activeSearchQuery: query, searchResult: await controller.find(query) },
    type: "patch",
  });
}

async function stepDocumentPreviewSearch(
  state: DocumentPreviewState,
  direction: -1 | 1,
  dispatch: React.Dispatch<DocumentPreviewAction>
) {
  const { controller, searchResult } = state;
  if (!(controller && searchResult?.total)) {
    return;
  }
  dispatch({
    patch: {
      searchResult: await (direction === -1 ? controller.findPrevious() : controller.findNext()),
    },
    type: "patch",
  });
}

function DocumentPreviewStatus({
  controller,
  searchResult,
  searchResultLabel,
  selectionDetail,
  stepSearch,
  warning,
}: {
  controller: PreviewViewerController | null;
  searchResult: PreviewSearchResult | null;
  searchResultLabel: string;
  selectionDetail: string;
  stepSearch: (direction: -1 | 1) => Promise<void>;
  warning: string;
}) {
  return (
    <>
      {warning || searchResultLabel ? (
        <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-amber-200 border-b bg-amber-50 px-4 py-2 text-amber-950 text-xs">
          <span>{warning}</span>
          <span aria-live="polite">{searchResultLabel}</span>
          {controller && searchResult?.total ? (
            <span className="flex gap-1">
              <Button className="h-8 px-2 text-xs" onClick={() => stepSearch(-1)} type="button">
                Previous match
              </Button>
              <Button className="h-8 px-2 text-xs" onClick={() => stepSearch(1)} type="button">
                Next match
              </Button>
            </span>
          ) : null}
        </div>
      ) : null}
      {selectionDetail ? (
        <div
          aria-live="polite"
          className="min-h-10 shrink-0 border-slate-300 border-b bg-white px-4 py-2 text-slate-800 text-sm"
        >
          {selectionDetail}
        </div>
      ) : null}
    </>
  );
}

function DocumentPreviewBody({
  activeSearchQuery,
  dispatch,
  errorSummaryRef,
  handleRendererError,
  handleWarning,
  kind,
  objectUrl,
  state,
}: {
  activeSearchQuery: string;
  dispatch: React.Dispatch<DocumentPreviewAction>;
  errorSummaryRef: React.RefObject<HTMLDivElement | null>;
  handleRendererError: (message: string) => void;
  handleWarning: (warning: string) => void;
  kind: ReturnType<typeof classifyDocumentPreview>;
  objectUrl: string | null;
  state: DocumentPreviewState;
}) {
  const { canRetry, loaded, loadState, message } = state;
  return (
    <div className="min-h-0 flex-1 overflow-auto bg-slate-200">
      {loadState === "loading" || loadState === "preparing" ? (
        <div className="grid h-full min-h-80 place-items-center p-8 text-center">
          <div aria-live="polite" className="text-slate-700">
            <Loader2 className="mx-auto animate-spin" size={28} />
            <p className="mt-3 font-semibold">
              {loadState === "preparing" ? "Preparing secure preview…" : "Loading document…"}
            </p>
            <p className="mt-1 text-sm">You can close this viewer and return later.</p>
          </div>
        </div>
      ) : null}
      {loadState === "unavailable" ? (
        <div className="grid h-full min-h-80 place-items-center p-8 text-center">
          <div
            aria-label="Document preview error"
            className="max-w-xl outline-none"
            ref={errorSummaryRef}
            role="alert"
            tabIndex={-1}
          >
            <p className="font-heading font-semibold text-slate-900 text-xl">Preview unavailable</p>
            <p className="mt-2 text-slate-700 text-sm">{message}</p>
            {canRetry ? (
              <Button
                className="mt-4 min-h-11 rounded-lg bg-citius-blue px-4 font-semibold text-sm text-white"
                onClick={() => dispatch({ type: "retry" })}
                type="button"
              >
                Retry preview
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {loadState === "ready" && loaded ? (
        <DocumentPreviewRenderer
          bytes={loaded.bytes}
          fileName={loaded.fileName}
          kind={kind}
          mimeType={loaded.mimeType}
          objectUrl={objectUrl}
          onController={(nextController) => {
            dispatch({ patch: { controller: nextController }, type: "patch" });
          }}
          onDetail={(nextSelectionDetail) => {
            dispatch({ patch: { selectionDetail: nextSelectionDetail }, type: "patch" });
          }}
          onError={handleRendererError}
          onPosition={(position) => {
            dispatch({ patch: { position }, type: "patch" });
          }}
          onWarning={handleWarning}
          searchQuery={activeSearchQuery}
        />
      ) : null}
    </div>
  );
}

/** `firstRequest` is the document asked for while this viewer was still loading. */
export function DocumentPreviewHost({
  firstRequest = null,
}: {
  firstRequest?: DocumentPreviewRequest | null;
}) {
  const {
    close,
    closeButtonRef,
    dispatch,
    errorSummaryRef,
    handleRendererError,
    handleWarning,
    state,
  } = useDocumentPreviewController(firstRequest);
  const { activeSearchQuery, controller, loaded, request, searchResult, selectionDetail, warning } =
    state;

  const kind = loaded ? classifyDocumentPreview(loaded) : "unsupported";
  const objectUrl = useObjectUrl(kind === "image" ? loaded : null);
  const fileName = loaded?.fileName || request?.fileName || "Document";
  const sensitive = request ? isSensitivePortalFileUrl(request.sourceUrl) : false;
  const canSearch = kind === "text" || Boolean(controller?.supportsSearch);
  const searchResultLabel = formatSearchResult(searchResult);
  const navigation = sensitive ? null : request?.navigation;

  // A search that times out or loses its worker leaves the document readable, so the failure is
  // shown as a status warning instead of being dropped.
  const reportSearchFailure = () =>
    dispatch({ type: "warning", warning: "Search could not finish for this document." });
  const runSearch = () =>
    runDocumentPreviewSearch(state, kind, dispatch).catch(reportSearchFailure);
  const stepSearch = (direction: -1 | 1) =>
    stepDocumentPreviewSearch(state, direction, dispatch).catch(reportSearchFailure);

  return (
    <ControlledDialog
      backdropClassName="portal-dialog-scrim motion-reduce-spatial absolute inset-0 bg-slate-950/75"
      initialFocus={closeButtonRef}
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
      open={request !== null}
      popupClassName="portal-shell portal-dialog motion-reduce-spatial relative flex h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-[1800px] flex-col overflow-hidden rounded-2xl border border-slate-600 bg-slate-950 shadow-2xl max-sm:h-[100dvh] max-sm:w-full max-sm:rounded-none"
      triggerless
      viewportClassName={`fixed inset-0 ${PORTAL_Z.nestedModal} grid place-items-center p-4 max-sm:p-0`}
    >
      <PortalDialogContents open={request !== null}>
        {request ? (
          <>
            <DocumentPreviewHeader
              canSearch={canSearch}
              close={close}
              closeButtonRef={closeButtonRef}
              dispatch={dispatch}
              fileName={fileName}
              navigation={navigation}
              runSearch={runSearch}
              sensitive={sensitive}
              state={state}
              stepSearch={stepSearch}
            />
            <DocumentPreviewStatus
              controller={controller}
              searchResult={searchResult}
              searchResultLabel={searchResultLabel}
              selectionDetail={selectionDetail}
              stepSearch={stepSearch}
              warning={warning}
            />
            <DocumentPreviewBody
              activeSearchQuery={activeSearchQuery}
              dispatch={dispatch}
              errorSummaryRef={errorSummaryRef}
              handleRendererError={handleRendererError}
              handleWarning={handleWarning}
              kind={kind}
              objectUrl={objectUrl}
              state={state}
            />
          </>
        ) : null}
      </PortalDialogContents>
    </ControlledDialog>
  );
}

function ToolbarButton({
  children,
  label,
  onClick,
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => Promise<void>;
}) {
  return (
    <Button
      aria-label={label}
      className="grid size-11 place-items-center rounded-lg text-white hover:bg-white/10"
      onClick={onClick}
      type="button"
    >
      {children}
    </Button>
  );
}

function useObjectUrl(loaded: LoadedDocument | null) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!(loaded && isRuntimeFunction(URL.createObjectURL))) {
      setObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(new Blob([loaded.bytes], { type: loaded.mimeType }));
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [loaded]);
  return objectUrl;
}
