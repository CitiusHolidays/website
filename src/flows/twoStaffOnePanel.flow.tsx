import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import type { MutationCtx } from "@convex/_generated/server";
import type { StaffRole } from "@convex/crm/lib";
import type { FunctionArgs } from "convex/server";
import { expect } from "vitest";
import { openOffice } from "./flowOffice";
import { defineFlow, getFlowRuntime } from "./flowRuntime";
import { openOperationsPanel } from "./operationsPanel";
import { fieldNames, misnamed } from "./twoStaffForm";

/**
 * Two staff have the same panel open. Asha's is older: Bina saves while it is open. Whatever Asha saves
 * then, nothing of Bina's goes without Asha being told. Every field on the panel's screen is walked.
 */
const filed = { createdAt: 1, createdBy: "flow", updatedAt: 1 };
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function fileTrip({ db }: MutationCtx) {
  const trip = { travelEndDate: inDays(70), travelStartDate: inDays(50) };
  const addJob = (jobCode: string) =>
    db.insert("jobCards", {
      ...filed,
      ...trip,
      clientName: "Kapok Traders",
      confirmedPax: 6,
      destination: "Bali",
      jobCode,
      queryType: "MICE",
      status: "In Operations",
    });
  // The first one goes in groups. In the second one everybody travels together.
  const [jobCardId, together] = await Promise.all([addJob("JC-1"), addJob("JC-2")]);
  const [north] = await Promise.all(
    ["North", "South"].map((code) =>
      db.insert("travelBatches", {
        ...filed,
        ...trip,
        batchCode: code,
        batchReference: `JC-1 / ${code}`,
        confirmedPax: 3,
        jobCardId,
        status: "In Operations",
      })
    )
  );
  const addPerson = (givenName: string, surname: string, more: Partial<Doc<"travellers">> = {}) =>
    db.insert("travellers", {
      ...filed,
      callingStatus: "Pending",
      foodPreference: "Veg",
      fullName: `${givenName} ${surname}`,
      givenName,
      guestType: "Employee",
      isMinor: false,
      jobCardId,
      paymentType: "Company Paid",
      roomType: "Twin",
      surname,
      ticketStatus: "Pending Issue",
      travelBatchId: north,
      visaRequired: true,
      visaStatus: "Not Started",
      ...more,
    });
  const [meera, dev, omar] = await Promise.all([
    addPerson("MEERA", "RAO"),
    addPerson("DEV", "SEN"),
    addPerson("OMAR", "ALI"),
  ]);
  // One child has a guardian and the consent, the other has neither.
  const [kavi, tara, hotelId] = await Promise.all([
    addPerson("KAVI", "SEN", {
      firstGuardianTravellerId: dev,
      isMinor: true,
      marketingConsentNote: "Asked by phone",
      parentalConsent: { note: "By email", receivedAt: 1, recordedByName: "Somebody" },
    }),
    addPerson("TARA", "GILL", { isMinor: true }),
    db.insert("hotels", {
      ...filed,
      address: "1 Beach Road",
      checkInDate: inDays(50),
      checkOutDate: inDays(60),
      city: "Ubud",
      jobCardId,
      name: "Palm Hotel",
      phone: "+919800000099",
    }),
  ]);
  await db.insert("visaRecords", {
    ...{ createdAt: 1, updatedAt: 1, updatedBy: "flow" },
    jobCardId,
    notes: "Bank letter to come",
    status: "Not Started",
    travellerId: kavi,
  });
  const leaderId = await db.insert("tourManagerAssignments", {
    ...filed,
    callingStatus: "Pending",
    jobCardId,
    name: "Farah Khan",
    notes: "Speaks Gujarati",
    status: "Assigned",
    travelBatchId: north,
  });
  if (!north) {
    throw new Error("The trip has no group");
  }
  return {
    dev,
    hotelId,
    jobCardId,
    kavi,
    leaderId,
    meera,
    north,
    omar,
    tara,
    together,
    trip: `${jobCardId}~${north}`,
  };
}
type Trip = Awaited<ReturnType<typeof fileTrip>>;

