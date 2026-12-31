"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useRef, useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useOffline } from "../../useOffline";
import { type Audience, people, type Reach, refusedWords } from "./announcementWords";
import type { ReachAnswer } from "./useAnnouncements";

const readable = (answer: ReachAnswer) => (answer instanceof Error ? undefined : answer);

/**
 * The question before an announcement goes out, and sending it once. The number on the button stays
 * as it was asked: if the travellers change meanwhile the server refuses, and the new number is asked.
 */
export function useSending({
  audience,
  jobCardId,
  live,
  onSent,
  text,
}: {
  audience: Audience;
  jobCardId: string;
  /** How many people the choice reaches now. */
  live: ReachAnswer;
  onSent: () => void;
  text: string;
}) {
  const send = useMutation(api.crm.officeAnnouncements.send);
  const toast = usePortalToast();
  const offline = useOffline();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<Reach | null>(null);
  /** The number the server did not accept; the next one that arrives is asked instead. */
  const [refused, setRefused] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const sending = useRef(false);
  /** One name for one text to one audience, kept for every retry of it. */
  const attempt = useRef({ id: "", of: "" });

  const now = readable(live);
  if (open && refused !== null && now && now.recipientCount !== refused) {
    setAsked(now);
    setRefused(null);
  }
  const reach = asked ?? now;
  const travelBatchId = audience.group?.id;
  const travellerIds = audience.chosen?.map(({ travellerId }) => travellerId);
  const body = text.trim();

  const ask = () => {
    const of = `${travellerIds?.join(" ") ?? travelBatchId ?? ""}\n${body}`;
    if (attempt.current.of !== of) {
      attempt.current = { id: crypto.randomUUID(), of };
    }
    setAsked(now ?? null);
    setRefused(null);
    setProblem(null);
    setOpen(true);
  };
  const confirm = async () => {
    if (sending.current || !reach) {
      return;
    }
    if (offline) {
      setProblem("You are offline. Your text is still here: send it when you are back.");
      return;
    }
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const { recipientCount } = await send({
        body,
        clientAnnouncementId: attempt.current.id,
        expectedRecipientCount: reach.recipientCount,
        jobCardId,
        travelBatchId,
        travellerIds,
      });
      attempt.current = { id: "", of: "" };
      setOpen(false);
      onSent();
      toast.success(`Announcement sent to ${people(recipientCount)}`);
    } catch (cause) {
      setProblem(refusedWords(cause));
      setRefused(reach.recipientCount);
    }
    sending.current = false;
    setBusy(false);
  };
  return {
    ask,
    busy,
    close: () => setOpen(false),
    confirm,
    /** The line went while it was being sent. Convex sends it again by itself, under the same name. */
    cutOff: busy && offline,
    open,
    problem,
    reach,
  };
}

export type Sending = ReturnType<typeof useSending>;
