import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { RELEASE } from "@convex/everyFunction/calls.fixture";
import { commandId, onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { fromAny } from "@total-typescript/shoehorn";
import { MotionGlobalConfig } from "motion/react";
import { expect } from "vitest";
import { CALL_CHOICES, VISA_CHOICES } from "@/components/portal/operations/people/peopleWords";
import {
  type AppPage,
  appears,
  chooseFrom,
  front,
  nameOf,
  openAppPage,
  says,
  tickBox,
} from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { type OperationsCompany, openOperationsCompany } from "./operationsCompany";
import { operationsPage, tripKeyOf, tripPage } from "./operationsPage";
import { everythingIn } from "./shownFacts";
import { onceStill } from "./stillness";

/**
 * What staff press in the panels of Operations outside a form with words to type: each press is made on
 * the real backend functions, and what is stored, or what opens, is read back. Each test has a company
 * of its own, so one that deletes somebody leaves nobody missing for the next.
 */
type Opened = Awaited<ReturnType<typeof openAppPage>>;
type Tables = "hotels" | "tourManagerAssignments" | "travellers" | "tripPassportFiles";

const SAVED_WITHIN_MS = 4000;

interface Work extends Opened {
  again: (page: AppPage) => Promise<Work>;
  company: OperationsCompany;
  /** What the panel in front, or the page, says once it is still. */
  reads: () => Promise<string>;
  row: <Table extends Tables>(table: Table, id: string | undefined) => Promise<Doc<Table> | null>;
  /** Waits until the backend has it, and fails with what it has instead. */
  stored: <Found>(read: () => Promise<Found>, wanted: Found) => Promise<void>;
  /** What the address says is open. */
  thing: () => string;
}

/** Closes the page that was opened last, also when the test stopped on the way from one to the next. */
let closeLast: Opened["close"] | undefined;

async function workOn(company: OperationsCompany, page: AppPage): Promise<Work> {
  const opened = await openAppPage(company, page);
  closeLast = opened.close;
  const row: Work["row"] = <Table extends Tables>(table: Table, id: string | undefined) =>
    company.t.run(({ db }) => db.get(table, fromAny(id)));
  return {
    ...opened,
    again: async (next) => {
      opened.close();
      return await workOn(company, next);
    },
    company,
    reads: () => onceStill(opened.backend.idle, () => everythingIn(front())),
    row,
    stored: async (read, wanted) => {
      const deadline = performance.now() + SAVED_WITHIN_MS;
      let now = await read();
      while (JSON.stringify(now) !== JSON.stringify(wanted) && performance.now() < deadline) {
        // biome-ignore lint/performance/noAwaitInLoops: it is saved a moment after the press
        await new Promise((resolve) => setTimeout(resolve, 20));
        now = await read();
      }
      expect(
        JSON.stringify(now),
        `On screen: ${nameOf(front()).slice(-500)}\nIt has ${JSON.stringify(now)}, not ${JSON.stringify(wanted)}`
      ).toBe(JSON.stringify(wanted));
    },
    thing: () => new URL(window.location.href).searchParams.get("thing") ?? "",
  };
}

function press(
  name: string,
  page: (company: OperationsCompany) => AppPage,
  work: (opened: Work) => Promise<Work | undefined>
) {
  defineFlow(`Operations press: ${name}`, () =>
    onTheMadeUpDate(async () => {
      const company = await openOperationsCompany();
      let opened = await workOn(company, page(company));
      try {
        opened = (await work(opened)) ?? opened;
        expect(opened.backend.failures, "the backend refused something").toEqual([]);
      } catch (caught) {
        throw new Error(`${caught}\nBehind it: ${JSON.stringify(opened.backend.failures)}`, {
          cause: caught,
        });
      } finally {
        closeLast?.();
      }
    })
  );
}

const beside =
  (
    kind: string,
    id: (company: OperationsCompany) => string | undefined = () => "",
    who = "Operations"
  ) =>
  (company: OperationsCompany) =>
    tripPage(company, who, kind, id(company));
/** A short message stands outside the panel in front, beside those of a moment ago. */
async function pressInNotice(name: string, words: string) {
  const found = await appears(`${name} beside "${words}"`, () =>
    [...document.querySelectorAll("button")].find(
      (each) => nameOf(each) === name && says(each.closest("li, [role=status]") ?? each, words)
    )
  );
  found.click();
}
const canPress = (name: string) =>
  [...front().querySelectorAll("button")].some((each) => nameOf(each) === name && !each.disabled);
const question = () =>
  appears("The question", () => document.querySelector('[role="alertdialog"]') ?? undefined);
/** What deletes something has to be held. The clock of an animation stands still here, so it is skipped. */
async function agree(name: string, words: string) {
  const asked = await question();
  expect(nameOf(asked)).toContain(words);
  const find = (wanted: string) =>
    [...asked.querySelectorAll("button")].find((each) => nameOf(each).startsWith(wanted));
  const held = find(`Hold to ${name.toLowerCase()}`);
  if (!held) {
    const yes = find(name);
    expect(yes, `the button ${name}`).toBeDefined();
    yes?.click();
    return;
  }
  MotionGlobalConfig.skipAnimations = true;
  held.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: " " }));
  await appears("The question closing", () => !asked.isConnected || undefined);
  MotionGlobalConfig.skipAnimations = false;
}
const opens = ({ thing }: Work, kind: string) =>
  appears(`The panel ${kind}`, () => thing().startsWith(kind) || undefined);