/** Panels with presses and no form. */
const PRESSED = {
  details: ({ trip }: Trip) => `details.${trip}`,
  leader: ({ trip }: Trip) => `tourManager.${trip}`,
  rooms: ({ trip }: Trip) => `rooms.${trip}`,
  table: ({ jobCardId }: Trip) => `table.${jobCardId}`,
  visas: ({ trip }: Trip) => `visas.${trip}`,
};
/** Every panel that is walked. Another one is a line here, with the address it opens at. */
const PANELS = {
  children: ({ trip }: Trip) => `children.${trip}`,
  dates: ({ together }: Trip) => `dates.${together}`,
  group: ({ north, trip }: Trip) => `group.${trip}.${north}`,
  hotel: ({ hotelId, trip }: Trip) => `hotel.${trip}.${hotelId}`,
  person: ({ kavi, trip }: Trip) => `person.${trip}.${kavi}`,
};
const GROUP_OR_HOTEL = /^(?:Add a |Change (?:For|JC))/;
type PanelName = keyof typeof PANELS | keyof typeof PRESSED;
/** Fields that take others away: an adult has no guardian, and without the consent goes its note. They have cases of their own. */
const TAKES_OTHERS_AWAY = new Set(["age", "consent"]);

/** How much of Bina's save Asha's open panel hears: all of it at once, or nothing until she saves. */
const LINES = [
  { isCutOff: false, line: "on a live connection" },
  { isCutOff: true, line: "on a lost connection" },
];

/** A made-up office with one trip, and a way to open the panel as Asha or as Bina. */
async function withPanel(
  panel: PanelName,
  work: (desk: Awaited<ReturnType<typeof setDesk>>) => Promise<void>
) {
  const office = openOffice();
  const pages: Awaited<ReturnType<typeof openOperationsPanel>>[] = [];
  try {
    await work(await setDesk(office, panel, pages));
  } finally {
    for (const page of pages) {
      page.close();
    }
    office.close();
  }
}
async function setDesk(
  office: ReturnType<typeof openOffice>,
  panel: PanelName,
  pages: Awaited<ReturnType<typeof openOperationsPanel>>[]
) {
  await Promise.all(["asha", "bina"].map((name) => office.hire(name, ["Admin"])));
  const trip = await office.file(fileTrip);
  const open = async (name: string) => {
    const page = await openOperationsPanel(
      await office.signInLive(name),
      { ...PANELS, ...PRESSED }[panel](trip)
    );
    pages.push(page);
    return page;
  };
  const read = async () => {
    const page = await open("bina");
    const values = page.values();
    page.close();
    return values;
  };
  return { office, open, read, trip };
}

/** The fields of the panel, and of each whether two people can give it two different new values. */
async function fieldsOf(panel: PanelName) {
  const found: { isOpen: boolean; name: string }[] = [];
  let names: string[] = [];
  await withPanel(panel, async ({ open }) => {
    const page = await open("asha");
    names = Object.keys(page.values());
    for (const name of names) {
      // biome-ignore lint/performance/noAwaitInLoops: One list of choices is open at a time.
      found.push({ isOpen: (await page.choicesOf(name)) > 1, name });
    }
    page.close();
  });
  expect(new Set(names).size, "every field has a name of its own").toBe(names.length);
  return found;
}

/** What a panel opened afresh shows, beside what should be stored by now. */
function expectStored(
  changed: string,
  now: Record<string, string>,
  expected: Record<string, string>
) {
  const wrong = Object.entries(expected).flatMap(([name, value]) =>
    now[name] === value ? [] : [`${name} is "${now[name]}" and not "${value}"`]
  );
  if (wrong.length > 0) {
    throw new Error(`After Asha changed ${changed}: ${wrong.join(", ")}`);
  }
}
function expectSaved(changed: string, told: string) {
  if (told) {
    throw new Error(`Asha changed ${changed} and was told: ${told}`);
  }
}

/** The names hold the ids of made-up people, which differ from one office to the next. */
const atPlace = (names: readonly string[], place: number) => names[place] ?? "";

// This reads the screen in this process, so the runner that draws in another browser leaves it out.
const panels: readonly PanelName[] =
  getFlowRuntime().mode === "memory" ? ["children", "dates", "group", "hotel", "person"] : [];
