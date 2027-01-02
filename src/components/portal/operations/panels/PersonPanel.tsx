"use client";

import { api } from "@convex/_generated/api";
import type { SeenValues } from "@convex/crm/seenValues";
import { useAction, useMutation, useQuery } from "convex/react";
import { type ReactNode, useState } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { Input, Select, Textarea } from "@/components/portal/PortalModalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { useClashMutation } from "@/components/portal/useClashMutation";
import { Button } from "@/components/ui/application-button";
import { PORTAL_PERMISSIONS } from "@/lib/portal/constants";
import { buildThankYouDraft } from "@/lib/portal/guestContactPresentation";
import { hasPermission } from "@/lib/portal/permissions";
import { ChangedMeanwhileError } from "@/lib/portal/recordChanges";
import {
  type Departure,
  datesThing,
  dayRange,
  fullDay,
  groupName,
  newPassportThing,
  personName,
  tripThing,
  waitingPassportsStay,
} from "@/lib/portal/tripNeeds";
import { propertiesWhen } from "@/lib/runtimeValues";
import { PhoneMessagesSection } from "../../phoneMessages/PhoneMessagesSection";
import { PassportCheckScanPane } from "../../workspace/operations/PassportCheckScanPane";
import { sendPassportPicture } from "../../workspace/operations/sendPassportPicture";
import { useOperations } from "../operationsContext";
import {
  asVisaStatus,
  CALL_CHOICES,
  FOOD_CHOICES,
  GUEST_CHOICES,
  PAY_CHOICES,
  passportWord,
  VISA_CHOICES,
  visaFullWord,
} from "../people/peopleWords";
import { isGoing, isInGroup, type Person, useTripGroups } from "../useTrip";
import {
  PanelForm,
  PanelMessage,
  type Save,
  type TripPanelProps,
  useSave,
  useSayIfGone,
} from "./panelParts";
import { usePassportOffer, usePerson, useVisaRecord } from "./usePerson";
import { usePicture } from "./usePicture";
import { useSaveAgain } from "./useSaveAgain";
import { type SeenVersion, showSaved, useSeenVersion, versionSent } from "./useSeenVersion";
import { useSetVisas } from "./useSetVisas";
import { YES_NO, yesNo } from "./yesNo";

const NOT_RECORDED = { label: "Not recorded", value: "" };
const choices = (values: readonly string[]) => values.map((value) => ({ label: value, value }));
const PROMOTION = [
  { label: "Not recorded", value: "not_recorded" },
  { label: "Said yes", value: "granted" },
  { label: "Took it back", value: "withdrawn" },
] as const;
const AGES = [NOT_RECORDED, { label: "Adult", value: "adult" }, { label: "Child", value: "child" }];

function draftFrom(person: Person) {
  const known = (field: Person["notRecordedFields"][number], value: string) =>
    person.notRecordedFields.includes(field) ? "" : value;
  const [first, second] = person.guardians;
  let age = "";
  if (person.isMinor !== null) {
    age = person.isMinor ? "child" : "adult";
  }
  return {
    age,
    arrivingEarly: yesNo(person.arrivingEarly),
    biometricAppointmentDate: person.biometricAppointmentDate,
    callingStatus: String(person.callingStatus),
    consent: yesNo(person.parentalConsent !== null),
    consentNote: person.parentalConsent?.note ?? "",
    contactNo: person.contactNo,
    domesticTravelRequired: yesNo(person.domesticTravelRequired),
    email: person.email,
    extensionOfTour: yesNo(person.extensionOfTour),
    foodPreference: known("foodPreference", person.foodPreference),
    gender: person.gender,
    givenName: person.givenName,
    guardian: first?.id ?? "",
    guardian2: second?.id ?? "",
    guestCompanions: person.guestCompanions,
    guestType: known("guestType", person.guestType),
    marketingConsent: String(person.marketingConsent),
    marketingConsentNote: person.marketingConsentNote,
    paymentType: known("paymentType", person.paymentType),
    specialRequests: person.specialRequests,
    surname: person.surname,
    travelBatchId: String(person.travelBatchId),
    travelDate: person.travelDate,
    travelHub: person.travelHub,
    visaStatus: known("visaRequired", person.visaStatus),
  };
}
type Draft = ReturnType<typeof draftFrom>;

