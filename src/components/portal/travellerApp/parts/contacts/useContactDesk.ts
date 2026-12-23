"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { usePortalToast } from "@/components/portal/PortalToast";
import type { RecordSave } from "@/components/portal/record/recordSave";
import { mapMutationError } from "@/lib/portal/runMutation";
import { type Contact, type ContactWords, contactFieldOf } from "./contactFields";

type Saved = ContactWords & Pick<Contact, "shownToTravellers">;

/** A contact by its id, as this page shows it: the server refuses a change made on anything else. */
const onContact = ({ id, name, phone, role, shownToTravellers }: Contact) => ({
  contactId: id,
  seen: { name, phone, role, shownToTravellers },
});

/** The commands for a trip's contacts. */
export function useContactDesk(jobCardId: string) {
  const saveContact = useMutation(api.crm.tripContacts.save);
  const removeContact = useMutation(api.crm.tripContacts.remove);
  const toast = usePortalToast();
  /** `over` is the contact it changes; without one it is added. */
  const save = ({ name, phone, role, shownToTravellers }: Saved, over?: Contact) =>
    saveContact({
      ...(over && onContact(over)),
      jobCardId,
      name,
      phone,
      role,
      shownToTravellers,
    });
  return {
    remove: async (contact: Contact) => {
      await removeContact({ ...onContact(contact), jobCardId });
      toast.success("Contact removed");
    },
    save,
    /** From a form: a refusal comes back as words for the field it is about. */
    saveForm: async (contact: Saved, over?: Contact): ReturnType<RecordSave> => {
      try {
        await save(contact, over);
      } catch (cause) {
        const message = mapMutationError(cause, "Unable to save.");
        const field = contactFieldOf(message);
        return field
          ? { fieldErrors: { [field]: message }, ok: false }
          : { error: message, ok: false };
      }
      toast.success(over ? "Contact saved" : "Contact added");
      return { ok: true };
    },
  };
}

export type ContactDesk = ReturnType<typeof useContactDesk>;