for (const panel of panels) {
  for (const { isCutOff, line } of LINES) {
    defineFlow(
      `${panel}, ${line}: what Bina saved stays when Asha changed another field`,
      async () => {
        const fields = await fieldsOf(panel);
        for (const place of fields.keys()) {
          // biome-ignore lint/performance/noAwaitInLoops: Each field has an office of its own.
          await withPanel(panel, async ({ open, read }) => {
            const asha = await open("asha");
            const names = Object.keys(asha.values());
            const field = atPlace(names, place);
            if (TAKES_OTHERS_AWAY.has(field)) {
              asha.close();
              return;
            }
            // Neighbours get different choices, so that nobody is both guardians.
            const choiceOf = (name: string) => names.indexOf(name) % 2;
            const expected = { [field]: await asha.change(field, choiceOf(field)) };
            if (isCutOff) {
              asha.cutOff();
            }
            const bina = await open("bina");
            const others = names.filter((name) => name !== field && !TAKES_OTHERS_AWAY.has(name));
            for (const other of others) {
              // biome-ignore lint/performance/noAwaitInLoops: One person fills in one field at a time.
              expected[other] = await bina.change(other, choiceOf(other));
            }
            expect(await bina.save()).toBe("");
            bina.close();
            const told = await asha.save();
            if (isCutOff && told) {
              // She could not see it. What was told reaches her, and she saves again.
              await asha.hear();
              expectSaved(field, await asha.save());
            } else {
              expectSaved(field, told);
            }
            asha.close();
            expectStored(field, await read(), expected);
          });
        }
      }
    );

    defineFlow(
      `${panel}, ${line}: of two values for one field the later is told, then kept`,
      async () => {
        const fields = await fieldsOf(panel);
        for (const [place, { isOpen }] of fields.entries()) {
          if (!isOpen) {
            // Yes or no: whoever changes it after Bina did means the same.
            continue;
          }
          // biome-ignore lint/performance/noAwaitInLoops: Each field has an office of its own.
          await withPanel(panel, async ({ open, read }) => {
            const opened = await read();
            const field = atPlace(Object.keys(opened), place);
            const before = TAKES_OTHERS_AWAY.has(field) ? {} : opened;
            const asha = await open("asha");
            // A field can go with what she chooses: a guardian with "adult".
            const names = fieldNames(document.body);
            const hers = await asha.change(field, 1);
            if (isCutOff) {
              asha.cutOff();
            }
            const bina = await open("bina");
            const theirs = await bina.change(field, 0);
            expect(theirs).not.toBe(hers);
            expect(await bina.save()).toBe("");
            bina.close();
            const told = await asha.save();
            if (!told.includes("Someone else saved that")) {
              throw new Error(`Asha and Bina both changed ${field}, and Asha read: "${told}"`);
            }
            expect(misnamed(told, new Set([...names, ...fieldNames(document.body)])).join()).toBe(
              ""
            );
            expectStored(field, await read(), { ...before, [field]: theirs });
            expectSaved(field, await asha.save());
            asha.close();
            expectStored(field, await read(), { ...before, [field]: hers });
          });
        }
      }
    );
  }
}

if (panels.includes("children")) {
  for (const { isCutOff, line } of LINES) {
    defineFlow(
      `children, ${line}: a guardian nobody chose never replaces one somebody set`,
      async () => {
        await withPanel("children", async ({ office, open, read, trip }) => {
          // Meera has the surname of this child, so the panel fills her in.
          await office.file(({ db }) => db.patch("travellers", trip.tara, { surname: "RAO" }));
          const [tara = "", taraConsent = "", , kaviConsent = ""] = Object.keys(await read());
          const asha = await open("asha");
          expect(asha.values()[tara]).toBe("Meera Rao");
          await asha.change(kaviConsent);
          if (isCutOff) {
            asha.cutOff();
          }
          const bina = await open("bina");
          const theirs = await bina.change(tara);
          expect(theirs).not.toBe("Meera Rao");
          expect(await bina.save()).toBe("");
          bina.close();
          if (isCutOff) {
            expect(await asha.save()).toContain("Someone else saved that");
            // She still sees nothing of it, and her second save is no agreement to Meera either.
            expect(await asha.save()).toContain("Someone else saved that");
            await asha.hear();
          }
          expect(await asha.save()).toBe("");
          asha.close();
          const now = await read();
          expect([now[tara], now[taraConsent], now[kaviConsent]]).toEqual([
            theirs,
            "empty",
            "empty",
          ]);
        });
      }
    );
  }

  defineFlow("children: the guardian that was filled in is saved when nobody set one", async () => {
    await withPanel("children", async ({ office, open, trip }) => {
      await office.file(({ db }) => db.patch("travellers", trip.tara, { surname: "RAO" }));
      const page = await open("asha");
      expect(await page.save()).toBe("");
      page.close();
      const stored = await office.file(({ db }) => db.get("travellers", trip.tara));
      expect(stored?.firstGuardianTravellerId).toBe(trip.meera);
    });
  });

  defineFlow(
    "children: a second guardian and a note on the consent outlive an older panel",
    async () => {
      await withPanel("children", async ({ office, open, trip }) => {
        const asha = await open("asha");
        const [, , kavi = "", kaviConsent = ""] = Object.keys(asha.values());
        await asha.change(kavi);
        await asha.change(kaviConsent);
        const { backend } = await office.signInLive("bina");
        await backend.client.mutation(api.crm.travellers.update, {
          guardianTravellerIds: [trip.dev, trip.omar],
          parentalConsentNote: "On paper",
          parentalConsentReceived: true,
          travellerId: trip.kavi,
        });
        backend.close();
        // The note would go with the consent, so she hears of it first.
        expect(await asha.save()).toContain("On paper");
        const stored = await office.file(({ db }) => db.get("travellers", trip.kavi));
        expect(stored?.parentalConsent?.note).toBe("On paper");
        expect(stored?.secondGuardianTravellerId).toBe(trip.omar);
        expect(await asha.save()).toBe("");
        asha.close();
        const kept = await office.file(({ db }) => db.get("travellers", trip.kavi));
        expect(kept?.parentalConsent).toBeUndefined();
        expect(kept?.secondGuardianTravellerId).toBe(trip.omar);
      });
    }
  );
}