type UpdateArgs = Parameters<ReturnType<typeof useMutation<typeof api.crm.travellers.update>>>[0];

const PLAIN = [
  "biometricAppointmentDate",
  "contactNo",
  "email",
  "gender",
  "givenName",
  "guestCompanions",
  "marketingConsentNote",
  "specialRequests",
  "surname",
  "travelBatchId",
  "travelDate",
  "travelHub",
] as const satisfies readonly (keyof Draft)[];
const FLAGS = ["arrivingEarly", "domesticTravelRequired", "extensionOfTour"] as const;
const GUESSED = ["foodPreference", "guestType", "paymentType"] as const;
const GUESSED_CHOICES = {
  foodPreference: FOOD_CHOICES,
  guestType: GUEST_CHOICES,
  paymentType: PAY_CHOICES,
} satisfies Record<(typeof GUESSED)[number], readonly string[]>;
type Changes = Omit<UpdateArgs, "answersClash" | "seen" | "travellerId">;

const isMinorIn = ({ age }: Draft) => (age ? age === "child" : null);
const guardianIdsOf = ({ guardians }: Person) => guardians.map(({ id }) => String(id));

/** One of the two guardians was changed: the other one goes along as it is now, not as it was. */
function guardiansAfter(live: Person, before: Draft, now: Draft) {
  const [first = "", second = ""] = guardianIdsOf(live);
  const places = [
    { before: before.guardian, stored: first, typed: now.guardian },
    { before: before.guardian2, stored: second, typed: now.guardian2 },
  ];
  const pick = (of: "before" | "typed") =>
    places
      .map((place) => (place.before === place.typed ? place.stored : place[of]))
      .filter(Boolean);
  return { next: [...new Set(pick("typed"))], seen: pick("before") };
}

/** A change of the consent, or of its note alone, which then says nothing new about the consent. */
function consentAfter(live: Person, before: Draft, now: Draft): [Changes, SeenValues] {
  const isNoteChanged = before.consentNote !== now.consentNote;
  if (before.consent === now.consent) {
    const isReceived = before.consent === "yes" || live.parentalConsent !== null;
    return [
      { parentalConsentNote: now.consentNote, parentalConsentReceived: isReceived },
      { parentalConsentNote: before.consentNote, parentalConsentReceived: isReceived },
    ];
  }
  const isReceived = now.consent === "yes";
  return [
    {
      ...propertiesWhen(isNoteChanged, () => ({ parentalConsentNote: now.consentNote })),
      parentalConsentReceived: isReceived,
    },
    {
      // The note goes with the consent, so nobody's newer note goes unseen.
      ...propertiesWhen(isNoteChanged || !isReceived, () => ({
        parentalConsentNote: before.consentNote,
      })),
      parentalConsentReceived: before.consent === "yes",
    },
  ];
}

/**
 * Only what was changed, with what stood there when the panel opened, so nobody writes over somebody
 * else's change. What is made of two fields takes the one that was left alone from `live`.
 */
