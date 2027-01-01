"use client";

import { api } from "@convex/_generated/api";
import { useMutation, usePaginatedQuery } from "convex/react";
import { useClashMutation } from "@/components/portal/useClashMutation";
import { Button } from "@/components/ui/application-button";
import { changedFields } from "@/lib/portal/recordChanges";
import {
  type FeedbackDraft,
  type FeedbackEntry,
  type FeedbackJob,
  PostTourFeedbackView,
} from "./PostTourFeedbackView";

const PAGE_SIZE = 20;

async function uploadFeedbackPhoto(entry: FeedbackEntry, file: File) {
  const params = new URLSearchParams({ feedbackId: entry.id, fileName: file.name });
  const result = await fetch(`/api/portal/post-tour/photos?${params}`, {
    body: file,
    headers: { "Content-Type": file.type },
    method: "POST",
  });
  if (!result.ok) {
    throw new Error("Photo upload failed");
  }
}

/** The words of a feedback, without the rest of the entry the form was opened from. */
const feedbackWords = ({ category, comment, vendorName, vendorRating }: FeedbackDraft) => ({
  category,
  comment,
  vendorName,
  vendorRating,
});

function useFeedbackActions(job: FeedbackJob | null) {
  const create = useMutation(api.crm.postTourFeedback.create);
  const update = useClashMutation(api.crm.postTourFeedback.update);
  const remove = useMutation(api.crm.postTourFeedback.remove);
  const removePhoto = useMutation(api.crm.postTourFeedback.removePhoto);
  const save = async (draft: FeedbackDraft) => {
    if (!job?.canCompose) {
      throw new Error("Select an assigned Job Card");
    }
    await create({ ...draft, jobCardId: job.jobCardId });
  };
  const updateEntry = async (entry: FeedbackEntry, draft: FeedbackDraft, opened: FeedbackDraft) => {
    const current = feedbackWords(draft);
    const change = changedFields({ current, opened: feedbackWords(opened) });
    if (change) {
      await update({ ...current, feedbackId: entry.id, seen: change.seen });
    }
  };
  const deleteEntry = async (entry: FeedbackEntry) => {
    await remove({ feedbackId: entry.id });
  };
  const deletePhoto = async (photoId: FeedbackEntry["photos"][number]["id"]) => {
    await removePhoto({ photoId });
  };
  return {
    onDelete: deleteEntry,
    onRemovePhoto: deletePhoto,
    onSave: save,
    onUpdate: updateEntry,
    onUpload: uploadFeedbackPhoto,
  };
}

/** The team's own notes about one tour, or the latest about any of them. */
export function TeamNotes({ job }: { job: FeedbackJob | null }) {
  const { loadMore, results, status } = usePaginatedQuery(
    api.crm.postTourFeedback.list,
    job ? { jobCardId: job.jobCardId } : {},
    { initialNumItems: PAGE_SIZE }
  );
  const actions = useFeedbackActions(job);
  const more = () => loadMore(PAGE_SIZE);
  return (
    <>
      <PostTourFeedbackView
        entries={results}
        job={job}
        loading={status === "LoadingFirstPage"}
        {...actions}
      />
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <Button
          className="mt-4"
          disabled={status === "LoadingMore"}
          onClick={more}
          type="button"
          variant="outline"
        >
          Load more feedback
        </Button>
      ) : null}
    </>
  );
}