if (panels.includes("children")) {
  defineFlow(
    "children: what is saved for one child is not refused when the next one was",
    async () => {
      await withPanel("children", async ({ office, open, trip }) => {
        const asha = await open("asha");
        const [first = "", , second = "", kaviConsent = ""] = Object.keys(asha.values());
        await asha.change(first);
        await asha.change(kaviConsent);
        await asha.change(second);
        const { backend } = await office.signInLive("bina");
        const byBina = (travellerId: string, guardianId: string) =>
          backend.client.mutation(api.crm.travellers.update, {
            guardianTravellerIds: [guardianId],
            travellerId,
          });
        await byBina(trip.tara, trip.dev);
        expect(await asha.save()).toContain("0 of 2 were done");
        await byBina(trip.kavi, trip.omar);
        expect(await asha.save()).toContain("1 of 2 were done");
        expect(await asha.save()).toBe("");
        backend.close();
        asha.close();
        const stored = await office.file(({ db }) =>
          Promise.all([trip.tara, trip.kavi].map((id) => db.get("travellers", id)))
        );
        const guardians = stored.map((child) => child?.firstGuardianTravellerId);
        expect(guardians).toEqual([trip.meera, trip.meera]);
        expect(stored[1]?.parentalConsent).toBeUndefined();
      });
    }
  );
}

if (panels.includes("hotel")) {
  defineFlow("hotel: a value that changes once more after the refusal is told again", async () => {
    await withPanel("hotel", async ({ office, open, trip }) => {
      const asha = await open("asha");
      const hers = await asha.change("phone", 1);
      for (const phone of ["+919800000031", "+919800000032"]) {
        // biome-ignore lint/performance/noAwaitInLoops: One colleague saves after the other.
        await office.file(({ db }) => db.patch("hotels", trip.hotelId, { phone }));
        expect(await asha.save()).toContain(phone);
      }
      expect(await asha.save()).toBe("");
      asha.close();
      const stored = await office.file(({ db }) => db.get("hotels", trip.hotelId));
      expect(stored?.phone).toBe(hers);
    });
  });
}

/** A day as it is typed into a field. */
const typedDay = (days: number) => inDays(days).split("-").reverse().join("/");

/** What is stored of the dates that a panel sets. */
const storedDates = (office: ReturnType<typeof openOffice>, panel: "dates" | "group", trip: Trip) =>
  office.file(async ({ db }) => {
    const row =
      panel === "dates"
        ? await db.get("jobCards", trip.together)
        : await db.get("travelBatches", trip.north);
    return [row?.travelStartDate, row?.travelEndDate];
  });

