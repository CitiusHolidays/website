import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { Company } from "@convex/everyFunction/company.fixture";
import { currentMoment, onTheMadeUpDate, setMoment } from "@convex/everyFunction/moment.fixture";
import type { PostTourReportContent } from "@convex/lib/postTourReportContent";
import { fromAny } from "@total-typescript/shoehorn";
import { expect } from "vitest";
import { forgetPostTourReportDraft } from "@/components/portal/postTour/usePostTourReportDraft";
import { chooseFrom, front, nameOf, tickBox } from "./flowAppPage";
import { connectFlowBackend, FlowConnections } from "./flowBackend";
import { defineFlow } from "./flowRuntime";
import { type LeftForm, openForm } from "./leaveForm";
import { type OperationsCompany, openOperationsCompany } from "./operationsCompany";
import { FORMS, MORE_OPERATIONS_PANELS, MORE_PANELS } from "./staffForms";
import { onceStill } from "./stillness";

/** Asha has a panel of office check-in open, and Bina changes the same people meanwhile. */
async function withAsha(
  formIn: (company: OperationsCompany) => LeftForm,
  work: (desk: {
    /** Bina saves something, and Asha's page hears of it. */
    byBina: ReturnType<typeof connectFlowBackend>["client"];
    company: Company;
    page: Awaited<ReturnType<typeof openForm>>["page"];
    still: () => Promise<string>;
  }) => Promise<void>
) {
  const company = await openOperationsCompany();
  const connections = new FlowConnections();
  const { page } = await openForm(company, formIn(company), connections);
  const bina = connectFlowBackend(company.as("Admin"), { connections });
  try {
    await work({
      byBina: bina.client,
      company,
      page,
      still: () => onceStill(page.backend.idle, () => [nameOf(document.body)]),
    });
  } finally {
    bina.close();
    page.close();
  }
}

const rowOf = (name: string) =>
  [...front().querySelectorAll<HTMLElement>("label")].find((row) => nameOf(row).startsWith(name));
const boxOf = (name: string) => rowOf(name)?.querySelector<HTMLInputElement>("input");
const officeOf = ({ staff, t }: Company, name: string) =>
  t.run(async ({ db }) => {
    const member = await db.get("staffUsers", staff[name]);
    return member?.officeId ? (await db.get("offices", member.officeId))?.name : "none";
  });
const secondOffice = (client: Parameters<Parameters<typeof withAsha>[1]>[0]["byBina"]) =>
  client.mutation(api.crm.officeCheckInAdmin.createOffice, {
    city: "Goa",
    code: "GOA",
    name: "Goa",
  });

defineFlow("Two staff on who checks in where: a person whom a colleague moved is told first", () =>
  onTheMadeUpDate(() =>
    withAsha(MORE_PANELS["workspace/officeCheckIn/OfficeStaffDialog.tsx"], async (desk) => {
      const { byBina, company, page, still } = desk;
      tickBox(fromAny<HTMLElement, unknown>(boxOf("Ticketing")));
      const officeId = await secondOffice(byBina);
      await byBina.mutation(api.crm.officeCheckInAdmin.assignStaffOffice, {
        officeId,
        reason: "Works there",
        staffId: company.staff.Ticketing,
      });
      await still();
      await page.click("Save changes");
      await still();
      expect(nameOf(front())).toContain("“Office” is now Goa");
      expect(await officeOf(company, "Ticketing")).toBe("Goa");
      await page.click("Save changes");
      await still();
      expect(await officeOf(company, "Ticketing")).toBe("Pune");
    })
  )
);