function changesOf({ before, live, now }: { before: Draft; live: Person; now: Draft }) {
  const fields: Changes = {};
  const seen: SeenValues = {};
  const isChanged = (name: keyof Draft) => before[name] !== now[name];
  const isChild = now.age === "child";
  for (const name of PLAIN.filter(isChanged)) {
    fields[name] = now[name];
    seen[name] = before[name];
  }
  for (const name of FLAGS.filter(isChanged)) {
    fields[name] = now[name] === "yes";
    seen[name] = before[name] === "yes";
  }
  if (isChanged("surname") || isChanged("givenName")) {
    const names = (["givenName", "surname"] as const).map((name) =>
      isChanged(name) ? now[name] : live[name]
    );
    fields.fullName = names.filter(Boolean).join(" ") || live.fullName;
    seen.fullName = live.fullName;
  }
  for (const name of GUESSED.filter(isChanged)) {
    Object.assign(fields, { [name]: GUESSED_CHOICES[name].find((value) => value === now[name]) });
    // Nobody had recorded it, so the form showed nothing. An older server knows only what stands in.
    seen[name] = before[name] || (live.version ? "" : live[name]);
  }
  if (isChanged("marketingConsent")) {
    fields.marketingConsent = PROMOTION.find(({ value }) => value === now.marketingConsent)?.value;
    seen.marketingConsent = before.marketingConsent;
  }
  if (isChanged("age")) {
    fields.isMinor = isMinorIn(now);
    seen.isMinor = isMinorIn(before);
  }
  if (isChild && (isChanged("guardian") || isChanged("guardian2"))) {
    const guardians = guardiansAfter(live, before, now);
    fields.guardianTravellerIds = guardians.next;
    seen.guardianTravellerIds = guardians.seen;
  }
  if (isChild && (isChanged("consent") || isChanged("consentNote"))) {
    const [consent, seenConsent] = consentAfter(live, before, now);
    Object.assign(fields, consent);
    Object.assign(seen, seenConsent);
  }
  if (isChanged("age") && before.age === "child") {
    // The guardians and the consent go with it, so nobody's newer ones go unseen.
    seen.guardianTravellerIds = [before.guardian, before.guardian2].filter(Boolean);
    seen.parentalConsentNote = before.consentNote;
    seen.parentalConsentReceived = before.consent === "yes";
  }
  return Object.keys(fields).length > 0 ? { ...fields, seen } : null;
}

interface FieldsProps {
  draft: Draft;
  person: Person;
  set: (name: keyof Draft) => (value: string) => void;
  trip: Departure;
}

function TripFields({ children, draft, person, set, trip }: FieldsProps & { children: ReactNode }) {
  const { open } = useOperations();
  const groups = useTripGroups(trip.jobCardId) ?? [];
  return (
    <div className="ops-grid">
      <Select
        fieldKey="visaStatus"
        label="Visa"
        onChange={set("visaStatus")}
        options={draft.visaStatus ? VISA_CHOICES : [NOT_RECORDED, ...VISA_CHOICES]}
        value={draft.visaStatus}
      />
      <Select
        fieldKey="callingStatus"
        label="Welcome call"
        onChange={set("callingStatus")}
        options={CALL_CHOICES}
        value={draft.callingStatus}
      />
      <Select
        fieldKey="foodPreference"
        label="Food"
        onChange={set("foodPreference")}
        options={[NOT_RECORDED, ...choices(FOOD_CHOICES)]}
        value={draft.foodPreference}
      />
      <Input
        fieldKey="travelHub"
        label="Leaves from"
        onChange={set("travelHub")}
        value={draft.travelHub}
      />
      {groups.length > 1 ? (
        <Select
          fieldKey="travelBatchId"
          label="Group"
          onChange={set("travelBatchId")}
          options={groups.map((group) => ({
            label: `${groupName(group) || "No group"}, ${dayRange(group.startDate, group.endDate)}`,
            value: group.travelBatchId ?? "",
          }))}
          value={draft.travelBatchId}
        />
      ) : null}
      <div>
        <p className="font-medium text-sm">Room</p>
        <p className="ops-read-only">
          {person.room || "No room yet"}{" "}
          <Button
            className="ops-link"
            onClick={() =>
              open(
                tripThing("rooms", {
                  jobCardId: trip.jobCardId,
                  travelBatchId:
                    groups.find((group) => isInGroup(person, group))?.travelBatchId ?? null,
                })
              )
            }
            type="button"
          >
            Change
          </Button>
        </p>
      </div>
      <Select
        fieldKey="age"
        label="Adult or child"
        onChange={set("age")}
        options={AGES}
        value={draft.age}
      />
      <div className="col-span-full">
        <Textarea
          fieldKey="specialRequests"
          label="Special requests"
          onChange={set("specialRequests")}
          value={draft.specialRequests}
        />
      </div>
      {children}
    </div>
  );
}

/** The notes on the visa, with what they were typed over, so nobody writes over somebody else's. */
function useVisaNotes(travellerId: string) {
  const record = useVisaRecord(travellerId);
  const update = useSaveAgain(
    useClashMutation(api.crm.visa.updateRecord),
    ({ visaRecordId }) => visaRecordId
  );
  const [typed, setTyped] = useState<{ notes: string; seen: string } | null>(null);
  const seen = typed?.seen ?? record?.notes ?? "";
  const notes = typed?.notes ?? seen;
  const isChanged = notes !== seen;
  return {
    field: record ? (
      <Textarea
        fieldKey="visaNotes"
        label="Visa notes"
        onChange={(next: string) => setTyped({ notes: next, seen })}
        value={notes}
      />
    ) : null,
    isChanged,
    save: async () => {
      if (record && isChanged) {
        await update({ notes, seen: { notes: seen }, visaRecordId: record.id });
        setTyped(null);
      }
    },
  };
}

