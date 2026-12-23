// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useRef, useState } from "react";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { PartFrame } from "../../PartFrame";
import { PartWaiting } from "../../PartNotice";
import { usePartPlace } from "../../partPlace";
import { ContactRow, ManagerRow } from "./ContactRow";
import { ContactsScreen } from "./ContactsScreen";
import {
  type ContactWords,
  contactProblems,
  NEW_CONTACT,
  NEW_CONTACT_FIELDS,
} from "./contactFields";
import { PhoneGroup } from "./PhoneGroup";
import { RowForm } from "./RowForm";
import { useContactDesk } from "./useContactDesk";
import { useKeptRows } from "./useKeptRows";
import { useRowEdit } from "./useRowEdit";
import { useTourManagers } from "./useTourManagers";

/** The trip's tour managers, who are always shown, then the contacts Operations keep. */
export default function ContactsPart() {
  const { jobCardId } = usePartPlace();
  const contacts = useTrackedQuery(api.crm.tripContacts.list, { jobCardId });
  const managers = useTourManagers(jobCardId);
  const desk = useContactDesk(jobCardId);
  const listRef = useRef<HTMLUListElement>(null);
  const [group, setGroup] = useState("");
  const rows = useKeptRows(contacts);
  const { formRef, noticeRef, ...add } = useRowEdit({
    isNew: true,
    listRef,
    save: async (patch) => {
      const { sees, ...words } = { ...NEW_CONTACT, ...patch };
      return await desk.saveForm({
        // SAFETY: NEW_CONTACT holds the three texts besides who sees the contact.
        ...(words as ContactWords),
        shownToTravellers: sees === "travellers",
      });
    },
    values: NEW_CONTACT,
  });

  const groups = [
    ...new Map(managers?.flatMap((row) => (row.group ? [[row.group.id, row.group]] : []))).values(),
  ].sort((a, b) => a.code.localeCompare(b.code));
  const phoneGroup = groups.find(({ id }) => id === group) ?? groups[0];
  const loaded = rows !== null && managers !== undefined;
  const here = (rows ?? []).flatMap(({ gone, row }) => (gone ? [] : [row]));
  const empty = loaded && here.length === 0 && !add.editing;
  return (
    <PartFrame
      help="Travellers see the ones that are switched on. Tour managers see them all in Citius Connect."
      phone={
        <ContactsScreen
          managers={(managers ?? [])
            .filter((row) => !row.group || row.group.id === phoneGroup?.id)
            .map(({ id, name, phone, word }) => ({ about: word, id, name, phone }))}
          people={here
            .filter(({ shownToTravellers }) => shownToTravellers)
            .map(({ id, name, phone, role }) => ({ about: role, id, name, phone }))}
        />
      }
      phoneSwitch={
        phoneGroup && groups.length > 1 ? (
          <PhoneGroup groups={groups} onChange={setGroup} value={phoneGroup.id} />
        ) : undefined
      }
      second={
        loaded
          ? {
              id: "add-contact",
              label: "Add a contact",
              onSelect: add.begin,
            }
          : null
      }
    >
      {loaded ? null : <PartWaiting />}
      {add.editing ? (
        <div className="border-brand-border border-b">
          <RowForm
            edit={add}
            fields={NEW_CONTACT_FIELDS}
            formRef={formRef}
            label="Add a contact"
            noticeRef={noticeRef}
            problems={contactProblems}
            saveLabel="Add contact"
          />
        </div>
      ) : null}
      {loaded ? (
        <ul
          aria-label="Contacts"
          className="divide-y divide-brand-border outline-none"
          ref={listRef}
          tabIndex={-1}
        >
          {managers.map((row) => (
            <ManagerRow
              about={`Tour manager${row.group ? `, ${row.group.code}` : ""}`}
              id={row.id}
              key={row.id}
              name={row.name}
              phone={row.phone}
            />
          ))}
          {rows.map(({ gone, row }) => (
            <ContactRow contact={row} desk={desk} gone={gone} key={row.id} listRef={listRef} />
          ))}
        </ul>
      ) : null}
      {empty ? (
        <p
          className={`max-w-prose text-brand-muted text-sm ${managers.length > 0 ? "border-brand-border border-t pt-3.5" : ""}`}
        >
          No contact yet. Add the local agent, a hospital or an emergency number, so travellers know
          who to call.
        </p>
      ) : null}
    </PartFrame>
  );
}