press(
  "every visa status and every answer to the welcome call is saved for that person alone",
  beside("person", ({ ids }) => ids.travellerId),
  async (first) => {
    const { company } = first;
    const { ids } = company;
    const page = tripPage(company, "Operations", "person", ids.travellerId);
    const others = async () =>
      [
        await first.row("travellers", ids.companionId),
        await first.row("travellers", ids.childId),
      ].map((each) => [each?.visaStatus, each?.callingStatus]);
    const before = await others();
    let opened = first;
    const choose = async (list: string, label: string) => {
      await chooseFrom(list, label);
      await opened.click("Save");
    };
    // The one that is there already comes last, so that each is a change.
    const visas = [...VISA_CHOICES].sort(
      (left, right) => Number(left.value === "Not Started") - Number(right.value === "Not Started")
    );
    for (const { label, value } of visas) {
      // biome-ignore lint/performance/noAwaitInLoops: one choice after another
      await opened.button("Save");
      await exactly("Visa", label);
      await opened.click("Save");
      await opened.stored(
        async () => (await opened.row("travellers", ids.travellerId))?.visaStatus,
        value
      );
      opened = await opened.again(page);
    }
    for (const { label, value } of [...CALL_CHOICES].reverse()) {
      // biome-ignore lint/performance/noAwaitInLoops: one choice after another
      await opened.button("Save");
      await choose("Welcome call", label);
      await opened.stored(
        async () => (await opened.row("travellers", ids.travellerId))?.callingStatus,
        value
      );
      opened = await opened.again(page);
    }
    expect(await others()).toEqual(before);
    return opened;
  }
);

/** Some choices begin with the words of another: "Applied" and "Applied again". */
async function exactly(list: string, label: string) {
  const own = await appears(`The list ${list}`, () =>
    [...front().querySelectorAll<HTMLElement>("button[data-field-label]")].find(
      (each) => each.getAttribute("data-field-label") === list
    )
  );
  pressAsMouse(own);
  pressAsMouse(
    await appears(`The option ${label}`, () =>
      [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (each) => nameOf(each) === label
      )
    )
  );
}
function pressAsMouse(target: HTMLElement) {
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  }
  target.click();
}

press(
  "somebody is not travelling, and travels after all",
  beside("person", ({ ids }) => ids.travellerId),
  async (opened) => {
    const { ids } = opened.company;
    const isOff = async () =>
      Boolean((await opened.row("travellers", ids.travellerId))?.cancellation);
    await opened.click("Not travelling");
    await opened.stored(isOff, true);
    await opened.click("Travelling after all");
    await opened.stored(isOff, false);
    expect((await opened.row("travellers", ids.companionId))?.cancellation ?? false).toBe(false);
  }
);

press(
  "a person is deleted after a question, and nobody else",
  beside("person", ({ ids }) => ids.plainTravellerId),
  async (opened) => {
    const { ids, t } = opened.company;
    await opened.click("Delete from the trip");
    await agree("Delete", "Nila Rao and their passport leave this trip for good.");
    await opened.stored(async () => await opened.row("travellers", ids.plainTravellerId), null);
    const left = await t.run(({ db }) => db.query("travellers").collect());
    expect(left.map(({ fullName }) => fullName)).toEqual(["Asha Rao", "Ravi Rao", "Tara Rao"]);
  }
);