defineFlow("Two staff on who checks in where: whom Asha left alone stays where Bina put them", () =>
  onTheMadeUpDate(() =>
    withAsha(MORE_PANELS["workspace/officeCheckIn/OfficeStaffDialog.tsx"], async (desk) => {
      const { byBina, company, page, still } = desk;
      tickBox(fromAny<HTMLElement, unknown>(boxOf("Ticketing")));
      // Bina brings one person to this office, and takes another one off it.
      const { officeId } = company.ids;
      await byBina.mutation(api.crm.officeCheckInAdmin.assignStaffOffice, {
        officeId: fromAny<Id<"offices">, unknown>(officeId),
        reason: "New here",
        staffId: company.staff.Finance,
      });
      await byBina.mutation(api.crm.officeCheckInAdmin.assignStaffOffice, {
        officeId: null,
        reason: "Left",
        staffId: company.staff.Sales,
      });
      await still();
      expect([boxOf("Finance")?.checked, boxOf("Sales")?.checked]).toEqual([true, false]);
      await page.click("Save changes");
      await still();
      const now = await Promise.all(
        ["Ticketing", "Finance", "Sales"].map((name) => officeOf(company, name))
      );
      expect(now).toEqual(["Pune", "Pune", "none"]);
    })
  )
);

defineFlow("Two staff on one session: it is not deleted over times that Bina corrected", () =>
  onTheMadeUpDate(() =>
    withAsha(FORMS["workspace/officeCheckIn/DeleteSessionForm.tsx"], async (desk) => {
      const { byBina, company, page, still } = desk;
      const checkInId = fromAny<Id<"officeCheckIns">, unknown>(company.ids.awayCheckInId);
      const session = () => company.t.run(({ db }) => db.get("officeCheckIns", checkInId));
      const reason = front().querySelector<HTMLTextAreaElement>("textarea");
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(reason), "value")?.set?.call(
        reason,
        "A test"
      );
      reason?.dispatchEvent(new Event("input", { bubbles: true }));
      page.backend.pause();
      setMoment(currentMoment() + 60_000);
      await byBina.mutation(api.crm.officeCheckIns.review, {
        checkInId,
        decision: "accepted",
        reason: "Was at a client",
      });
      await page.click("Delete session");
      await still();
      expect(nameOf(front())).toContain("Someone else changed this session meanwhile");
      expect((await session())?.review?.reason).toBe("Was at a client");
      await page.backend.resume();
      await still();
      await page.click("Delete session");
      await still();
      expect(await session()).toBeNull();
    })
  )
);

/** The boxes of the form that start with this label. */
const fields = (label: string) =>
  [...front().querySelectorAll("input")].filter((field) =>
    nameOf(field.labels?.[0] ?? field).startsWith(label)
  );
const write = (field: HTMLInputElement | undefined, words: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, words);
  field?.dispatchEvent(new Event("input", { bubbles: true }));
};
const addresses = () => fields("Address ").map(({ value }) => value);

defineFlow(
  "Two staff on office settings: the addresses of both are there, and can be changed",
  () =>
    onTheMadeUpDate(() =>
      withAsha(FORMS["workspace/officeCheckIn/OfficeSettingsDialog.tsx"], async (desk) => {
        const { byBina, company, page, still } = desk;
        const officeId = fromAny<Id<"offices">, unknown>(company.ids.officeId);
        const rule = async () =>
          (await company.as("Admin").query(api.crm.officeCheckInAdmin.overview, {})).offices.find(
            (one) => one.id === officeId
          )?.rule;
        const saved = await rule();
        // An empty line counts as Asha's: it stays when a colleague saves.
        await page.click("Add address");
        await byBina.mutation(api.crm.officeCheckInAdmin.saveRule, {
          confirmEnforcement: false,
          enforcementMode: "report_only",
          expectedVersion: saved?.version ?? null,
          geofence: null,
          networks: [
            { cidr: "203.0.113.0/24", kind: "office", label: "Pune" },
            { cidr: "198.51.100.0/24", kind: "office", label: "New line" },
            { cidr: "192.0.2.0/24", kind: "office", label: "Old line" },
          ],
          officeId,
          reason: "Two more lines",
          requirement: "network",
          timeZone: "Asia/Kolkata",
        });
        await still();
        expect(addresses()).toEqual(["203.0.113.0/24", "198.51.100.0/24", "192.0.2.0/24", ""]);
        write(fields("Address ")[1], "198.51.100.7/32");
        write(fields("Address ")[3], "203.0.113.200/32");
        write(fields("Name")[3], "Mine");
        await page.click("Remove address 3");
        await page.click("Add address");
        await still();
        expect(addresses()).toEqual(["203.0.113.0/24", "198.51.100.7/32", "203.0.113.200/32", ""]);
        await page.click("Save");
        await still();
        expect((await rule())?.networks.map(({ cidr, label }) => `${label} ${cidr}`)).toEqual([
          "Pune 203.0.113.0/24",
          "New line 198.51.100.7/32",
          "Mine 203.0.113.200/32",
        ]);
      })
    )
);