for (const panel of ["dates", "group"] as const) {
  if (!panels.includes(panel)) {
    continue;
  }
  for (const { isCutOff, line } of LINES) {
    defineFlow(
      `${panel}, ${line}: told, then saved again, the untouched date is the colleague's`,
      async () => {
        await withPanel(panel, async ({ office, open, trip }) => {
          const asha = await open("asha");
          await asha.type("travelStartDate", typedDay(52));
          if (isCutOff) {
            asha.cutOff();
          }
          const bina = await open("bina");
          await bina.type("travelStartDate", typedDay(55));
          await bina.type("travelEndDate", typedDay(75));
          expect(await bina.save()).toBe("");
          bina.close();
          expect(await asha.save()).toContain("Someone else saved that");
          expect(await storedDates(office, panel, trip)).toEqual([inDays(55), inDays(75)]);
          expect(await asha.save()).toBe("");
          asha.close();
          expect(await storedDates(office, panel, trip)).toEqual([inDays(52), inDays(75)]);
        });
      }
    );

    defineFlow(
      `${panel}, ${line}: a date that no longer fits the colleague's other one is not stored`,
      async () => {
        await withPanel(panel, async ({ office, open, trip }) => {
          const asha = await open("asha");
          await asha.type("travelEndDate", typedDay(60));
          if (isCutOff) {
            asha.cutOff();
          }
          const bina = await open("bina");
          await bina.type("travelStartDate", typedDay(65));
          expect(await bina.save()).toBe("");
          bina.close();
          expect(await asha.save()).toContain("must be on or before");
          expect(await asha.save()).toContain("must be on or before");
          asha.close();
          expect(await storedDates(office, panel, trip)).toEqual([inDays(65), inDays(70)]);
        });
      }
    );
  }

  defineFlow(`${panel}: Save without a change closes the panel and sends nothing`, async () => {
    await withPanel(panel, async ({ office, open }) => {
      const page = await open("asha");
      expect(await page.save()).toBe("");
      page.close();
      // Every save writes a line here, and this made-up office starts without any.
      expect(await office.file(({ db }) => db.query("activityLogs").collect())).toEqual([]);
    });
  });
}

if (panels.includes("group")) {
  /** The trip is postponed: its dates are gone, and the group keeps the old ones out of sight. */
  const postpone = (office: ReturnType<typeof openOffice>, { jobCardId }: Trip) =>
    office.file(({ db }) =>
      db.patch("jobCards", jobCardId, { travelEndDate: "", travelStartDate: "" })
    );

  for (const { isCutOff, line } of LINES) {
    defineFlow(
      `group, ${line}: new dates of a postponed group are not overwritten in silence`,
      async () => {
        await withPanel("group", async ({ office, open, trip }) => {
          await postpone(office, trip);
          const setDates = async (name: string, start: number, end: number) => {
            const page = await open(name);
            expect(page.values().travelStartDate).toBe("");
            await page.type("travelStartDate", typedDay(start));
            await page.type("travelEndDate", typedDay(end));
            return page;
          };
          const asha = await setDates("asha", 90, 99);
          if (isCutOff) {
            asha.cutOff();
          }
          const bina = await setDates("bina", 110, 120);
          // Nobody else changed them, so the old dates out of sight are no clash.
          expect(await bina.save()).toBe("");
          bina.close();
          expect(await asha.save()).toContain("Someone else saved that");
          expect(await storedDates(office, "group", trip)).toEqual([inDays(110), inDays(120)]);
          expect(await asha.save()).toBe("");
          asha.close();
          expect(await storedDates(office, "group", trip)).toEqual([inDays(90), inDays(99)]);
        });
      }
    );
  }

  defineFlow(
    "group: one that only shows what the trip has gets its own at the first Save",
    async () => {
      await withPanel("group", async ({ office, open, trip }) => {
        await office.file(({ db }) =>
          db.patch("travelBatches", trip.north, {
            destination: "",
            travelEndDate: "",
            travelStartDate: "",
          })
        );
        const page = await open("asha");
        expect(page.values().destination).toBe("Bali");
        await page.type("travelEndDate", typedDay(72));
        await page.type("destination", "Lombok");
        expect(await page.save()).toBe("");
        page.close();
        const stored = await office.file(({ db }) => db.get("travelBatches", trip.north));
        // With its last day alone it would still show the dates of the trip.
        expect(stored).toMatchObject({
          destination: "Lombok",
          travelEndDate: inDays(72),
          travelStartDate: inDays(50),
        });
      });
    }
  );
}

