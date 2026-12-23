"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { mapMutationError } from "@/lib/portal/runMutation";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { OFFLINE_MESSAGE, useOffline } from "../../useOffline";
import type { Focus } from "./photoCrop";
import { photoProblem } from "./photoFile";
import { CutOffError, sendPhoto } from "./sendPhoto";

export type TripPhotos = FunctionReturnType<typeof api.crm.tripPhotos.listForJob>;
export type Photo = NonNullable<TripPhotos["trip"]>;

/** The whole trip's photo; a group's goes by its Travel Batch's id. */
export const TRIP = "trip";

/** A point moved here and not saved: on which photo, and where that photo's point was then. */
interface MovedPoint {
  focus: Focus;
  from: Focus;
  path: string;
}

/** A chosen file on its way. Its controller stops it, and tells one upload from the next. */
export interface Upload {
  /** The photo that was there when it began: once another is there, this one has arrived. */
  before: string | null;
  controller: AbortController;
  file: File;
  key: string;
  /** The chosen photo, to look at while it goes. */
  picture: string | null;
  problem: string;
  /** From 0 to 1. */
  sent: number;
  /** Once it has arrived it is out of sight, and kept only until the server has answered. */
  state: "arrived" | "checking" | "cut" | "refused" | "sending";
}

const same = (a: Focus, b: Focus) => a.x === b.x && a.y === b.y;

export function photoOf(list: TripPhotos | undefined, key: string): Photo | null {
  return (
    (key === TRIP
      ? list?.trip
      : list?.batches.find(({ travelBatchId }) => travelBatchId === key)?.photo) ?? null
  );
}

/** How a moved point stands against the photo as it is now. */
function standing(photo: Photo | null, moved: MovedPoint | undefined) {
  if (!moved) {
    return "saved";
  }
  if (photo?.path !== moved.path) {
    return photo ? "replaced" : "removed";
  }
  if (same(photo.focus, moved.focus)) {
    return "saved";
  }
  return same(photo.focus, moved.from) ? "moved" : "clash";
}

type MovedPoints = Readonly<Record<string, MovedPoint>>;

function without(key: string, { [key]: _dropped, ...rest }: MovedPoints): MovedPoints {
  return rest;
}

/** Whose photo a key names, as the server asks for it. */
type OwnerOf = (
  key: string
) =>
  | { destinationGuideId: Id<"destinationGuides"> }
  | { jobCardId: Id<"jobCards">; travelBatchId: Id<"travelBatches"> | undefined };