press(
  "a passport is deleted after a question and the person stays",
  beside("person", ({ ids }) => ids.companionId),
  async (opened) => {
    const { ids } = opened.company;
    await opened.click("Delete the passport");
    await agree("Delete the passport", "Delete the passport of Ravi Rao?");
    await opened.stored(async () => {
      const person = await opened.row("travellers", ids.companionId);
      return [
        person?.fullName,
        person?.hasPassportScan ?? false,
        person?.passportCheckStatus ?? "none",
      ];
    }, ["Ravi Rao", false, "none"]);
  }
);

press(
  "from a person to the rooms and to comparing that person's passport",
  beside("person", ({ ids }) => ids.companionId),
  async (opened) => {
    const { company } = opened;
    await opened.click("Change");
    await opens(opened, `rooms.${tripKeyOf(company)}`);
    const next = await opened.again(
      tripPage(company, "Operations", "person", company.ids.companionId)
    );
    await next.click("Compare");
    await opens(next, `compare.${tripKeyOf(company)}.${company.ids.companionId}`);
    expect(await next.reads()).toContain('Passport number holds "Z0000000"');
    return next;
  }
);

press("the guardian and the consent of a child are saved", beside("children"), async (opened) => {
  const { ids } = opened.company;
  await opened.button("Save");
  await chooseFrom("Parent or guardian of Tara Rao", "Nila Rao");
  const [box] = front().querySelectorAll<HTMLElement>('[role="checkbox"]');
  tickBox(box);
  await opened.click("Save");
  await opened.stored(async () => {
    const child = await opened.row("travellers", ids.childId);
    return [
      child?.firstGuardianTravellerId,
      child?.secondGuardianTravellerId,
      Boolean(child?.parentalConsent),
    ];
  }, [fromAny(ids.plainTravellerId), undefined, true]);
});

press(
  "a hotel is deleted after a question",
  beside("hotel", ({ ids }) => ids.hotelId),
  async (opened) => {
    await opened.click("Delete");
    await agree("Delete", "Journey Hotel leaves this trip.");
    await opened.stored(async () => await opened.row("hotels", opened.company.ids.hotelId), null);
    await opens(opened, "rooms");
  }
);

press(
  "the list of hotels leads to the trip of each",
  () => operationsPage("hotels", "Admin"),
  async (opened) => {
    const { company } = opened;
    await opened.click("Add a hotel for Spare Spices");
    await appears(
      "The new hotel",
      () => opened.thing() === `hotel.${company.ids.spareJobCardId}.new` || undefined
    );
    const next = await opened.again(operationsPage("hotels", "Admin"));
    await next.click("Open Journey Textiles, Group 1");
    await appears(
      "The hotel",
      () =>
        `${window.location.pathname}${window.location.search}`.includes(
          String(company.ids.jobCardId)
        ) || undefined
    );
    return next;
  }
);

const leadersOf = async ({ company }: Work) =>
  (await company.t.run(({ db }) => db.query("tourManagerAssignments").collect())).map(
    ({ jobCardId, name, travelBatchId }) => [name, String(jobCardId), String(travelBatchId ?? "")]
  );

press(
  "a tour manager is chosen, gets the note typed for them and is taken off",
  beside("tourManager", undefined, "Admin"),
  async (opened) => {
    const { ids } = opened.company;
    const [before, note] = await Promise.all([
      leadersOf(opened),
      appears("The note", () =>
        [...front().querySelectorAll("textarea")].find(({ labels }) =>
          [...(labels ?? [])].some((label) => nameOf(label).startsWith("Note for Tour Manager"))
        )
      ),
    ]);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(note), "value")?.set?.call(
      note,
      "Gate 4"
    );
    note.dispatchEvent(new Event("input", { bubbles: true }));
    await opened.click("Save the note for Tour Manager");
    await opened.stored(async () => {
      const rows = await opened.company.t.run(({ db }) =>
        db.query("tourManagerAssignments").collect()
      );
      return rows
        .filter((each) => each.reportingInstructions === "Gate 4")
        .map(({ _id }) => String(_id));
    }, [String(ids.tourManagerId)]);
    await opened.click("Choose Second Group Guide");
    const chosen = ["Second Group Guide", String(ids.jobCardId), String(ids.travelBatchId)];
    await opened.stored(() => leadersOf(opened), [...before, chosen]);
    const next = await opened.again(tripPage(opened.company, "Admin", "tourManager"));
    await next.click("Take Tour Manager off");
    await agree("Take Tour Manager off", "Tour Manager no longer leads this group");
    await next.stored(
      () => leadersOf(next),
      [...before.filter(([name]) => name !== "Tour Manager"), chosen]
    );
    return next;
  }
);

