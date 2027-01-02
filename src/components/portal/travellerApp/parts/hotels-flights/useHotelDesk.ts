"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { usePortalToast } from "@/components/portal/PortalToast";
import type { RecordSave, RecordValues } from "@/components/portal/record/recordSave";
import { useClashMutation } from "@/components/portal/useClashMutation";
import { mapMutationError } from "@/lib/portal/runMutation";
import { type Hotel, hotelFieldOf } from "./hotelFields";

/** The commands for a trip's hotels. A change sends only the fields that changed. */
export function useHotelDesk(jobCardId: string) {
  const createHotel = useMutation(api.crm.ops.createHotel);
  const updateHotel = useClashMutation(api.crm.ops.updateHotel);
  const toast = usePortalToast();
  const settle = async (
    send: () => Promise<{ id: string }>,
    done: string
  ): ReturnType<RecordSave> => {
    try {
      await send();
    } catch (cause) {
      const message = mapMutationError(cause, "Unable to save.");
      const field = hotelFieldOf(message);
      return field
        ? { fieldErrors: { [field]: message }, ok: false }
        : { error: message, ok: false };
    }
    toast.success(done);
    return { ok: true };
  };
  return {
    /** `removed` is the hotel that is added again: what this form does not show comes back with it. */
    add: async (values: RecordValues, removed?: Hotel): ReturnType<RecordSave> => {
      const { name = "", ...rest } = values;
      const { earlyCheckIn, lateCheckout, specialInstructions } = removed ?? {};
      // All in one call: a second one that is refused would leave half a hotel behind.
      const whole = { ...rest, earlyCheckIn, jobCardId, lateCheckout, name, specialInstructions };
      return await settle(() => createHotel(whole), "Hotel added");
    },
    /** `opened` is the hotel as this person saw it: the server refuses a change made on anything else. */
    change: (hotelId: string, patch: RecordValues, opened: RecordValues) => {
      const seen = Object.fromEntries(Object.entries(opened).filter(([name]) => name in patch));
      return settle(() => updateHotel({ ...patch, hotelId, seen }), "Hotel saved");
    },
  };
}

export type HotelDesk = ReturnType<typeof useHotelDesk>;