if (panels.includes("person")) {
  /** Asha and Bina have the same child open. Bina saves through the server, as from a panel of her own. */
  const withChild = (
    work: (
      desk: Awaited<ReturnType<typeof setDesk>> & {
        asha: Awaited<ReturnType<typeof openOperationsPanel>>;
        byBina: (change: Partial<FunctionArgs<typeof api.crm.travellers.update>>) => Promise<void>;
        stored: () => Promise<Doc<"travellers"> | null>;
      }
    ) => Promise<void>,
    before: Partial<Doc<"travellers">> = {}
  ) =>
    withPanel("person", async (desk) => {
      const { office, open, trip } = desk;
      await office.file(({ db }) => db.patch("travellers", trip.kavi, before));
      const [asha, { backend }] = await Promise.all([open("asha"), office.signInLive("bina")]);
      await work({
        ...desk,
        asha,
        byBina: async (change) => {
          await backend.client.mutation(api.crm.travellers.update, {
            ...change,
            travellerId: trip.kavi,
          });
        },
        stored: () => office.file(({ db }) => db.get("travellers", trip.kavi)),
      });
      backend.close();
      asha.close();
    });

  defineFlow(
    "person: who becomes an adult loses no guardian or consent nobody told of",
    async () => {
      await withChild(async ({ asha, byBina, stored, trip }) => {
        await asha.change("age");
        await byBina({
          guardianTravellerIds: [trip.dev, trip.omar],
          parentalConsentNote: "On paper",
          parentalConsentReceived: true,
        });
        expect(await asha.save()).toContain("On paper");
        expect((await stored())?.secondGuardianTravellerId).toBe(trip.omar);
        expect(await asha.save()).toBe("");
        expect(await stored()).toMatchObject({ isMinor: false });
        expect((await stored())?.parentalConsent).toBeUndefined();
      });
    }
  );

  defineFlow("person: a consent is not taken away over a newer note on it", async () => {
    await withChild(async ({ asha, byBina, stored }) => {
      await asha.change("consent");
      await byBina({ parentalConsentNote: "On paper", parentalConsentReceived: true });
      expect(await asha.save()).toContain("On paper");
      expect((await stored())?.parentalConsent?.note).toBe("On paper");
      expect(await asha.save()).toBe("");
      expect((await stored())?.parentalConsent).toBeUndefined();
    });
  });

  for (const { isCutOff, line } of LINES) {
    defineFlow(
      `person, ${line}: a note on the consent never takes a new consent away`,
      async () => {
        await withChild(
          async ({ asha, byBina, stored }) => {
            const note = await asha.change("consentNote");
            if (isCutOff) {
              asha.cutOff();
            }
            await byBina({ parentalConsentReceived: true });
            if (isCutOff) {
              expect(await asha.save()).toContain("Someone else saved that");
              expect((await stored())?.parentalConsent).toBeDefined();
            }
            await asha.hear();
            expect(await asha.save()).toBe("");
            expect((await stored())?.parentalConsent?.note).toBe(note);
          },
          { parentalConsent: undefined }
        );
      }
    );
  }

  defineFlow(
    "person: a value somebody recorded is not taken for the guess it was before",
    async () => {
      await withChild(
        async ({ asha, byBina, stored, trip, office }) => {
          expect(asha.values()).toMatchObject({
            foodPreference: "Not recorded",
            visaStatus: "Not recorded",
          });
          const hers = await asha.change("foodPreference");
          await byBina({ foodPreference: "Veg" });
          const { backend } = await office.signInLive("bina");
          await asha.change("visaStatus");
          await backend.client.mutation(api.crm.visa.setMany, {
            status: "Not Started",
            travellerIds: [trip.kavi],
          });
          backend.close();
          expect(await asha.save()).toContain("is now Veg");
          expect(await asha.save()).toContain("“Visa” is now Not started");
          expect(await asha.save()).toBe("");
          expect(await stored()).toMatchObject({ foodPreference: hers, visaStatus: "Rejected" });
        },
        { notRecordedFields: ["foodPreference", "visaRequired"] }
      );
    }
  );

  defineFlow("person: a value that is still a guess is no clash", async () => {
    await withChild(
      async ({ asha, stored }) => {
        const hers = await asha.change("foodPreference");
        await asha.change("visaStatus");
        expect(await asha.save()).toBe("");
        expect(await stored()).toMatchObject({ foodPreference: hers, visaStatus: "Rejected" });
      },
      { notRecordedFields: ["foodPreference", "visaRequired"] }
    );
  });
}