function ChildFields({ draft, person, set }: FieldsProps) {
  const options = useQuery(api.crm.travellers.listGuardianOptions, { travellerId: person.id });
  if (draft.age !== "child") {
    return null;
  }
  const adults = (options ?? []).map(({ fullName, id }) => ({
    label: personName(fullName),
    value: String(id),
  }));
  return (
    <section>
      <h4 className="ops-sub">Child</h4>
      <div className="ops-grid">
        <Select
          fieldKey="guardian"
          label="Parent or guardian"
          onChange={set("guardian")}
          options={[{ label: "Nobody yet", value: "" }, ...adults]}
          value={draft.guardian}
        />
        <Select
          fieldKey="guardian2"
          label="Second parent or guardian"
          onChange={set("guardian2")}
          options={[{ label: "Nobody", value: "" }, ...adults]}
          value={draft.guardian2}
        />
        <Select
          fieldKey="consent"
          label="Parent's consent received"
          onChange={set("consent")}
          options={YES_NO}
          value={draft.consent}
        />
        <Input
          fieldKey="consentNote"
          label="Note on the consent"
          onChange={set("consentNote")}
          value={draft.consentNote}
        />
      </div>
    </section>
  );
}

function FoldedFields({ draft, set }: FieldsProps) {
  return (
    <>
      <details className="ops-fold">
        <summary>Phone, email and permission</summary>
        <div className="ops-grid">
          <Input
            fieldKey="contactNo"
            label="Phone, with country code"
            onChange={set("contactNo")}
            type="tel"
            value={draft.contactNo}
          />
          <Input
            fieldKey="email"
            label="Email"
            onChange={set("email")}
            type="email"
            value={draft.email}
          />
          <Select
            fieldKey="marketingConsent"
            label="Offers by email"
            onChange={set("marketingConsent")}
            options={PROMOTION}
            value={draft.marketingConsent}
          />
          <Input
            fieldKey="marketingConsentNote"
            label="How we know"
            onChange={set("marketingConsentNote")}
            value={draft.marketingConsentNote}
          />
        </div>
      </details>
      <details className="ops-fold">
        <summary>Visa and travel details</summary>
        <div className="ops-grid">
          <Input
            fieldKey="biometricAppointmentDate"
            label="Visa appointment"
            onChange={set("biometricAppointmentDate")}
            type="date"
            value={draft.biometricAppointmentDate}
          />
          <Input
            fieldKey="travelDate"
            label="Travels on another day"
            onChange={set("travelDate")}
            type="date"
            value={draft.travelDate}
          />
          <Select
            fieldKey="domesticTravelRequired"
            label="Needs a flight inside India"
            onChange={set("domesticTravelRequired")}
            options={YES_NO}
            value={draft.domesticTravelRequired}
          />
          <Select
            fieldKey="arrivingEarly"
            label="Arrives early"
            onChange={set("arrivingEarly")}
            options={YES_NO}
            value={draft.arrivingEarly}
          />
          <Select
            fieldKey="extensionOfTour"
            label="Stays longer"
            onChange={set("extensionOfTour")}
            options={YES_NO}
            value={draft.extensionOfTour}
          />
        </div>
      </details>
      <details className="ops-fold">
        <summary>Name and guest details</summary>
        <div className="ops-grid">
          <Input
            fieldKey="surname"
            label="Surname"
            onChange={set("surname")}
            value={draft.surname}
          />
          <Input
            fieldKey="givenName"
            label="Given names"
            onChange={set("givenName")}
            value={draft.givenName}
          />
          <Input
            fieldKey="gender"
            label="Man or woman"
            onChange={set("gender")}
            value={draft.gender}
          />
          <Select
            fieldKey="guestType"
            label="Guest type"
            onChange={set("guestType")}
            options={[NOT_RECORDED, ...choices(GUEST_CHOICES)]}
            value={draft.guestType}
          />
          <Select
            fieldKey="paymentType"
            label="Who pays"
            onChange={set("paymentType")}
            options={[NOT_RECORDED, ...choices(PAY_CHOICES)]}
            value={draft.paymentType}
          />
          <Input
            fieldKey="guestCompanions"
            label="Travelling with"
            onChange={set("guestCompanions")}
            value={draft.guestCompanions}
          />
        </div>
      </details>
    </>
  );
}