const visasOf = async ({ company }: Work) =>
  (await company.t.run(({ db }) => db.query("travellers").collect())).map(
    ({ fullName, visaStatus }) => `${fullName}: ${visaStatus}`
  );

press("one visa is granted, and the others are applied for", beside("visas"), async (opened) => {
  await opened.click("Granted, Ravi Rao");
  await opened.stored(
    () => visasOf(opened),
    ["Asha Rao: Not Started", "Ravi Rao: Approved", "Nila Rao: Not Started", "Tara Rao: Approved"]
  );
  await opened.click("All applied for");
  const applied = [
    "Asha Rao: Submitted",
    "Ravi Rao: Approved",
    "Nila Rao: Submitted",
    "Tara Rao: Approved",
  ];
  await opened.stored(() => visasOf(opened), applied);
  const next = await opened.again(tripPage(opened.company, "Operations", "visas"));
  await next.click("All granted");
  await next.stored(
    () => visasOf(next),
    applied.map((each) => each.replace("Submitted", "Approved"))
  );
  return next;
});

press("the visas lead to the sheets and to each person", beside("visas"), async (opened) => {
  const { company } = opened;
  await opened.click("Get the visa sheet");
  await opens(opened, `sheets.${tripKeyOf(company)}`);
  const next = await opened.again(tripPage(company, "Operations", "visas"));
  await next.click("Tara Rao");
  await opens(next, `person.${tripKeyOf(company)}.${company.ids.childId}`);
  return next;
});

press("a name without a ticket opens that person", beside("tickets"), async (opened) => {
  await opened.click("Ravi Rao");
  await opens(opened, `person.${tripKeyOf(opened.company)}.${opened.company.ids.companionId}`);
  expect(await opened.reads()).toContain('Email holds "ravi@guests.test"');
});

const roomsOf = async ({ company }: Work) =>
  Object.fromEntries(
    (await company.t.run(({ db }) => db.query("travellers").collect())).map(
      ({ fullName, hotelAllocation }) => [fullName.split(" ")[0], hotelAllocation ?? ""]
    )
  );

press(
  "somebody moves to another room, back, to none and to one of their own",
  beside("rooms"),
  async (opened) => {
    const start = await roomsOf(opened);
    await opened.click("Ravi Rao");
    await appears(
      "The question where",
      () => nameOf(front()).includes("Where does Ravi Rao sleep?") || undefined
    );
    const room = await appears("The room of Asha", () =>
      [...front().querySelectorAll<HTMLElement>("button")].find(
        (each) => nameOf(each).includes("Asha Rao") && nameOf(each).includes("Put Ravi Rao here")
      )
    );
    room.click();
    await opened.stored(() => roomsOf(opened), { ...start, Ravi: start.Asha });
    await pressInNotice("Undo", "Ravi Rao is in Asha's hotel allocation.");
    await opened.stored(() => roomsOf(opened), start);
    await opened.click("Ravi Rao");
    await opened.click("No room");
    await opened.stored(() => roomsOf(opened), { ...start, Ravi: "" });
    await opened.click("Ravi Rao");
    await opened.click("A room of their own");
    await appears("The new room", () =>
      nameOf(front()).includes("Where does") ? undefined : true
    );
    await opened.stored(async () => (await roomsOf(opened)).Ravi !== "", true);
    const { Ravi, ...others } = await roomsOf(opened);
    expect(Ravi).not.toBe("");
    expect(Object.values(others)).not.toContain(Ravi);
  }
);

press("the kind of a room is changed for who is in it", beside("rooms"), async (opened) => {
  const { ids } = opened.company;
  const kinds = async () => [
    (await opened.row("travellers", ids.travellerId))?.roomType,
    (await opened.row("travellers", ids.companionId))?.roomType,
  ];
  const list = await opened.button("Kind of room for Asha Rao");
  pressAsMouse(list);
  pressAsMouse(
    await appears("Single", () =>
      [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (each) => nameOf(each) === "Single"
      )
    )
  );
  await opened.stored(kinds, ["Single", "Double"]);
});