if (getFlowRuntime().mode === "memory") {
  const visaOf = (office: ReturnType<typeof openOffice>, id: Trip["kavi"]) =>
    office.file(async ({ db }) => (await db.get("travellers", id))?.visaStatus);

  for (const { isCutOff, line } of LINES) {
    for (const { before, button, status } of [
      { before: "Not Started", button: "All applied for", status: "Submitted" },
      { before: "Submitted", button: "All granted", status: "Approved" },
      { before: "Submitted", button: "Granted, Kavi Sen", status: "Approved" },
    ] as const) {
      defineFlow(`visas, ${line}: ${button} leaves a newer status as it is`, async () => {
        await withPanel("visas", async ({ office, open, trip }) => {
          const everybody = [trip.meera, trip.dev, trip.omar, trip.kavi, trip.tara];
          const { backend } = await office.signInLive("bina");
          const byBina = (visa: "Rejected" | "Submitted", travellerIds: string[]) =>
            backend.client.mutation(api.crm.visa.setMany, { status: visa, travellerIds });
          if (before === "Submitted") {
            await byBina("Submitted", everybody);
          }
          const asha = await open("asha");
          // A connection that hears would show the new status, and the press would leave her out.
          asha.cutOff();
          await byBina("Rejected", [trip.kavi]);
          if (!isCutOff) {
            await asha.hear();
          }
          if (isCutOff || button !== "Granted, Kavi Sen") {
            await asha.press(button);
          }
          expect(await visaOf(office, trip.kavi)).toBe("Rejected");
          const isForAll = button.startsWith("All");
          expect(await visaOf(office, trip.dev)).toBe(isForAll ? status : before);
          expect(asha.problem()).toBe(
            isCutOff
              ? "Someone else changed 1 visa meanwhile, so it stays as it is: Kavi Sen (Refused)."
              : ""
          );
          expect(asha.finished()).toBe(isForAll && !isCutOff ? 1 : 0);
          asha.close();
          backend.close();
        });
      });
    }
  }
}

type Office = ReturnType<typeof openOffice>;
type BinasLine = Awaited<ReturnType<Office["signInLive"]>>["backend"];

/** Every press that deletes: what it is called, what Bina changes of it, and what is stored then. */
const DELETES = {
  hotel: {
    change: (bina: BinasLine, { hotelId }: Trip) =>
      bina.client.mutation(api.crm.ops.updateHotel, { hotelId, phone: "+919800000077" }),
    panel: "hotel",
    presses: ["Delete", "Delete"],
    stored: async (office: Office, { hotelId }: Trip) =>
      (await office.file(({ db }) => db.get("hotels", hotelId)))?.phone,
    theirs: "+919800000077",
  },
  leader: {
    change: (bina: BinasLine, { leaderId }: Trip) =>
      bina.client.mutation(api.crm.ops.updateTourManager, {
        notes: "Knows the hotel",
        tourManagerId: leaderId,
      }),
    panel: "leader",
    presses: ["Take Farah off", "Take Farah off"],
    stored: async (office: Office, { leaderId }: Trip) =>
      (await office.file(({ db }) => db.get("tourManagerAssignments", leaderId)))?.notes,
    theirs: "Knows the hotel",
  },
  passport: {
    change: async (bina: BinasLine, { kavi }: Trip, office: Office) => {
      await office.file(async ({ db }) => {
        const passport = await db
          .query("passportDetails")
          .withIndex("by_travellerId", (q) => q.eq("travellerId", kavi))
          .unique();
        if (passport) {
          await db.patch("passportDetails", passport._id, { lastFour: "7777", updatedAt: 2 });
        }
      });
      // Written past the server, so a save of hers has to tell the open panels.
      await bina.client.mutation(api.crm.travellers.update, { travellerId: kavi });
    },
    panel: "person",
    presses: ["Delete the passport", "Delete the passport"],
    stored: async (office: Office, { kavi }: Trip) =>
      (
        await office.file(({ db }) =>
          db
            .query("passportDetails")
            .withIndex("by_travellerId", (q) => q.eq("travellerId", kavi))
            .unique()
        )
      )?.lastFour,
    theirs: "7777",
  },
  person: {
    change: (bina: BinasLine, { kavi }: Trip) =>
      bina.client.mutation(api.crm.travellers.update, {
        specialRequests: "Wheelchair",
        travellerId: kavi,
      }),
    panel: "person",
    presses: ["Delete from the trip", "Delete"],
    stored: async (office: Office, { kavi }: Trip) =>
      (await office.file(({ db }) => db.get("travellers", kavi)))?.specialRequests,
    theirs: "Wheelchair",
  },
  several: {
    change: (bina: BinasLine, { kavi }: Trip) =>
      bina.client.mutation(api.crm.travellers.update, {
        specialRequests: "Wheelchair",
        travellerId: kavi,
      }),
    panel: "table",
    presses: ["Delete", "Delete"],
    stored: async (office: Office, { kavi }: Trip) =>
      (await office.file(({ db }) => db.get("travellers", kavi)))?.specialRequests,
    theirs: "Wheelchair",
  },
} as const;