const hasPassportOf = ({ passportCheckStatus }: Person) => passportCheckStatus !== "none";

/** What is done with the person as a whole: each of these saves at once, apart from the form. */
function PersonPresses({
  onNewPicture,
  person,
  save,
  seen,
  trip,
}: {
  onNewPicture: () => void;
  person: Person;
  save: Save;
  seen: SeenOfPerson;
  trip: Departure;
}) {
  const { finish, reader, thing } = useOperations();
  const toast = usePortalToast();
  const access = usePortalServerAccess();
  const { confirm } = usePortalConfirm();
  const setTravelling = useMutation(api.crm.rooms.setTravelling);
  const remove = useMutation(api.crm.travellers.remove);
  const removePassport = useAction(api.crm.passportActions.removePassport);
  const isOff = !isGoing(person);
  const changeTravelling = async () => {
    const travelling = isOff;
    const press = crypto.randomUUID();
    let isTheirs = false;
    const takeBack = async () => {
      const answer = await setTravelling({
        travellerId: person.id,
        travelling: !travelling,
        undoes: press,
      });
      seen.person.lookAgain();
      if (!answer.changed) {
        toast.error(`${personName(person.fullName)} was changed again since, so that stays.`);
      }
      return answer;
    };
    const isSaved = await save.run(async () => {
      const { changed } = await setTravelling({ press, travellerId: person.id, travelling });
      isTheirs = changed;
    });
    if (isSaved) {
      seen.person.lookAgain();
      finish({
        message: travelling
          ? `${personName(person.fullName)} is travelling after all.`
          : `${personName(person.fullName)} is not travelling.`,
        next: thing?.key,
        // Somebody else had said so already: that is theirs to take back.
        undo: isTheirs ? takeBack : undefined,
      });
    }
  };
  const askDelete = async () => {
    const agreed = await confirm({
      confirmLabel: "Delete",
      danger: true,
      message: `${personName(person.fullName)} and their passport leave this trip for good.${waitingPassportsStay([trip])}`,
      title: "Delete from the trip?",
    });
    if (!agreed) {
      return;
    }
    if (await save.run(() => remove({ ...versionSent(seen.person), travellerId: person.id }))) {
      finish({ message: `${personName(person.fullName)} is deleted.` });
    } else {
      seen.person.lookAgain();
    }
  };
  // A picture put on the wrong person. The same people may take it off as in the passport list before.
  const mayDeletePassport =
    person.hasPassportScan &&
    reader.readsPassports &&
    hasPermission(access, PORTAL_PERMISSIONS.MANAGE_VISA);
  const askDeletePassport = async () => {
    const name = personName(person.fullName);
    const agreed = await confirm({
      confirmLabel: "Delete the passport",
      danger: true,
      message: `The picture, the details read from it and the copy in Google Drive are deleted. ${name} stays on the trip, without a passport. It cannot be brought back.${waitingPassportsStay([trip])}`,
      title: `Delete the passport of ${name}?`,
    });
    if (!agreed) {
      return;
    }
    const isGone = await save.run(() =>
      removePassport({ ...versionSent(seen.passport), travellerId: person.id })
    );
    seen.passport.lookAgain();
    if (isGone) {
      seen.person.lookAgain();
      onNewPicture();
      finish({ message: `The passport of ${name} is deleted.`, next: thing?.key });
    }
  };
  const hasPassport = hasPassportOf(person);
  const thankYou = buildThankYouDraft(person);
  return (
    <div className="ops-quiet">
      {hasPassport ? (
        <Button className="ops-link" onClick={onNewPicture} type="button">
          New picture
        </Button>
      ) : null}
      {mayDeletePassport ? (
        <Button
          className="ops-link ops-link-bad"
          disabled={save.busy}
          onClick={askDeletePassport}
          type="button"
        >
          Delete the passport
        </Button>
      ) : null}
      <Button className="ops-link" disabled={save.busy} onClick={changeTravelling} type="button">
        {isOff ? "Travelling after all" : "Not travelling"}
      </Button>
      <Button
        className="ops-link ops-link-bad"
        disabled={save.busy}
        onClick={askDelete}
        type="button"
      >
        Delete from the trip
      </Button>
      {thankYou ? (
        <a className="ops-link" href={thankYou}>
          Write a thank-you email
        </a>
      ) : null}
    </div>
  );
}

