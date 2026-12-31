"use client";

import { useState } from "react";
import {
  SAVE_VIEW_FAILURE,
  saveViewDialog,
  saveViewIntent,
} from "@/components/portal/commandWindows";
import { PortalTooltip } from "@/components/portal/PortalTooltip";
import { type PortalSavedView, usePortalChrome } from "@/components/portal/portalChromeState";
import { useLateWindow } from "@/components/portal/useLateCode";
import type { SaveCurrentViewOptions } from "@/components/portal/workspace/workspaceStateTypes";
import { Button } from "@/components/ui/application-button";
import { useModShortcutLabel } from "@/lib/portal/shortcutLabels";

const MAX_VIEWS_SHOWN = 5;

function SavedViewButton({
  applySavedView,
  onNavigate,
  view,
}: {
  applySavedView?: (view: PortalSavedView) => void;
  onNavigate?: () => void;
  view: PortalSavedView;
}) {
  const handleApply = () => {
    applySavedView?.(view);
    onNavigate?.();
  };
  return (
    <PortalTooltip content={view.name}>
      <Button
        className="portal-nav-link flex min-h-11 w-full items-center rounded-lg px-3 py-1.5 text-left font-normal text-brand-muted text-sm transition-colors hover:bg-brand-dark/5 hover:text-brand-dark lg:pointer-fine:min-h-9 lg:px-2.5"
        onClick={handleApply}
        type="button"
      >
        <span className="truncate">{view.name}</span>
      </Button>
    </PortalTooltip>
  );
}

function SavedViewList({
  applySavedView,
  onNavigate,
  showAll,
  views,
}: {
  applySavedView?: (view: PortalSavedView) => void;
  onNavigate?: () => void;
  showAll: boolean;
  views: PortalSavedView[];
}) {
  const modShortcutLabel = useModShortcutLabel();
  const shown = showAll ? views : views.slice(0, MAX_VIEWS_SHOWN);
  const hidden = views.length - shown.length;
  return (
    <div className="space-y-0.5">
      {shown.map((view) => (
        <SavedViewButton
          applySavedView={applySavedView}
          key={view.id}
          onNavigate={onNavigate}
          view={view}
        />
      ))}
      {hidden > 0 ? (
        <p className="px-2.5 pt-1 text-brand-muted text-xs">
          +{hidden} more in {modShortcutLabel} palette
        </p>
      ) : null}
    </div>
  );
}

/**
 * Pinned views, then the person's other saved views. Views exist only while a workspace page is
 * mounted, so stand-alone pages show neither. "Save view" shows while filters or a search are on, in a
 * heading that keeps its height; before the first view is saved that heading comes with it.
 */
export function PortalNavViews({
  canSave = true,
  onNavigate,
  showAll = false,
}: {
  /** Off in a flyout and the phone sheet, which close when the save dialog takes focus. */
  canSave?: boolean;
  onNavigate?: () => void;
  /** On in the phone sheet, where no keyboard shortcut leads to the rest. */
  showAll?: boolean;
}) {
  const { savedViewActions } = usePortalChrome();
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [savingView, setSavingView] = useState(false);
  const views = savedViewActions?.savedViews ?? [];
  const pinned = views.filter((view) => view.isFavorite);
  const saved = views.filter((view) => !view.isFavorite);

  const { code: SaveViewDialog, openWindow: openSaveDialog } = useLateWindow(saveViewDialog, {
    failure: SAVE_VIEW_FAILURE,
    show: () => setSaveDialogOpen(true),
  });
  const closeSaveDialog = () => setSaveDialogOpen(false);
  const handleSaveView = async (name: string, options?: SaveCurrentViewOptions) => {
    if (!savedViewActions?.saveCurrentView) {
      return;
    }
    setSavingView(true);
    try {
      await savedViewActions.saveCurrentView(name, options);
      setSavingView(false);
    } catch (error) {
      setSavingView(false);
      throw error;
    }
  };

  const savesHere = canSave && savedViewActions?.saveCurrentView !== undefined;
  const savesNow = savesHere && Boolean(savedViewActions?.filtersActive);
  const sections = [
    { label: "Pinned views", views: pinned },
    { label: "Saved views", views: saved },
  ].filter(
    // The first view has to be saved somewhere, so the heading also comes for the button alone.
    (section) =>
      section.views.length > 0 ||
      (savesNow && views.length === 0 && section.label === "Saved views")
  );

  return (
    <>
      {sections.map((section, index) => (
        <section aria-label={section.label} className="mt-5" key={section.label}>
          <div
            className={`flex min-h-8 items-center justify-between px-3 lg:px-2.5 ${savesHere && index === 0 ? "pointer-coarse:min-h-11" : ""}`}
          >
            <span className="font-medium text-brand-muted text-xs">{section.label}</span>
            {savesNow && index === 0 ? (
              <Button
                {...saveViewIntent}
                className="min-h-8 pointer-coarse:min-h-11 rounded-md px-1.5 font-semibold text-citius-blue text-xs transition-colors hover:text-brand-dark"
                onClick={openSaveDialog}
                type="button"
              >
                Save view
              </Button>
            ) : null}
          </div>
          <SavedViewList
            applySavedView={savedViewActions?.applySavedView}
            onNavigate={onNavigate}
            showAll={showAll}
            views={section.views}
          />
        </section>
      ))}
      {SaveViewDialog ? (
        <SaveViewDialog
          onClose={closeSaveDialog}
          onSave={handleSaveView}
          open={saveDialogOpen}
          saving={savingView}
        />
      ) : null}
    </>
  );
}