press(
  "everybody without a room gets one, and it is taken back",
  beside("rooms"),
  async (opened) => {
    const start = await roomsOf(opened);
    await opened.click("Give 1 person a room");
    await agree("Give the room", "Give 1 person a room each?");
    await appears(
      "The room",
      () => nameOf(document.body).includes("has a room of their own") || undefined
    );
    const given = await roomsOf(opened);
    expect(given.Nila).not.toBe("");
    expect({ ...given, Nila: "" }).toEqual(start);
    await opened.click("Take 1 room back");
    await agree("Take the rooms back", "1 person will be without a room again.");
    await opened.stored(() => roomsOf(opened), start);
  }
);

press("the CRM fills the rooms, and all of them are taken back", beside("rooms"), async (first) => {
  const { company } = first;
  await company.as("Admin").mutation(api.crm.settings.applyOperationalChangeSet, {
    ...RELEASE,
    changes: [{ expectedRevision: 1, key: "operations.automatic_rooms", state: "enabled" }],
    commandId: commandId(71),
    reason: "Made-up company",
    restorationAfterMs: null,
  });
  // Nobody has a room, as on a trip that had its people before the rooms filled themselves.
  await company.t.run(async ({ db }) => {
    for (const { _id } of await db.query("travellers").collect()) {
      // biome-ignore lint/performance/noAwaitInLoops: one person after another
      await db.patch("travellers", _id, { hotelAllocation: undefined });
    }
  });
  const opened = await first.again(tripPage(company, "Operations", "rooms"));
  await opened.click("Fill the rooms of the whole trip");
  await opened.stored(async () => Object.values(await roomsOf(opened)).some(Boolean), true);
  await appears("The way back", () => canPress("Take all rooms back") || undefined);
  await opened.click("Take all rooms back");
  await agree("Take the rooms back", "without a room again");
  await opened.stored(async () => Object.values(await roomsOf(opened)), ["", "", "", ""]);
});

press("the kind of room that was a guess is confirmed", beside("rooms"), async (first) => {
  const { company } = first;
  const nila = fromAny<Id<"travellers">, unknown>(company.ids.plainTravellerId);
  await company.t.run(({ db }) =>
    db.patch("travellers", nila, { notRecordedFields: ["foodPreference", "roomType"] })
  );
  const opened = await first.again(tripPage(company, "Operations", "rooms"));
  await appears(
    "The guess",
    () => nameOf(front()).includes("The kind of room is not confirmed for 1 person.") || undefined
  );
  await opened.click("Confirm for everybody");
  await opened.stored(async () => {
    const person = await opened.row("travellers", nila);
    return [person?.roomType, person?.notRecordedFields];
  }, ["Double", ["foodPreference"]]);
  return opened;
});

press("the hotels of the rooms are opened and added", beside("rooms"), async (opened) => {
  const { company } = opened;
  await opened.click("Change Journey Hotel");
  await opens(opened, `hotel.${tripKeyOf(company)}.${company.ids.hotelId}`);
  const next = await opened.again(tripPage(company, "Operations", "rooms"));
  await next.click("Add a hotel");
  await opens(next, `hotel.${tripKeyOf(company)}.new`);
  return next;
});

const filesOf = async ({ company, row }: Work) =>
  Object.fromEntries(
    await Promise.all(
      Object.entries(company.files).map(
        async ([name, id]) =>
          [name, (await row("tripPassportFiles", id))?.status ?? "gone"] as const
      )
    )
  );
const FILES = {
  failed: "failed",
  namesake: "waiting",
  stranger: "waiting",
  takenOff: "dismissed",
} as const;

press(
  "a file taken off is taken back, and one that was not read is removed",
  beside("passports"),
  async (opened) => {
    const { company } = opened;
    await opened.click("Remove file 1");
    await opened.stored(() => filesOf(opened), { ...FILES, failed: "dismissed" });
    const next = await opened.again(tripPage(company, "Operations", "passports"));
    await next.click("Undo, file 1");
    await appears("The file that came back", () => next.thing().startsWith("doubt.") || undefined);
    const back = next.thing().split(".").at(-1) ?? "";
    expect([String(company.files.failed), String(company.files.takenOff)]).toContain(back);
    expect((await next.row("tripPassportFiles", back))?.status).toBe("waiting");
    return next;
  }
);