type PassportWork = ReturnType<typeof usePassportWork>;
/** What the server says can be done about the end of this passport, live, and the presses that do it. */
function usePassportWork(person: Person, trip: Departure, save: Save) {
  const { finish, thing } = useOperations();
  const toast = usePortalToast();
  const offer = usePassportOffer(person.id, trip);
  const note = useMutation(api.crm.passportCheck.noteVisaDeskCheck);
  const remove = useMutation(api.crm.passportCheck.removeVisaDeskCheck);
  const name = personName(person.fullName);
  const takeOff = async (at: number) => {
    const answer = await remove({ at, travellerId: person.id });
    if (!answer.changed) {
      toast.error(`The visa desk check of ${name} was changed again since, so that stays.`);
    }
    return answer;
  };
  return {
    isBusy: save.busy,
    noteVisaDesk: async (revision: number) => {
      let undo: (() => Promise<object>) | undefined;
      const isSaved = await save.run(async () => {
        const { at, changed } = await note({ revision, travellerId: person.id });
        // A colleague had noted it already: that is theirs to take off.
        undo = changed ? () => takeOff(at) : undefined;
      });
      if (isSaved) {
        finish({ message: `The visa desk checked ${name}'s passport.`, next: thing?.key, undo });
      }
    },
    offer,
    takeOff: (at: number) => save.run(() => takeOff(at)),
  };
}

function NewPassportLink({ person, trip }: { person: Person; trip: Departure }) {
  const { open } = useOperations();
  return (
    <Button
      className="ops-link"
      onClick={() => open(newPassportThing(trip, person.id))}
      type="button"
    >
      Type the new passport
    </Button>
  );
}

/** Why To do asks somebody to look at the day this passport ends, and what they can do about it. */
function PassportEnds({
  person,
  trip,
  work: { offer, isBusy, noteVisaDesk },
}: {
  person: Person;
  trip: Departure;
  work: PassportWork;
}) {
  const { open } = useOperations();
  // The list names fifty people at most, and the server answers for this one.
  const state = offer
    ? offer.state
    : trip.passportsRunningOut.find(({ id }) => id === person.id)?.state;
  if (!(state && person.passportExpiryDate)) {
    return null;
  }
  const day = fullDay(person.passportExpiryDate);
  const [fact, todo] = {
    ended: [`This passport has ended, on ${day}.`, "Ask for the new one."],
    endingSoon: [
      `This passport is ending soon, on ${day}. That is less than six months after the trip.`,
      "Ask the visa desk if they can travel.",
    ],
    endsBeforeTripOver: [
      `This passport is ending soon, on ${day}. That is before the trip is over.`,
      "Ask for the new one.",
    ],
    looksWrong: [
      `The passport dates look wrong: it is saved as ending on ${day}.`,
      "Look at the passport.",
    ],
  }[state];
  if (offer && !offer.isReadable) {
    return (
      <p className="ops-doubt">
        {fact} Its saved details cannot be read, so type them in the passport check.
        <span className="flex flex-wrap gap-x-4">
          <Button
            className="ops-link"
            onClick={() => open(tripThing("compare", trip, person.id))}
            type="button"
          >
            Open the passport check
          </Button>
        </span>
      </p>
    );
  }
  return (
    <p className="ops-doubt">
      {fact} {todo}
      <span className="flex flex-wrap gap-x-4">
        {state === "looksWrong" ? (
          <Button
            className="ops-link"
            onClick={() => open(datesThing(trip, person.id))}
            type="button"
          >
            Correct the dates
          </Button>
        ) : null}
        {offer?.canNote ? (
          <Button
            className="ops-link"
            disabled={isBusy}
            onClick={() => noteVisaDesk(offer.revision)}
            type="button"
          >
            Visa desk checked
          </Button>
        ) : null}
        {offer?.canReplace ? <NewPassportLink person={person} trip={trip} /> : null}
      </span>
    </p>
  );
}

