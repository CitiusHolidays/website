"use client";

import { api } from "@convex/_generated/api";
import { useMutation, useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useMemo, useRef, useState } from "react";
import { focusInviteList } from "@/components/portal/jobCard/focusInviteList";
import {
  type InviteRow,
  type InviteTraveller,
  inviteTravellers,
  type Skips,
  type TravellerId,
  travellers,
} from "@/components/portal/jobCard/inviteStates";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useOffline } from "../../useOffline";
import { type Asked, askAbout, askedKey, refusedWords } from "./inviteWords";

/** Later than a dialog leaves and gives the focus back (docs/TRANSITION_POLICY.md: 150ms). */
const DIALOG_GONE_MS = 300;

type Preview = FunctionReturnType<typeof api.customerTripInviteEmails.preview>;

/**
 * Who on the whole trip can be emailed. One read answers for every choice, since the server leaves
 * out the same people whoever is named. A refusal comes back as a value: thrown while drawing, as
 * `useQuery` does, it would take the part away with the links in it.
 */
export function useEmailPreview(jobCardId: string) {
  const asked = useMemo(
    () => ({ trip: { args: { jobCardId }, query: api.customerTripInviteEmails.preview } }),
    [jobCardId]
  );
  // SAFETY: the one query asked for here is `preview`, and `useQueries` gives its answer or an Error.
  const { trip } = useQueries(asked) as Record<string, Error | Preview | undefined>;
  const preview = trip instanceof Error ? undefined : trip;
  return {
    noCountryCode: new Set(
      preview?.phoneWithoutCountryCode.map(({ travellerId }) => travellerId)
    ) satisfies ReadonlySet<TravellerId>,
    paused: preview?.paused ?? false,
    refused: trip instanceof Error ? trip : null,
    skips: preview
      ? (new Map(
          preview.skipped.map(({ reason, travellerId }) => [travellerId, reason])
        ) satisfies Skips)
      : null,
    waiting: trip === undefined,
  };
}

export type EmailPreview = ReturnType<typeof useEmailPreview>;

/**
 * The question before invites are emailed, and sending them once. Who it names and the number on the
 * button stay as they were asked: if they change meanwhile the server refuses, and the new ones are asked.
 */
export function useInviteSending(
  jobCardId: string,
  rows: readonly InviteRow[],
  { noCountryCode, skips }: EmailPreview
) {
  const send = useMutation(api.customerTripInviteEmails.send);
  const toast = usePortalToast();
  const offline = useOffline();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [named, setNamed] = useState<readonly TravellerId[]>([]);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [refused, setRefused] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);
  const whenSent = useRef(() => {
    // Set by whoever asks.
  });
  /** One name for one send, kept for every retry of it. A new invite to the same people has another. */
  const attempt = useRef({ id: "", of: "" });

  // Once everyone is invited the button that asked is gone, and the dialog cannot give the focus back.
  useEffect(() => {
    if (open) {
      return () => {
        setTimeout(focusInviteList, DIALOG_GONE_MS);
      };
    }
  }, [open]);

  const about = (ids: readonly TravellerId[]) => {
    const wanted = new Set(ids);
    return skips
      ? askAbout(
          inviteTravellers(rows, skips).filter(({ travellerId }) => wanted.has(travellerId)),
          skips,
          noCountryCode
        )
      : null;
  };
  // After a refusal the people as they are now are asked, as soon as they are here.
  const now = open && refused ? about(named) : null;
  if (now && asked && askedKey(now) !== askedKey(asked)) {
    setAsked(now);
    setRefused(false);
  }

  const ask = (people: readonly InviteTraveller[], sent: () => void) => {
    const ids = people.map(({ travellerId }) => travellerId);
    whenSent.current = sent;
    setNamed(ids);
    setAsked(about(ids));
    setRefused(false);
    setProblem(null);
    setOpen(true);
  };
  const confirm = async () => {
    if (sending.current || !asked) {
      return;
    }
    if (offline) {
      setProblem("You are offline. Send it when you are back.");
      return;
    }
    const of = askedKey(asked);
    if (attempt.current.of !== of) {
      attempt.current = { id: crypto.randomUUID(), of };
    }
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const { recipientCount } = await send({
        clientSendId: attempt.current.id,
        expectedRecipientCount: asked.recipients.length,
        jobCardId,
        travellerIds: asked.travellerIds,
      });
      attempt.current = { id: "", of: "" };
      setOpen(false);
      whenSent.current();
      toast.success(`Invites are on their way to ${travellers(recipientCount)}`);
    } catch (cause) {
      setProblem(refusedWords(cause));
      setRefused(true);
    }
    sending.current = false;
    setBusy(false);
  };
  return {
    ask,
    asked,
    busy,
    close: () => setOpen(false),
    confirm,
    /** The line went while it was being sent. Convex sends it again by itself, under the same name. */
    cutOff: busy && offline,
    open,
    problem,
  };
}

export type InviteSending = ReturnType<typeof useInviteSending>;
