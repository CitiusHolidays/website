import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { type Company, openCompany } from "@convex/everyFunction/company.fixture";
import { currentMoment, onTheMadeUpDate, setMoment } from "@convex/everyFunction/moment.fixture";
import { fromAny } from "@total-typescript/shoehorn";
import { expect } from "vitest";
import { front, nameOf, tickBox } from "./flowAppPage";
import { connectFlowBackend, FlowConnections } from "./flowBackend";
import { defineFlow } from "./flowRuntime";
import { type LeftForm, openForm } from "./leaveForm";
import { FORMS, MORE_PANELS } from "./staffForms";
import { onceStill } from "./stillness";

/** Asha has a panel of office check-in open, and Bina changes the same people meanwhile. */
async function withAsha(
  formIn: (company: Company) => LeftForm,
  work: (desk: {
    /** Bina saves something, and Asha's page hears of it. */
    byBina: ReturnType<typeof connectFlowBackend>["client"];
    company: Company;
    page: Awaited<ReturnType<typeof openForm>>["page"];
    still: () => Promise<string>;
  }) => Promise<void>
) {
  const company = await openCompany();
  company.goOn();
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