/** Who noted that the visa desk checked this passport, and on which day. */
function VisaDeskNote({
  person,
  trip,
  work: { offer, isBusy, takeOff },
}: {
  person: Person;
  trip: Departure;
  work: PassportWork;
}) {
  if (!offer?.noted) {
    return null;
  }
  const { at, byName, day } = offer.noted;
  return (
    <p className="ops-why">
      Visa desk checked, noted by {byName} on {fullDay(day)}.
      <span className="flex flex-wrap gap-x-4">
        {offer.canTakeOff ? (
          <Button className="ops-link" disabled={isBusy} onClick={() => takeOff(at)} type="button">
            Take it off
          </Button>
        ) : null}
        {offer.canReplace && !offer.state ? <NewPassportLink person={person} trip={trip} /> : null}
      </span>
    </p>
  );
}

interface OneVisa {
  seen?: SeenValues;
  travellerId: string;
  visaStatus: NonNullable<ReturnType<typeof asVisaStatus>>;
}

/** The visa of one person: somebody else's newer status is told, as for every other field. */
function useSetOneVisa({ version }: Person) {
  const setVisas = useSetVisas();
  return async ({ seen, travellerId, visaStatus }: OneVisa) => {
    const [left] = await setVisas([travellerId], visaStatus, {
      seen: version ? new Map([[travellerId, String(seen?.visaStatus ?? "")]]) : undefined,
    });
    if (left) {
      throw new ChangedMeanwhileError(
        `“Visa” is now ${visaFullWord(left.status)}. Someone else saved that while this form was open, so your change is not saved yet. What you typed is still here. Check it, then save again to keep it.`,
        { visaStatus: left.status }
      );
    }
  };
}

/** The person and their passport as they were when the panel opened, for the presses that delete. */
interface SeenOfPerson {
  passport: SeenVersion;
  person: SeenVersion;
}

