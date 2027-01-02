"use client";

import {
  applyJobCardLink,
  applyPnrLink,
  applyProposalQueryLink,
  applyQueryLink,
  applyTravellerLink,
  reconcileLinkedSelections,
  withoutLastLink,
} from "@/lib/portal/entityModalLinks";
import { ownerOfChosen } from "@/lib/portal/ownersSeen";

export function useEntityModalLinking({
  modal,
  form,
  patchForm,
  queries,
  jobCards,
  travellers,
  pnrs,
}) {
  const handleProposalQuerySelect = (queryIds) => {
    let nextQueryIds = [];
    if (Array.isArray(queryIds)) {
      nextQueryIds = queryIds;
    } else if (queryIds) {
      nextQueryIds = [queryIds];
    }
    const primaryQueryId = nextQueryIds[0] || "";
    const queryWith = (id) => queries.find((query) => query.id === id);
    // With every Query taken off, the form still holds what the last one filled in.
    const lastQueryId = form.queryId || form._lastQueryId;
    const link =
      primaryQueryId && primaryQueryId !== form.queryId
        ? applyProposalQueryLink(form, queryWith(lastQueryId), queryWith(primaryQueryId))
        : {};
    patchForm({
      ...link,
      _lastQueryId: primaryQueryId ? "" : lastQueryId,
      queryId: primaryQueryId,
      queryIds: nextQueryIds,
    });
  };

  const handleJobQuerySelect = (queryId) => {
    const queryWith = (id) => queries.find((query) => query.id === id);
    patchForm(
      withoutLastLink(form, applyQueryLink({}, queryWith(form.queryId)), {
        profitPerPax: "",
        sellingPricePerPax: "",
        ...applyQueryLink(form, queryWith(queryId)),
        _confirmedOfferQueryId: "",
        _confirmedOfferState: queryId ? "loading" : "missing",
        proposalId: "",
        queryId: queryId || "",
      })
    );
  };

  /** Applies a chosen link, and clears the links that depended on the Job Card it replaces. */
  const patchLinks = (patch) =>
    patchForm({
      ...patch,
      ...reconcileLinkedSelections(form, { ...form, ...patch }, { pnrs, travellers }),
    });

  const handleJobCardSelect = (jobCardId) => {
    const jobWith = (id) => jobCards.find((job) => job.id === id);
    patchLinks(
      withoutLastLink(form, applyJobCardLink({}, jobWith(form.jobCardId), modal), {
        ...applyJobCardLink(form, jobWith(jobCardId), modal),
        jobCardId: jobCardId || "",
        ...ownerOfChosen(modal, jobWith(jobCardId), form._owners),
      })
    );
  };

  const handleTravellerSelect = (travellerId) => {
    const linkedTraveller = travellers.find((traveller) => traveller.id === travellerId);
    const patch = applyTravellerLink(form, linkedTraveller, modal);
    if (linkedTraveller?.jobCardId) {
      const linkedJob = jobCards.find((job) => job.id === linkedTraveller.jobCardId);
      Object.assign(
        patch,
        applyJobCardLink({ ...form, ...patch }, linkedJob, modal, { onlyEmpty: true })
      );
    }
    patchLinks(patch);
  };

  const handlePnrSelect = (pnrId) => {
    const linkedPnr = pnrs.find((pnr) => pnr.id === pnrId);
    const patch = applyPnrLink(form, linkedPnr, modal);
    if (linkedPnr?.jobCardId) {
      const linkedJob = jobCards.find((job) => job.id === linkedPnr.jobCardId);
      Object.assign(patch, applyJobCardLink({ ...form, ...patch }, linkedJob, modal));
    }
    patchLinks(patch);
  };

  return {
    handleJobCardSelect,
    handleJobQuerySelect,
    handlePnrSelect,
    handleProposalQuerySelect,
    handleTravellerSelect,
  };
}