press("a file that was not read is tried again", beside("passports"), async (opened) => {
  await opened.click("Try again, file 1");
  await appears(
    "The file on its way",
    () => !nameOf(front()).includes("could not be read") || undefined
  );
  expect(["reading", "saving", "fetching"]).toContain((await filesOf(opened)).failed);
});

press(
  "the passports lead to the first in doubt, a file and a person",
  beside("passports"),
  async (opened) => {
    const { company } = opened;
    const page = tripPage(company, "Operations", "passports");
    await opened.click("Look at the 2");
    await opens(opened, `doubt.${tripKeyOf(company)}.${company.files.namesake}`);
    const file = await opened.again(page);
    await file.click("Open file 1");
    await opens(file, `doubt.${tripKeyOf(company)}.${company.files.failed}`);
    const person = await file.again(page);
    await person.click("Nila RaoMissing");
    await opens(person, `person.${tripKeyOf(company)}.${company.ids.plainTravellerId}`);
    return person;
  }
);

press(
  "a passport in doubt goes to the person chosen, over what they had",
  beside("doubt", ({ files }) => files.namesake),
  async (opened) => {
    const { company } = opened;
    await opened.button("Save");
    await chooseFrom("Whose passport is this?", "Ravi Rao");
    await opened.click("Save");
    const isAsked = () =>
      [...front().querySelectorAll("button")].find((each) => nameOf(each) === "Use this passport");
    // Ravi has another passport already, so it asks before it takes the place of that one.
    await opened.stored(async () => Boolean(isAsked()), true);
    isAsked()?.click();
    await opened.stored(async () => {
      const file = await opened.row("tripPassportFiles", company.files.namesake);
      return [file?.status, String(file?.travellerId)];
    }, ["done", String(company.ids.companionId)]);
    await opens(opened, `doubt.${tripKeyOf(company)}.${company.files.stranger}`);
  }
);

press(
  "not a passport, and not for this trip",
  beside("doubt", ({ files }) => files.stranger),
  async (opened) => {
    const { company } = opened;
    await opened.click("Not a passport");
    await opened.stored(() => filesOf(opened), { ...FILES, stranger: "dismissed" });
    const next = await opened.again(
      tripPage(company, "Operations", "doubt", company.files.namesake)
    );
    await next.click("Not for this trip");
    await agree("Delete it", "Is this passport not for this trip?");
    // The mark stays, so that the folder does not bring it in again. Nothing of the passport does.
    await next.stored(async () => {
      const file = await next.row("tripPassportFiles", company.files.namesake);
      const kept = [file?.detailsCiphertext, file?.givenNames, file?.storageId, file?.surname];
      return [file?.status ?? "gone", ...kept.map(Boolean)];
    }, ["dismissed", false, false, false, false]);
    return next;
  }
);

press(
  "comparing starts with the first, and one that is wrong waits under To correct",
  beside("compare"),
  async (opened) => {
    const { company } = opened;
    await opened.click("Start comparing");
    await opens(opened, `compare.${tripKeyOf(company)}.`);
    const next = await opened.again(
      tripPage(company, "Operations", "compare", company.ids.companionId)
    );
    await next.click("Needs a correction");
    await next.button("Send back");
    await chooseFrom("What needs correcting", "The scan is not clear enough");
    await next.click("Send back");
    await next.stored(
      async () => (await next.row("travellers", company.ids.companionId))?.passportCheckStatus,
      "correction_required"
    );
    const start = await next.again(tripPage(company, "Operations", "compare"));
    await start.click("Ravi Rao");
    await opens(start, `compare.${tripKeyOf(company)}.${company.ids.companionId}`);
    return start;
  }
);

/** What to change for several people, to what, and what is then stored for each of them. */
const SEVERAL = [
  ["Visa", "Refused", "visaStatus", "Rejected"],
  ["Welcome call", "No answer", "callingStatus", "No response"],
  ["Food", "Jain", "foodPreference", "Jain"],
  ["Kind of room", "Triple", "roomType", "Triple"],
  ["Guest type", "VIP", "guestType", "VIP"],
  ["Who pays", "Self Paid", "paymentType", "Self Paid"],
  ["Group", "Group 2", "travelBatchId", ""],
  ["Leaves from", "Typed hub", "travelHub", "Typed hub"],
] as const;