function PersonForm({
  onNewPicture,
  person,
  seen: versions,
  trip,
}: {
  onNewPicture: () => void;
  person: Person;
  seen: SeenOfPerson;
  trip: Departure;
}) {
  const version = versions.person;
  const { finish, open } = useOperations();
  const update = useSaveAgain(
    useClashMutation(api.crm.travellers.update),
    ({ travellerId }) => travellerId
  );
  const updateCall = useSaveAgain(
    useClashMutation(api.crm.travellers.updateCallingStatus),
    ({ travellerId }) => travellerId
  );
  const setVisa = useSaveAgain(useSetOneVisa(person), ({ travellerId }) => travellerId);
  const save = useSave(personName(person.fullName));
  const work = usePassportWork(person, trip, save);
  const [before, setBefore] = useState(() => draftFrom(person));
  const [draft, setDraft] = useState(before);
  const [shownVersion, setShownVersion] = useState(version.seen);
  if (version.seen !== shownVersion) {
    const shown = showSaved(draft, before, draftFrom(person));
    setShownVersion(version.seen);
    setBefore(shown.before);
    setDraft(shown.draft);
  }
  const visaNotes = useVisaNotes(person.id);
  useReportUnsavedChanges(visaNotes.isChanged || JSON.stringify(draft) !== JSON.stringify(before));
  const set = (name: keyof Draft) => (value: string) =>
    setDraft((now) => ({ ...now, [name]: value }));
  const send = async () => {
    const changes = changesOf({ before, live: person, now: draft });
    const call = CALL_CHOICES.find(({ value }) => value === draft.callingStatus)?.value;
    const visa = asVisaStatus(draft.visaStatus);
    const isSaved = await save.run(async () => {
      // What is saved is no change any more, when a later part is refused and Save is pressed again.
      if (changes) {
        await update({ ...changes, travellerId: person.id });
        version.lookAgain();
        setBefore(({ callingStatus, visaStatus }) => ({ ...draft, callingStatus, visaStatus }));
      }
      if (call && call !== before.callingStatus) {
        await updateCall({
          callingStatus: call,
          ...propertiesWhen(person.version, () => ({
            seen: { callingStatus: before.callingStatus },
          })),
          travellerId: person.id,
        });
        version.lookAgain();
        setBefore((now) => ({ ...now, callingStatus: draft.callingStatus }));
      }
      if (visa && visa !== before.visaStatus) {
        await setVisa({
          seen: { visaStatus: before.visaStatus },
          travellerId: person.id,
          visaStatus: visa,
        });
        version.lookAgain();
        setBefore((now) => ({ ...now, visaStatus: draft.visaStatus }));
      }
      await visaNotes.save();
    });
    if (isSaved) {
      finish({ message: `${personName(person.fullName)} is saved.` });
    }
  };
  const isOff = !isGoing(person);
  const hasPassport = hasPassportOf(person);
  const fields = { draft, person, set, trip };
  return (
    <PanelForm
      extra={
        hasPassport && !isOff ? (
          <Button
            onClick={() => open(tripThing("compare", trip, person.id))}
            type="button"
            variant="outline"
          >
            {person.passportCheckStatus === "verified" ? "Check again" : "Compare"}
          </Button>
        ) : null
      }
      label="Save"
      onSave={send}
      save={save}
    >
      <h3 className="ops-panel-say">{personName(person.fullName)}</h3>
      <p className="ops-why">
        {hasPassport
          ? `${person.isMinor ? "Child. " : ""}Passport ${passportWord(person).toLowerCase()}.`
          : "The passport details fill in when the picture is read."}
      </p>
      {isOff ? (
        <p className="ops-doubt">Not travelling. Not counted for passports, visas or rooms.</p>
      ) : null}
      <PassportEnds person={person} trip={trip} work={work} />
      <VisaDeskNote person={person} trip={trip} work={work} />
      <h4 className="ops-sub">On this trip</h4>
      <TripFields {...fields}>{visaNotes.field}</TripFields>
      <ChildFields {...fields} />
      <FoldedFields {...fields} />
      <PersonPresses
        onNewPicture={onNewPicture}
        person={person}
        save={save}
        seen={versions}
        trip={trip}
      />
    </PanelForm>
  );
}

function OpenPerson({
  person,
  trip,
}: {
  person: NonNullable<ReturnType<typeof usePerson>>;
  trip: Departure;
}) {
  const { reader } = useOperations();
  const getPicture = useAction(api.crm.tripPassportActions.getPicture);
  const [hadPassport] = useState(!["", "none"].includes(person.passportCheckStatus));
  const toast = usePortalToast();
  const picture = usePicture(
    () => getPicture({ of: { kind: "traveller", travellerId: person.id } }),
    hadPassport
  );
  const seen = {
    passport: useSeenVersion(person.passportVersion),
    person: useSeenVersion(person.version),
  };
  const pressed = useSayIfGone(`The passport of ${personName(person.fullName)}`);
  const add = async (file: File) => {
    const sayIfGone = pressed();
    const problem = await sendPassportPicture(file, person.id);
    if (!problem) {
      seen.passport.lookAgain();
      seen.person.lookAgain();
      picture.load();
    }
    sayIfGone(problem);
    return problem;
  };
  return (
    <div className="ops-split">
      <PassportCheckScanPane
        downloadOf={person.hasPassportScan && reader.readsPassports ? person.id : undefined}
        onFail={picture.fail}
        onRetry={picture.load}
        onUpload={add}
        scan={picture.scan}
      />
      <div className="ops-side">
        <PersonForm onNewPicture={picture.askNew} person={person} seen={seen} trip={trip} />
        <div className="ops-side-more">
          <PhoneMessagesSection fullName={person.fullName} id={person.id} toast={toast} />
        </div>
      </div>
    </div>
  );
}

export function PersonPanel({ id, trip }: TripPanelProps) {
  const person = usePerson(id);
  if (!person) {
    return (
      <PanelMessage busy={person === undefined}>
        {person === undefined ? "Opening…" : "This person is not on the trip any more."}
      </PanelMessage>
    );
  }
  return <OpenPerson key={person.id} person={person} trip={trip} />;
}
