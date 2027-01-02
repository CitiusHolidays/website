import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { givePassport } from "@convex/everyFunction/calls.fixture";
import { openCompany } from "@convex/everyFunction/company.fixture";
import { bringInPassports, connectDrive } from "@convex/everyFunction/operations.fixture";
import { fromAny } from "@total-typescript/shoehorn";
import { changePeopleView, saveColumns } from "@/components/portal/operations/people/peopleState";
import { fillOpenFields } from "./openFields";

export type OperationsCompany = Awaited<ReturnType<typeof openOperationsCompany>>;

const USUAL_VIEW = {
  chosen: new Set<string>(),
  filters: {},
  search: "",
  sort: "",
  sortsDown: false,
};
/** A person's filters, order, ticks and columns stay in the browser, also for the next test in it. */
export function startAfresh({ jobCardId }: { jobCardId: string }) {
  window.localStorage.clear();
  saveColumns(null);
  for (const table of ["people", String(jobCardId)]) {
    changePeopleView(table, USUAL_VIEW);
  }
}

/** The made-up company with its trip worked on by Operations: every field filled, passports waiting. */
export async function openOperationsCompany() {
  const company = await openCompany();
  company.goOn();
  await connectDrive(company);
  const files = await bringInPassports(company);
  const { ids } = company;
  startAfresh(ids);
  const whose = [
    ["Own", ids.jobCardId, ids.hotelId, ids.tourManagerId, ids.visaRecordId, ids.externalProfileId],
    ["Asha's", ids.travellerId],
    ["Ravi's", ids.companionId],
    ["Tara's", ids.childId],
  ];
  // No record is in two of these, so none waits for another.
  await Promise.all(
    whose.map(([word, ...own]) =>
      fillOpenFields(
        company,
        own.flatMap((id) => (id ? [String(id)] : [])),
        String(word)
      )
    )
  );
  await company.t.run(async ({ db }) => {
    // A number of their own for each.
    await Promise.all(
      [ids.travellerId, ids.companionId, ids.childId].map((id, index) =>
        db.patch("travellers", fromAny<Id<"travellers">, unknown>(id), {
          contactNo: `+91980000001${index}`,
        })
      )
    );
  });
  const setVisa = (id: string | undefined, status: "Approved" | "Submitted") =>
    company.as("Operations").mutation(api.crm.visa.setMany, { status, travellerIds: [String(id)] });
  await setVisa(ids.companionId, "Submitted");
  await setVisa(ids.childId, "Approved");
  return { ...company, files };
}

/** Somebody's passport ended long before they were given it: a year typed wrong, for a person to mend. */
export const typeAWrongYear = (company: Pick<OperationsCompany, "as" | "ids" | "t">) =>
  givePassport(company, String(company.ids.companionId), "Z0000000", "1927-01-31");

let shared: Promise<OperationsCompany> | null = null;
/** One for all flows of this process, for those that leave it as they found it. */
export async function sharedOperationsCompany() {
  shared ??= openOperationsCompany();
  const company = await shared;
  startAfresh(company.ids);
  return company;
}