press(
  "each change for several people reaches those who are ticked and nobody else",
  (company) => tripPage(company, "Operations"),
  async (first) => {
    let opened = first;
    const { company } = first;
    const { ids } = company;
    const second = await company.t.run(
      async ({ db }) =>
        (await db.query("travelBatches").collect()).find(({ batchCode }) => batchCode === "B02")
          ?._id
    );
    const people = [ids.travellerId, ids.plainTravellerId, ids.companionId, ids.childId];
    for (const [what, label, field, value] of SEVERAL) {
      const read = () =>
        Promise.all(
          people.map(async (id) => String((await opened.row("travellers", id))?.[field] ?? ""))
        );
      // biome-ignore lint/performance/noAwaitInLoops: one change after another
      const [, , ...others] = await read();
      await opened.click("Choose Asha Rao");
      await opened.click("Choose Nila Rao");
      await opened.click("Change");
      await opened.button("Change 2 people");
      await chooseFrom("What to change", what);
      if (what === "Leaves from") {
        const input = await appears("The place", () =>
          [...front().querySelectorAll<HTMLInputElement>("form input")].find(({ labels }) =>
            [...(labels ?? [])].some((each) => nameOf(each).startsWith("Change it to"))
          )
        );
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(
          input,
          label
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      } else {
        await chooseFrom("Change it to", label);
      }
      await opened.click("Change 2 people");
      const wanted = value || String(second);
      await opened.stored(read, [wanted, wanted, ...others]);
      opened = await opened.again(tripPage(company, "Operations"));
    }
    return opened;
  }
);

press(
  "several people are not travelling, and are deleted",
  (company) => tripPage(company, "Operations"),
  async (first) => {
    const { company } = first;
    const names = async (isOff: boolean) =>
      (await company.t.run(({ db }) => db.query("travellers").collect()))
        .filter(({ cancellation }) => Boolean(cancellation) === isOff)
        .map(({ fullName }) => fullName);
    await first.click("Choose Asha Rao");
    await first.click("Choose Nila Rao");
    await first.click("Not travelling");
    await first.stored(() => names(true), ["Asha Rao", "Nila Rao"]);
    const opened = await first.again(tripPage(company, "Operations"));
    await opened.click("Choose Ravi Rao");
    await opened.click("Delete");
    await agree("Delete", "1 person");
    await opened.stored(() => names(false), ["Tara Rao"]);
    return opened;
  }
);

const GUEST = /(\w+) Rao/;
const inTheTable = () =>
  [...document.querySelectorAll("main tbody tr")]
    .map((row) => GUEST.exec(row.textContent ?? "")?.[1] ?? "")
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right));

press(
  "a filter leaves the people it names, and is cleared",
  () => operationsPage("people", "Operations", "filters.people"),
  async (opened) => {
    await opened.button("Show 4 people");
    await chooseFrom("Visa", "Applied");
    await opened.click("Show 1 person");
    await appears("One person", () => inTheTable().join() === "Ravi" || undefined);
    const next = await opened.again(operationsPage("people", "Operations", "filters.people"));
    await next.click("Clear all");
    await next.click("Show 4 people");
    await appears("Everybody", () => inTheTable().join() === "Asha,Nila,Ravi,Tara" || undefined);
    return next;
  }
);

press(
  "a column is added, taken out and put back to normal",
  () => operationsPage("people", "Operations", "columns.people"),
  async (opened) => {
    const heads = () => [...document.querySelectorAll("main thead th")].map(nameOf);
    const usual = await appears("The columns", () => (heads().length > 4 ? heads() : undefined));
    const box = (name: string) =>
      appears(`The box ${name}`, () =>
        [...front().querySelectorAll<HTMLElement>('[role="checkbox"]')].find(
          (each) => nameOf(each.closest("label") ?? each) === name
        )
      );
    tickBox(await box("Food"));
    tickBox(await box("Visa"));
    const hasOnlyFood = () => heads().includes("Food") && !heads().includes("Visa");
    await appears("The other columns", () => hasOnlyFood() || undefined);
    await opened.click("Back to normal");
    await appears("The usual columns", () => heads().join() === usual.join() || undefined);
    await opened.click("Done");
    await appears("The panel closing", () => opened.thing() === "" || undefined);
  }
);

