// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { type ReactNode, type RefObject, useState } from "react";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { Switch } from "@/components/ui/application-switch";
import { mapMutationError } from "@/lib/portal/runMutation";
import { OFFLINE_MESSAGE, useOffline } from "../../useOffline";
import {
  CONTACT_FIELDS,
  type Contact,
  type ContactWords,
  contactProblems,
  contactValues,
} from "./contactFields";
import { RowForm } from "./RowForm";
import type { ContactDesk } from "./useContactDesk";
import { useRowEdit } from "./useRowEdit";

const META = "text-[length:var(--portal-meta-size)]";

/** Name and help on the left, the number and what can be done on the right; on a phone the number is a line below. */
function RowLine({
  about,
  children,
  name,
  phone,
}: {
  about: string;
  children: ReactNode;
  name: ReactNode;
  phone: string;
}) {
  return (
    <div className="grid min-h-14 @[30rem]/part:grid-cols-[minmax(0,1fr)_auto_auto] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2.5">
      <div className="min-w-0 break-words">
        <p className="font-medium text-brand-dark text-sm">{name}</p>
        <p className={`mt-0.5 text-brand-muted ${META}`}>{about}</p>
      </div>
      <p
        className={`@[30rem]/part:col-start-2 col-start-1 @[30rem]/part:row-start-1 row-start-2 @[30rem]/part:max-w-52 break-words @[30rem]/part:text-right @[30rem]/part:text-sm text-brand-muted tabular-nums ${META}`}
      >
        {phone}
      </p>
      <div className="@[30rem]/part:col-start-3 col-start-2 @[30rem]/part:row-span-1 row-span-2 row-start-1 flex items-center gap-1">
        {children}
      </div>
    </div>
  );
}

/** A tour manager of the trip. Travellers always see theirs, so there is nothing to switch here. */
export function ManagerRow({
  about,
  id,
  name,
  phone,
}: {
  about: string;
  id: string;
  name: string;
  phone: string;
}) {
  return (
    <li>
      <RowLine
        about={about}
        name={
          <Link
            className="hover:text-citius-blue hover:underline"
            href={`/portal/tour-managers?open=tourManager&id=${encodeURIComponent(id)}`}
            prefetch={false}
          >
            {name}
          </Link>
        }
        phone={phone || "No phone number"}
      >
        <span className={`flex min-h-11 items-center text-brand-muted ${META}`}>Always shown</span>
      </RowLine>
    </li>
  );
}

function ShownSwitch({
  contact,
  onError,
  save,
}: {
  contact: Contact;
  onError: (message: string) => void;
  save: ContactDesk["save"];
}) {
  const offline = useOffline();
  /** What was just chosen, until the server has it. */
  const [chosen, setChosen] = useState<boolean | null>(null);
  const change = async (shownToTravellers: boolean) => {
    if (chosen !== null) {
      return;
    }
    if (offline) {
      onError(OFFLINE_MESSAGE);
      return;
    }
    onError("");
    setChosen(shownToTravellers);
    try {
      await save({ ...contact, shownToTravellers }, contact);
    } catch (cause) {
      onError(mapMutationError(cause, "Unable to save."));
    }
    setChosen(null);
  };
  return (
    <span className="flex min-h-11 min-w-11 items-center justify-center">
      <Switch
        aria-busy={chosen !== null || undefined}
        aria-label={`Travellers see ${contact.name}`}
        checked={chosen ?? contact.shownToTravellers}
        className="shrink-0"
        onCheckedChange={change}
      />
    </span>
  );
}

const MENU_ITEM =
  "flex min-h-10 w-full items-center rounded-lg px-3 py-2 text-left font-medium text-sm data-[highlighted]:bg-brand-light pointer-coarse:min-h-11";

function ContactMenu({
  name,
  onEdit,
  onRemove,
  triggerRef,
}: {
  name: string;
  onEdit: () => void;
  onRemove: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const [open, setOpen] = useState(false);
  const label = `More actions for ${name}`;
  return (
    <PortalActionMenu
      aria-label={label}
      contentClassName="flex w-max min-w-40 flex-col gap-0.5 p-1.5"
      fitContent
      onOpenChange={setOpen}
      open={open}
      trigger={({ ref, ...props }) => (
        <button
          {...props}
          aria-label={label}
          className="portal-record-icon-btn"
          ref={(button) => {
            ref.current = button;
            triggerRef.current = button;
          }}
          type="button"
        >
          <MoreHorizontal aria-hidden="true" size={16} />
        </button>
      )}
    >
      <button className={`${MENU_ITEM} text-brand-dark`} onClick={onEdit} type="button">
        Edit
      </button>
      <button className={`${MENU_ITEM} portal-record-menu-danger`} onClick={onRemove} type="button">
        Remove
      </button>
    </PortalActionMenu>
  );
}

/** One contact: read, edited in place, shown or hidden, removed. */
export function ContactRow({
  contact,
  desk,
  gone,
  listRef,
}: {
  contact: Contact;
  desk: ContactDesk;
  /** Someone removed it; only a form still open in it is kept. */
  gone: boolean;
  /** Takes the focus when the row is gone. */
  listRef: RefObject<HTMLElement | null>;
}) {
  const { confirm } = usePortalConfirm();
  const offline = useOffline();
  const [error, setError] = useState("");
  const { formRef, noticeRef, triggerRef, ...edit } = useRowEdit({
    gone,
    listRef,
    save: async (patch) => {
      const { shownToTravellers } = contact;
      // SAFETY: contactValues holds exactly these three texts, and a patch holds some of the same.
      const words = { ...contactValues(contact), ...patch } as ContactWords;
      return await desk.saveForm({ ...words, shownToTravellers }, gone ? undefined : contact);
    },
    values: contactValues(contact),
  });
  if (edit.editing) {
    return (
      <li>
        <RowForm
          edit={edit}
          fields={CONTACT_FIELDS}
          formRef={formRef}
          goneTitle={gone ? "Someone else removed this contact" : undefined}
          label={`Edit ${contact.name}`}
          noticeRef={noticeRef}
          problems={contactProblems}
        />
      </li>
    );
  }
  if (gone) {
    return null;
  }
  const askToRemove = async () => {
    const removed = await confirm({
      confirmLabel: "Remove",
      danger: true,
      message: `${contact.shownToTravellers ? "Travellers and tour managers" : "Tour managers"} no longer see ${contact.phone} in their app.`,
      onConfirm: async () => {
        if (offline) {
          throw new Error(OFFLINE_MESSAGE);
        }
        await desk.remove(contact);
      },
      title: `Remove ${contact.name}?`,
    });
    if (removed) {
      listRef.current?.focus();
    }
  };
  return (
    <li>
      <RowLine about={contact.role} name={contact.name} phone={contact.phone}>
        <ShownSwitch contact={contact} onError={setError} save={desk.save} />
        <ContactMenu
          name={contact.name}
          onEdit={edit.begin}
          onRemove={askToRemove}
          triggerRef={triggerRef}
        />
      </RowLine>
      {error ? (
        <p className={`pb-3 text-portal-danger ${META}`} role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}
