"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, Suspense, use, useEffect, useState } from "react";
import { SAVE_VIEW_FAILURE, saveViewDialog } from "@/components/portal/commandWindows";
import { PortalDocumentPreview } from "@/components/portal/document-preview/PortalDocumentPreview";
import {
  PortalChromeQuickActionSync,
  PortalChromeSavedViewsSync,
} from "@/components/portal/PortalChromeContext";
import { PortalCommandPaletteRoot } from "@/components/portal/PortalCommandPalette";
import { PortalFilterActionsProvider } from "@/components/portal/PortalFilterActions";
import { usePortalPaletteNavGroups } from "@/components/portal/PortalNavigationPalette";
import { PipelineBoardProvider } from "@/components/portal/pipeline/PipelineBoardProvider";
import { PipelineBoardContext } from "@/components/portal/pipeline/pipelineBoardContext";
import { type PortalSavedView, usePortalChrome } from "@/components/portal/portalChromeState";
import { PageBodyLoadingContext } from "@/components/portal/portalLoadingStore";
import { RecordDrawerProvider } from "@/components/portal/record/RecordDrawerProvider";
import { useLateWindow } from "@/components/portal/useLateCode";
import { usePortalNotificationDeepLink } from "@/components/portal/usePortalNotificationDeepLink";
import { usePortalWorkspaceState } from "@/components/portal/usePortalWorkspaceState";
import { PortalWorkspaceSpreadsheetModals } from "@/components/portal/workspace/modals/PortalWorkspaceSpreadsheetModals";
import {
  PortalWorkspaceHeader,
  WorkspacePagination,
} from "@/components/portal/workspace/PortalWorkspaceHeader";
import { LoadingPanel } from "@/components/portal/workspace/portalAdminHelpers";
import {
  PortalRouteAccessibility,
  PortalRouteLifecycleBoundary,
  renderPortalRoute,
} from "@/components/portal/workspace/portalRouteLifecycle";
import type { PortalWorkspaceModel } from "@/components/portal/workspace/portalWorkspaceModel";
import type { SaveCurrentViewOptions } from "@/components/portal/workspace/workspaceStateTypes";
import { PORTAL_PERMISSIONS } from "@/lib/portal/constants";
import { portalHomeHref } from "@/lib/portal/permissions";

const P = PORTAL_PERMISSIONS;
const EMPTY_SAVED_VIEWS: PortalSavedView[] = [];

export default function PortalWorkspace({
  bodyLoading = null,
  view,
}: {
  /** What stands below the head until the page's own code is here. */
  bodyLoading?: ReactNode;
  view?: string;
}) {
  return (
    <Suspense fallback={<LoadingPanel />}>
      <PageBodyLoadingContext value={bodyLoading}>
        <PortalWorkspaceInner view={view} />
      </PageBodyLoadingContext>
    </Suspense>
  );
}

function PortalWorkspaceInner({ view = "dashboard" }: { view?: string }) {
  const searchParams = useSearchParams();
  const workspace = usePortalWorkspaceState(view, searchParams);
  usePortalNotificationDeepLink(workspace.chrome.deepLink);
  useHomeRedirect(view, workspace.lifecycle.gate, workspace.chrome.access);

  return (
    <>
      <PortalRouteAccessibility gate={workspace.lifecycle.gate} view={workspace.lifecycle.view} />
      <PortalRouteLifecycleBoundary gate={workspace.lifecycle.gate} view={workspace.lifecycle.view}>
        <PortalWorkspaceLayout workspace={workspace} />
      </PortalRouteLifecycleBoundary>
    </>
  );
}

/**
 * A login without the dashboard (an external tour manager) lands on the first page it can open
 * instead of an access-denied panel at `/portal`.
 */
function useHomeRedirect(view: string, gate: string, access: Parameters<typeof portalHomeHref>[0]) {
  const router = useRouter();
  const home = view === "dashboard" && gate === "denied" ? portalHomeHref(access) : "/portal";
  useEffect(() => {
    if (home !== "/portal") {
      router.replace(home);
    }
  }, [home, router]);
}