press(
  "a sheet is brought in for the trip that is chosen",
  () => operationsPage("people", "Admin", "bringIn.people"),
  async (opened) => {
    await appears("The list", () => nameOf(front()).includes("Which trip is it for?") || undefined);
    expect(nameOf(front())).not.toContain("Drop an Excel sheet");
    await chooseFrom("Which trip is it for?", "Spare Spices");
    await opened.button("Choose a sheet");
  }
);

const SHEETS = {
  "Insurance sheet": "insurance",
  "Passenger list": "passenger",
  "Passport sheet": "passport",
  "Passports to put right": "exceptions",
  "Rooming list": "rooming",
  "Traveller list": "traveller",
  "Visa sheet": "visa",
};

press("each sheet that is asked for is the one that is made", beside("sheets"), async (first) => {
  let opened = first;
  const { company } = first;
  for (const [name, kind] of Object.entries(SHEETS)) {
    // biome-ignore lint/performance/noAwaitInLoops: one sheet after another
    await opened.click(`Download ${name}`);
    await opened.stored(async () => {
      const rows = await company.t.run(({ db }) => db.query("passengerExportOperations").collect());
      const last = rows.at(-1);
      return [last?.exportKind, String(last?.jobCardId)];
    }, [kind, String(company.ids.jobCardId)]);
    opened = await opened.again(tripPage(company, "Operations", "sheets"));
  }
  return opened;
});

press("a sheet that stopped on the way is left as it is", beside("sheets"), async (first) => {
  const { company } = first;
  await company.t.run(({ db }) =>
    db.insert("passengerImportOperations", {
      batchTotal: 2,
      completedBatches: 1,
      created: 3,
      errorSummary: { retryable: 0, terminal: 0 },
      failed: 0,
      importKinds: ["traveller"],
      initiatedBy: "https://auth.citius.test|Operations",
      jobCardId: fromAny<Id<"jobCards">, unknown>(company.ids.jobCardId),
      openState: "stopped",
      processed: 3,
      remaining: 4,
      roomSummary: fromAny({}),
      sourceDigest: "made up",
      startedAt: 1,
      status: "running",
      total: 7,
      updated: 0,
      updatedAt: 1,
    })
  );
  const opened = await first.again(tripPage(company, "Operations", "sheets"));
  await appears(
    "How far it came",
    () => nameOf(front()).includes("The sheet stopped at 3 of 7") || undefined
  );
  await opened.click("It is finished as it is");
  await agree("Leave it as it is", "4 people of the sheet stay out.");
  await opened.stored(async () => {
    const sheets = await company.t.run(({ db }) => db.query("passengerImportOperations").collect());
    return sheets.map(({ status }) => status);
  }, ["partial"]);
  return opened;
});

press(
  "the details lead to each group, a new one and back",
  (company) => tripPage(company, "Operations"),
  async (opened) => {
    const { company } = opened;
    const [second] = await Promise.all([
      company.t.run(
        async ({ db }) =>
          (await db.query("travelBatches").collect()).find(({ batchCode }) => batchCode === "B02")
            ?._id
      ),
      opened.click("Trip details"),
    ]);
    await opens(opened, "details.");
    const [, ofTrip] = opened.thing().split(".");
    await opened.click("Change Group 2");
    await opens(opened, `group.${ofTrip}.${second}`);
    await opened.click("Back");
    await appears("The details", () => opened.thing().startsWith("details") || undefined);
    await opened.click("Add a group");
    await opens(opened, `group.${ofTrip}.new`);
    await opened.click("Close");
    await appears("The panel closing", () => opened.thing() === "" || undefined);
  }
);

press(
  "each tour manager opens as themselves",
  () => operationsPage("managers", "Admin"),
  async (opened) => {
    const { ids, staff } = opened.company;
    await opened.click("Open Outside Manager");
    await opens(opened, `manager.profile.${ids.externalProfileId}`);
    const next = await opened.again(operationsPage("managers", "Admin"));
    await next.click("Open Tour Manager");
    await opens(next, `manager.staff.${staff["Tour Manager"]}`);
    expect(await next.reads()).toContain("Email = tour-manager@citius.test");
    return next;
  }
);
