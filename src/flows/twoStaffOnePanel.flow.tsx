import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import type { MutationCtx } from "@convex/_generated/server";
import { expect } from "vitest";
import { openOffice } from "./flowOffice";
import { defineFlow, getFlowRuntime } from "./flowRuntime";
import { openOperationsPanel } from "./operationsPanel";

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
  const [meera, dev] = await Promise.all([
    addPerson("MEERA", "RAO"),
    addPerson("DEV", "SEN"),
    addPerson("OMAR", "ALI"),
  ]);
  // One child has a guardian and the consent, the other has neither.
  const [kavi, tara, hotelId] = await Promise.all([
    addPerson("KAVI", "SEN", {
      firstGuardianTravellerId: meera,
      isMinor: true,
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
  if (!north) {
    throw new Error("The trip has no group");
  }
  return {
    dev,
    hotelId,
    jobCardId,
    kavi,
    meera,
    north,
    tara,
    together,
    trip: `${jobCardId}~${north}`,
  };
}
type Trip = Awaited<ReturnType<typeof fileTrip>>;

/** Every panel that is walked. Another one is a line here, with the address it opens at. */
const PANELS = {
  children: ({ trip }: Trip) => `children.${trip}`,
  dates: ({ together }: Trip) => `dates.${together}`,
  group: ({ north, trip }: Trip) => `group.${trip}.${north}`,
  hotel: ({ hotelId, trip }: Trip) => `hotel.${trip}.${hotelId}`,
};
type PanelName = keyof typeof PANELS;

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
  try {
    await work(await setDesk(office, panel));
  } finally {
    office.close();
  }
}
async function setDesk(office: ReturnType<typeof openOffice>, panel: PanelName) {
  await Promise.all(["asha", "bina"].map((name) => office.hire(name, ["Admin"])));
  const trip = await office.file(fileTrip);
  const open = async (name: string) =>
    await openOperationsPanel(await office.signInLive(name), PANELS[panel](trip));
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
  getFlowRuntime().mode === "memory" ? ["children", "dates", "group", "hotel"] : [];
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
            const expected = { [field]: await asha.change(field) };
            if (isCutOff) {
              asha.cutOff();
            }
            const bina = await open("bina");
            for (const other of names.filter((name) => name !== field)) {
              // biome-ignore lint/performance/noAwaitInLoops: One person fills in one field at a time.
              expected[other] = await bina.change(other);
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
            const before = await read();
            const field = atPlace(Object.keys(before), place);
            const asha = await open("asha");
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
        await asha.change(kavi, 1);
        await asha.change(kaviConsent);
        const { backend } = await office.signInLive("bina");
        await backend.client.mutation(api.crm.travellers.update, {
          guardianTravellerIds: [trip.meera, trip.dev],
          parentalConsentNote: "On paper",
          parentalConsentReceived: true,
          travellerId: trip.kavi,
        });
        backend.close();
        // The note would go with the consent, so she hears of it first.
        expect(await asha.save()).toContain("On paper");
        const stored = await office.file(({ db }) => db.get("travellers", trip.kavi));
        expect(stored?.parentalConsent?.note).toBe("On paper");
        expect(stored?.secondGuardianTravellerId).toBe(trip.dev);
        expect(await asha.save()).toBe("");
        asha.close();
        const kept = await office.file(({ db }) => db.get("travellers", trip.kavi));
        expect(kept?.parentalConsent).toBeUndefined();
        expect(kept?.secondGuardianTravellerId).toBe(trip.dev);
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
        await asha.change(second, 1);
        const { backend } = await office.signInLive("bina");
        const byBina = (travellerId: string) =>
          backend.client.mutation(api.crm.travellers.update, {
            guardianTravellerIds: [trip.dev],
            travellerId,
          });
        await byBina(trip.tara);
        expect(await asha.save()).toContain("0 of 2 were done");
        await byBina(trip.kavi);
        expect(await asha.save()).toContain("1 of 2 were done");
        expect(await asha.save()).toBe("");
        backend.close();
        asha.close();
        const stored = await office.file(({ db }) =>
          Promise.all([trip.tara, trip.kavi].map((id) => db.get("travellers", id)))
        );
        expect(stored.map((child) => child?.firstGuardianTravellerId)).not.toContain(trip.dev);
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