/** The points moved on this screen, each on its own photo. */
function usePoints(ownerOf: OwnerOf, list: TripPhotos | undefined) {
  const setFocus = useMutation(api.crm.tripPhotos.setFocus);
  const toast = usePortalToast();
  const offline = useOffline();
  const [points, setPoints] = useState<MovedPoints>({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const drop = (key: string) => {
    setProblem("");
    setPoints((now) => without(key, now));
  };
  const standingOf = (key: string) => standing(photoOf(list, key), points[key]);
  return {
    /** Forgets a moved point: the saved one shows again. */
    drop,
    dropAll: () => {
      setProblem("");
      setPoints({});
    },
    focusOf: (key: string) => {
      const how = standingOf(key);
      return how === "moved" || how === "clash" ? points[key].focus : photoOf(list, key)?.focus;
    },
    keepMine: (key: string) => {
      const photo = photoOf(list, key);
      if (photo) {
        setProblem("");
        setPoints((now) => ({ ...now, [key]: { ...now[key], from: photo.focus } }));
      }
    },
    move: (key: string, focus: Focus) => {
      const photo = photoOf(list, key);
      if (photo && !saving) {
        setProblem("");
        setPoints((now) => ({
          ...now,
          [key]: { focus, from: photo.focus, path: photo.path, ...pinned(now[key], photo) },
        }));
      }
    },
    moved: Object.keys(points),
    problem,
    save: async (key: string) => {
      const { focus, from, path } = points[key];
      if (offline) {
        setProblem(OFFLINE_MESSAGE);
        return;
      }
      setProblem("");
      setSaving(true);
      try {
        await setFocus({ focus, seen: { focus: from, path }, ...ownerOf(key) });
        drop(key);
        toast.success("Point saved");
      } catch (cause) {
        setProblem(mapMutationError(cause, "Not saved. Try again."));
      }
      setSaving(false);
    },
    saving,
    /** While this person's own save runs, a photo that changes is their own doing. */
    standingOf: (key: string) => {
      const how = standingOf(key);
      return how === "clash" && saving ? "moved" : how;
    },
  };
}

/** The point the move began from stays: that is how another person's move shows. */
const pinned = (before: MovedPoint | undefined, photo: Photo) =>
  before?.path === photo.path ? { from: before.from } : {};

/** SAFETY: the Job Card's id comes from its own address, a group's from the list read above. */
const tripOwner = (jobCardId: string, key: string) => ({
  jobCardId: jobCardId as Id<"jobCards">,
  travelBatchId: key === TRIP ? undefined : (key as Id<"travelBatches">),
});

/** The file being sent. One at a time: what a person sees of it is the photo itself. */
function useUpload(
  ownerOf: OwnerOf,
  list: TripPhotos | undefined,
  onArrive: (key: string) => void
) {
  const toast = usePortalToast();
  const offline = useOffline();
  const [upload, setUpload] = useState<Upload | null>(null);
  const picture = upload?.picture;
  const controller = upload?.controller;
  useEffect(() => () => controller?.abort(), [controller]);
  useEffect(() => {
    if (picture) {
      return () => URL.revokeObjectURL(picture);
    }
  }, [picture]);
  // The live read is what says a photo has arrived, also when the answer to the upload was lost.
  if (
    upload?.sent === 1 &&
    upload.state !== "arrived" &&
    (photoOf(list, upload.key)?.path ?? null) !== upload.before
  ) {
    onArrive(upload.key);
    setUpload({ ...upload, picture: null, state: "arrived" });
  }

  const send = async ({ controller: own, file, key }: Upload) => {
    // Another upload, or none, may have taken its place meanwhile.
    const change = (next: Partial<Upload>) =>
      setUpload((now) =>
        now?.controller === own && now.state !== "arrived" ? { ...now, ...next } : now
      );
    if (offline) {
      change({ sent: 0, state: "cut" });
      return;
    }
    change({ sent: 0, state: "sending" });
    try {
      await sendPhoto({
        file,
        onProgress: (sent) => change({ sent }),
        owner: ownerOf(key),
        signal: own.signal,
      });
      toast.success("Photo saved");
    } catch (cause) {
      change(
        cause instanceof CutOffError
          ? { state: "cut" }
          : {
              problem: mapMutationError(cause, "The photo was not saved. Try again."),
              state: "refused",
            }
      );
    }
  };
  return {
    choose: async (key: string, file: File) => {
      const own = new AbortController();
      const chosen: Upload = {
        before: photoOf(list, key)?.path ?? null,
        controller: own,
        file,
        key,
        picture: null,
        problem: "",
        sent: 0,
        state: "checking",
      };
      setUpload(chosen);
      const problem = await photoProblem(file);
      if (own.signal.aborted) {
        return;
      }
      if (problem) {
        setUpload({ ...chosen, problem, state: "refused" });
        return;
      }
      setUpload({ ...chosen, picture: URL.createObjectURL(file), state: "sending" });
      await send(chosen);
    },
    stop: () => setUpload(null),
    tryAgain: () => {
      if (upload) {
        send(upload);
      }
    },
    upload: upload?.state === "arrived" ? null : upload,
  };
}

/** The photos in `list`, the points moved on them and the file being sent. */
export function usePhotoWork({
  list,
  ownerOf,
}: {
  list: TripPhotos | undefined;
  ownerOf: OwnerOf;
}) {
  const removePhoto = useMutation(api.crm.tripPhotos.remove);
  const toast = usePortalToast();
  const offline = useOffline();
  const points = usePoints(ownerOf, list);
  const { choose, stop, tryAgain, upload } = useUpload(ownerOf, list, points.drop);
  /** A photo this person takes away or replaces: its moved point goes without a word. */
  const [removing, setRemoving] = useState<string | null>(null);
  const ownDoing = (key: string) => key === removing || key === upload?.key;
  const isMoved = (key: string) => ["clash", "moved"].includes(points.standingOf(key));
  const pending = upload !== null && upload.state !== "refused";
  const discard = () => {
    points.dropAll();
    stop();
  };
  useUnsavedChangesGuard({ close: discard, unsaved: pending || points.moved.some(isMoved) });
  return {
    choose,
    isMoved,
    list,
    /** Points moved on a photo that someone else has replaced or removed since. */
    lost: points.moved.flatMap((key) => {
      const how = points.standingOf(key);
      return (how === "removed" || how === "replaced") && !ownDoing(key) ? [{ how, key }] : [];
    }),
    offline,
    points,
    remove: (key: string) => {
      if (offline) {
        return Promise.reject(new Error(OFFLINE_MESSAGE));
      }
      setRemoving(key);
      return removePhoto(ownerOf(key))
        .then(() => {
          points.drop(key);
          toast.success(key === TRIP ? "Photo removed" : "The group's own photo is removed");
        })
        .finally(() => setRemoving(null));
    },
    /** A photo is on its way. Looking at the file takes a moment and leaves the screen as it is. */
    sending: upload?.state === "sending",
    stop,
    tryAgain,
    upload,
  };
}

export type PhotoDesk = ReturnType<typeof usePhotoWork>;

/** The photos of one trip: the whole trip's and each group's own. */
export function usePhotoDesk(jobCardId: string) {
  const list = useTrackedQuery(api.crm.tripPhotos.listForJob, {
    jobCardId: tripOwner(jobCardId, TRIP).jobCardId,
  });
  return usePhotoWork({ list, ownerOf: (key) => tripOwner(jobCardId, key) });
}