async function filePassport({ db }: MutationCtx, { kavi }: Trip) {
  await Promise.all([
    db.insert("passportDetails", {
      ...filed,
      encryptedPayload: "made up",
      lastFour: "1111",
      travellerId: kavi,
    }),
    db.patch("travellers", kavi, { hasPassportScan: true, passportCheckStatus: "pending" }),
  ]);
}

if (getFlowRuntime().mode === "memory") {
  for (const [name, one] of Object.entries(DELETES)) {
    const start = async ({ office, open, trip }: Awaited<ReturnType<typeof setDesk>>) => {
      await office.file((ctx) => filePassport(ctx, trip));
      const asha = await open("asha");
      if (name === "several") {
        await asha.choose([trip.dev, trip.kavi]);
      }
      const [button, answer] = one.presses;
      const press = () => asha.press(button, answer);
      return { asha, press };
    };

    defineFlow(`delete ${name}: untouched, it goes at the first press`, async () => {
      await withPanel(one.panel, async (desk) => {
        const { asha, press } = await start(desk);
        await press();
        expect(asha.problem()).toBe("");
        expect(await one.stored(desk.office, desk.trip)).toBeUndefined();
      });
    });

    for (const { isCutOff, line } of LINES) {
      defineFlow(`delete ${name}, ${line}: not over what Bina changed since`, async () => {
        await withPanel(one.panel, async (desk) => {
          const [{ asha, press }, { backend }] = await Promise.all([
            start(desk),
            desk.office.signInLive("bina"),
          ]);
          if (isCutOff) {
            asha.cutOff();
          }
          await one.change(backend, desk.trip, desk.office);
          backend.close();
          if (!isCutOff) {
            await asha.hear();
          }
          if (name === "several" && !isCutOff) {
            // The table knows already, so it says so before it asks.
            await asha.press(one.presses[0]);
            expect(asha.problem()).toContain("Kavi Sen was changed since you chose them");
          } else {
            await press();
            expect(asha.problem()).toContain("changed meanwhile");
          }
          expect(await one.stored(desk.office, desk.trip)).toBe(one.theirs);
          await asha.hear();
          await press();
          expect(asha.problem()).toBe("");
          expect(await one.stored(desk.office, desk.trip)).toBeUndefined();
        });
      });
    }
  }
}

if (getFlowRuntime().mode === "memory") {
  /** The buttons on a panel for somebody new with these roles, who leads the group North or owns the trip. */
  const buttonsFor = async (
    panel: "details" | "rooms",
    { leads, roles }: { leads: boolean; roles: StaffRole[] }
  ) => {
    let found: string[] = [];
    await withPanel(panel, async ({ office, open, trip }) => {
      const staffId = await office.hire("chitra", roles);
      await office.file(async ({ db }) => {
        await db.patch("hotels", trip.hotelId, { name: "For everybody" });
        await Promise.all([
          db.insert("hotels", {
            ...filed,
            jobCardId: trip.jobCardId,
            name: "For North",
            travelBatchId: trip.north,
          }),
          leads
            ? db.patch("jobCards", trip.jobCardId, { assignedTourManagerStaffIds: [staffId] })
            : db.patch("jobCards", trip.jobCardId, { operationsOwnerId: staffId }),
          leads ? db.patch("tourManagerAssignments", trip.leaderId, { staffId }) : undefined,
        ]);
      });
      const page = await open("chitra");
      found = page.buttons();
    });
    return found.filter((name) => GROUP_OR_HOTEL.test(name));
  };

  const offers: {
    buttons: Record<"details" | "rooms", string[]>;
    leads: boolean;
    roles: StaffRole[];
  }[] = [
    {
      buttons: {
        details: ["Change JC-1 / North", "Change JC-1 / South", "Add a group"],
        rooms: ["Change For North", "Change For everybody", "Add a hotel"],
      },
      leads: false,
      roles: ["Operations"],
    },
    {
      buttons: { details: [], rooms: ["Change For North", "Add a hotel"] },
      leads: true,
      roles: ["Operations", "Tour Manager"],
    },
  ];
  for (const { buttons, leads, roles } of offers) {
    defineFlow(
      `${roles.join(" and ")}: only the groups and hotels the server takes are offered`,
      async () => {
        expect(await buttonsFor("details", { leads, roles })).toEqual(buttons.details);
        expect((await buttonsFor("rooms", { leads, roles })).sort()).toEqual(buttons.rooms.sort());
      }
    );
  }
}
