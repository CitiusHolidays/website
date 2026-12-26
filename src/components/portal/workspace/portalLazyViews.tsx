"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { lateView } from "@/components/portal/lateView";
import { lateCode } from "@/lib/portal/lateCode";
import { PortalViewLoading } from "./portalAdminHelpers";

const PORTAL_VIEW_MODULES = {
  AccountsJobCardView: () => import("./accounts/AccountsJobCardView"),
  ActivityView: () => import("./admin/ActivityView"),
  ApprovalsView: () => import("./admin/ApprovalsView"),
  ContractingView: () => import("./ContractingView"),
  DashboardView: () => import("@/components/portal/dashboard/DashboardView"),
  EventPhotoBoothView: () => import("./EventPhotoBoothView"),
  ExpensesView: () => import("./admin/ExpensesView"),
  FinanceView: () => import("./admin/FinanceView"),
  HotelRoomingView: () => import("./operations/HotelRoomingView"),
  InboundLeadsView: () => import("./InboundLeadsView"),
  JobCardsView: () => import("./operations/JobCardsView"),
  LeaveView: () => import("./admin/LeaveView"),
  OfficeCheckInView: () => import("./officeCheckIn/OfficeCheckInView"),
  PassportDocumentsView: () => import("./operations/PassportDocumentsView"),
  PipelineView: () => import("@/components/portal/pipeline/PipelineView"),
  PnrView: () => import("./ticketing/PnrView"),
  ProposalsView: () => import("./ProposalsView"),
  QueriesView: () => import("./QueriesView"),
  ReportsView: () => import("./admin/ReportsView"),
  SeatView: () => import("./ticketing/SeatView"),
  SettingsView: () => import("./admin/SettingsView"),
  TeamView: () => import("./admin/TeamView"),
  TicketDashboardView: () => import("./ticketing/TicketDashboardView"),
  TicketsView: () => import("./ticketing/TicketsView"),
  TourManagersView: () => import("./operations/TourManagersView"),
  TravellersView: () => import("./operations/TravellersView"),
  VisaTrackingView: () => import("./operations/VisaTrackingView"),
};

export type PortalLazyViewKey = keyof typeof PORTAL_VIEW_MODULES;

const downloads = new Map<string, () => Promise<void>>();

/** Starts downloading a view's code before the click, so that the click shows the view itself. */
export async function preloadPortalView(component: PortalLazyViewKey): Promise<void> {
  await downloads.get(component)?.();
}

function portalViewLoading() {
  return <PortalViewLoading />;
}

function lazyView<TModule extends object, TExportName extends keyof TModule & string>(
  loader: () => Promise<TModule>,
  exportName: TExportName
) {
  type Props =
    TModule[TExportName] extends ComponentType<infer ComponentProps extends object>
      ? ComponentProps
      : never;

  // SAFETY: Props is inferred from this same export, so the loaded component accepts them.
  const load = () => loader().then((module) => module[exportName] as ComponentType<Props>);
  const late = lateCode(load);
  downloads.set(exportName, late.ahead);
  return lateView<Props>({
    FromServer: dynamic<Props>(load, { loading: portalViewLoading }),
    Loading: PortalViewLoading,
    late,
  });
}

export const AccountsJobCardView = lazyView(
  PORTAL_VIEW_MODULES.AccountsJobCardView,
  "AccountsJobCardView"
);
export const ActivityView = lazyView(PORTAL_VIEW_MODULES.ActivityView, "ActivityView");
export const ApprovalsView = lazyView(PORTAL_VIEW_MODULES.ApprovalsView, "ApprovalsView");
export const ContractingView = lazyView(PORTAL_VIEW_MODULES.ContractingView, "ContractingView");
export const DashboardView = lazyView(PORTAL_VIEW_MODULES.DashboardView, "DashboardView");
export const EventPhotoBoothView = lazyView(
  PORTAL_VIEW_MODULES.EventPhotoBoothView,
  "EventPhotoBoothView"
);
export const ExpensesView = lazyView(PORTAL_VIEW_MODULES.ExpensesView, "ExpensesView");
export const FinanceView = lazyView(PORTAL_VIEW_MODULES.FinanceView, "FinanceView");
export const HotelRoomingView = lazyView(PORTAL_VIEW_MODULES.HotelRoomingView, "HotelRoomingView");
export const InboundLeadsView = lazyView(PORTAL_VIEW_MODULES.InboundLeadsView, "InboundLeadsView");
export const JobCardsView = lazyView(PORTAL_VIEW_MODULES.JobCardsView, "JobCardsView");
export const LeaveView = lazyView(PORTAL_VIEW_MODULES.LeaveView, "LeaveView");
export const OfficeCheckInView = lazyView(
  PORTAL_VIEW_MODULES.OfficeCheckInView,
  "OfficeCheckInView"
);
export const PassportDocumentsView = lazyView(
  PORTAL_VIEW_MODULES.PassportDocumentsView,
  "PassportDocumentsView"
);
export const PipelineView = lazyView(PORTAL_VIEW_MODULES.PipelineView, "PipelineView");
export const PnrView = lazyView(PORTAL_VIEW_MODULES.PnrView, "PnrView");
export const ProposalsView = lazyView(PORTAL_VIEW_MODULES.ProposalsView, "ProposalsView");
export const QueriesView = lazyView(PORTAL_VIEW_MODULES.QueriesView, "QueriesView");
export const ReportsView = lazyView(PORTAL_VIEW_MODULES.ReportsView, "ReportsView");
export const SeatView = lazyView(PORTAL_VIEW_MODULES.SeatView, "SeatView");
export const SettingsView = lazyView(PORTAL_VIEW_MODULES.SettingsView, "SettingsView");
export const TeamView = lazyView(PORTAL_VIEW_MODULES.TeamView, "TeamView");
export const TicketDashboardView = lazyView(
  PORTAL_VIEW_MODULES.TicketDashboardView,
  "TicketDashboardView"
);
export const TicketsView = lazyView(PORTAL_VIEW_MODULES.TicketsView, "TicketsView");
export const TourManagersView = lazyView(PORTAL_VIEW_MODULES.TourManagersView, "TourManagersView");
export const TravellersView = lazyView(PORTAL_VIEW_MODULES.TravellersView, "TravellersView");
export const VisaTrackingView = lazyView(PORTAL_VIEW_MODULES.VisaTrackingView, "VisaTrackingView");