function PortalWorkspaceViews({ workspace }: { workspace: PortalWorkspaceModel }) {
  const { header } = workspace.chrome;
  const { rowsUpdating } = header;
  const { pagination, placesPagination } = workspace.route;
  return (
    <PortalFilterActionsProvider
      clearAllFilters={header.clearAllFilters}
      pagination={pagination}
      rowsUpdating={rowsUpdating}
    >
      <div aria-busy={rowsUpdating || undefined}>{renderPortalRoute(workspace.route)}</div>
      {placesPagination ? null : (
        <WorkspacePagination
          countInTitle={header.viewResultCount !== null}
          pagination={pagination}
        />
      )}
    </PortalFilterActionsProvider>
  );
}

/** The page's content and the record drawer beside it, which steps through the board's own order. */
function WorkspaceRecords({ workspace }: { workspace: PortalWorkspaceModel }) {
  const board = use(PipelineBoardContext);
  const record = board ? { ...workspace.record, boardRows: board.rows } : workspace.record;
  return (
    <RecordDrawerProvider workspace={record}>
      <PortalWorkspaceViews workspace={workspace} />
    </RecordDrawerProvider>
  );
}

function PortalWorkspaceLayout({ workspace }: { workspace: PortalWorkspaceModel }) {
  const navGroups = usePortalPaletteNavGroups(workspace.chrome.access);
  const { navShortcuts } = usePortalChrome();
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [savingView, setSavingView] = useState(false);
  const { code: SaveViewDialog, openWindow: openSaveDialog } = useLateWindow(saveViewDialog, {
    failure: SAVE_VIEW_FAILURE,
    show: () => setSaveDialogOpen(true),
  });
  const closeSaveDialog = () => setSaveDialogOpen(false);
  const deleteSavedView = async (savedView: PortalSavedView) => {
    await workspace.chrome.savedViews.deleteSavedView(savedView.id);
  };
  const saveCurrentView = async (name: string, options?: SaveCurrentViewOptions) => {
    await workspace.chrome.savedViews.saveCurrentView(name, options);
  };
  const toggleSavedViewFavorite = async (savedView: PortalSavedView) => {
    await workspace.chrome.savedViews.toggleSavedViewFavorite(savedView);
  };
  const createQuery = () => workspace.chrome.palette.openModal("query");
  const saveDialogView = async (name: string, options?: SaveCurrentViewOptions) => {
    setSavingView(true);
    try {
      await workspace.chrome.savedViews.saveCurrentView(name, options);
      setSaveDialogOpen(false);
      setSavingView(false);
    } catch (error) {
      setSavingView(false);
      throw error;
    }
  };

  return (
    <PortalCommandPaletteRoot
      onSaveView={openSaveDialog}
      workspace={{ ...workspace.chrome.palette, navGroups, navShortcuts }}
    >
      <div>
        <PortalChromeSavedViewsSync
          applySavedView={workspace.chrome.savedViews.applySavedView}
          deleteSavedView={deleteSavedView}
          filtersActive={workspace.chrome.header.filtersActive}
          saveCurrentView={saveCurrentView}
          savedViews={workspace.chrome.savedViews.savedViews || EMPTY_SAVED_VIEWS}
          toggleSavedViewFavorite={toggleSavedViewFavorite}
        />
        {workspace.chrome.palette.has(P.MANAGE_QUERIES) ? (
          <PortalChromeQuickActionSync label="New query" onSelect={createQuery} />
        ) : null}
        <PipelineBoardProvider workspace={workspace.chrome.header}>
          <PortalWorkspaceHeader workspace={workspace.chrome.header} />
          <WorkspaceRecords workspace={workspace} />
        </PipelineBoardProvider>
        <PortalWorkspaceSpreadsheetModals workspace={workspace.modal} />
      </div>
      {SaveViewDialog ? (
        <SaveViewDialog
          onClose={closeSaveDialog}
          onSave={saveDialogView}
          open={saveDialogOpen}
          saving={savingView}
        />
      ) : null}
      <PortalDocumentPreview />
    </PortalCommandPaletteRoot>
  );
}