for (const line of ["live", "cut off"]) {
  defineFlow(`Two staff link one old assignment, ${line}: the second is told who has it`, () =>
    onTheMadeUpDate(() =>
      withAsha(
        MORE_OPERATIONS_PANELS["travel/externalTourManagers/ProfileAssignments.tsx, an old one"],
        async (desk) => {
          const { byBina, company, page, still } = desk;
          const row = async () =>
            await company.t.run(async ({ db }) =>
              (await db.query("tourManagerAssignments").collect()).find(
                ({ jobCardId }) => jobCardId === company.ids.spareJobCardId
              )
            );
          const old = await row();
          await chooseFrom("Unlinked assignment", "Old Guide");
          if (line === "cut off") {
            page.backend.pause();
          }
          const { id: farah } = await byBina.mutation(api.crm.externalTourManagerProfiles.create, {
            destinations: [],
            email: "farah@guides.test",
            name: "Farah Khan",
            phone: "+919800000055",
          });
          await byBina.mutation(api.crm.ops.updateTourManager, {
            externalProfileId: farah,
            tourManagerId: String(old?._id),
          });
          await still();
          await page.click("Link assignment");
          await still();
          expect(nameOf(front())).toContain("“Tour Manager” is now Farah Khan");
          expect((await row())?.externalProfileId).toBe(farah);
          await page.backend.resume();
          await page.click("Link assignment");
          await still();
          expect((await row())?.externalProfileId).toBe(company.ids.externalProfileId);
        }
      )
    )
  );
}

defineFlow("An old assignment on a trip with groups is linked, and asks which group first", () =>
  onTheMadeUpDate(() =>
    withAsha(
      (company) => ({
        ...MORE_OPERATIONS_PANELS["travel/externalTourManagers/ProfileAssignments.tsx, an old one"](
          company
        ),
        choose: {},
        first: async ({ as, ids }) => {
          const { jobCardId } = ids;
          await as("Admin").mutation(api.crm.jobCards.createTravelBatch, {
            jobCardId,
            travelStartDate: "2026-12-10",
          });
          return await as("Admin").mutation(api.crm.ops.createTourManager, {
            jobCardId,
            name: "Old Guide",
          });
        },
      }),
      async ({ company, page, still }) => {
        await chooseFrom("Unlinked assignment", "Old Guide");
        await still();
        await page.click("Link assignment");
        await still();
        expect(nameOf(front())).not.toContain("Existing assignment linked.");
        await chooseFrom("Travel in series", "B02");
        await page.click("Link assignment");
        await still();
        expect(nameOf(front())).toContain("Existing assignment linked.");
        const groups = await company.t.run(async ({ db }) => {
          const all = await db.query("tourManagerAssignments").collect();
          const led = all.filter((row) => row.externalProfileId === company.ids.externalProfileId);
          return await Promise.all(
            led.map(async ({ travelBatchId }) =>
              travelBatchId ? (await db.get("travelBatches", travelBatchId))?.batchCode : "none"
            )
          );
        });
        expect([...groups].sort()).toEqual(["B01", "B02"]);
      }
    )
  )
);

/** Types in the one field of this name, and in no other. */
function typeOne(label: string, words: string) {
  const field = [
    ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      "form input, form textarea"
    ),
  ].find((each) => [...(each.labels ?? [])].some((name) => nameOf(name).startsWith(label)));
  if (!field) {
    throw new Error(`No field ${label}`);
  }
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, words);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
/** Everything that a submitted report needs. */
const filledReport = (content: PostTourReportContent): PostTourReportContent => ({
  ...content,
  assessment: { learnings: "Theirs", rating: 8, repeat: "Yes", status: "Good" },
  closure: {
    additionalCost: "No",
    billing: "Completed",
    budgetVariation: "No",
    pendingDetails: "",
    refundPending: "No",
  },
  performance: { handling: 4, itinerary: 4, overall: 4, satisfaction: 4, services: 4 },
  suppliers: content.suppliers.map((supplier) => ({ ...supplier, rating: "na" })),
  tour: {
    ...content.tour,
    client: "Theirs",
    endDate: "2026-12-15",
    guests: 7,
    startDate: "2026-12-10",
    tourManager: "Theirs",
  },
});

/** The office's own tour report. Two people who may prepare it have it open. */
for (const line of ["saves it", "submits it"]) {
  defineFlow(
    `Two staff on one tour report, a colleague ${line}: nothing of either is lost unseen`,
    () =>
      onTheMadeUpDate(async () => {
        const company = await openOperationsCompany();
        forgetPostTourReportDraft(company.staff["Tour Manager"], company.ids.jobCardId);
        const connections = new FlowConnections();
        const form = FORMS["postTour/StructuredPostTourReport.tsx"](company.ids);
        const { page } = await openForm(company, form, connections);
        const colleague = connectFlowBackend(company.as("Operations Head"), { connections });
        const still = () => onceStill(page.backend.idle, () => [nameOf(document.body)]);
        const { jobCardId } = company.ids;
        const read = () => colleague.client.query(api.crm.postTourReports.workspace, { jobCardId });
        const fillIn = async (label: string, text: string) => {
          typeOne(label, text);
          await still();
        };
        try {
          await fillIn("What were the three biggest highlights", "Mine: the boat");
          await fillIn("Top three learnings", "Mine: start early");
          const opened = await read();
          if (!opened) {
            throw new Error("No report to prepare");
          }
          const content = structuredClone(opened.report?.content ?? opened.initial);
          Object.assign(content, filledReport(content), { highlights: "Theirs: the fort" });
          content.tour.destination = "Theirs: Udaipur";
          const saved = await colleague.client.mutation(api.crm.postTourReports.saveDraft, {
            content,
            expectedRevision: opened.report?.revision ?? 0,
            jobCardId: opened.jobCardId,
            reportId: opened.report?.id,
          });
          if (line === "submits it") {
            await colleague.client.mutation(api.crm.postTourReports.submit, {
              expectedRevision: saved.revision,
              reportId: saved.id,
            });
            await still();
            const shown = nameOf(document.body);
            expect(shown).toContain("Somebody else submitted this report while you were writing");
            expect(shown).toContain("Mine: the boat");
            expect(shown).toContain("Mine: start early");
            expect(shown).toContain("Theirs: the fort");
            return;
          }
          await still();
          await page.click("Save draft");
          await still();
          expect(nameOf(document.body)).toContain("Press the button again");
          expect(nameOf(document.body)).toContain("Theirs: the fort");
          expect((await read())?.report?.content.highlights).toBe("Theirs: the fort");
          await page.click("Save draft");
          await still();
          expect((await read())?.report?.content).toMatchObject({
            assessment: { learnings: "Mine: start early" },
            highlights: "Mine: the boat",
            tour: { destination: "Theirs: Udaipur" },
          });
        } finally {
          colleague.close();
          page.close();
        }
      })
  );
}
