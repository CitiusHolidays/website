import type { Company } from "@convex/everyFunction/company.fixture";
import { openCompany } from "@convex/everyFunction/company.fixture";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import released from "@convex/everyFunction/releasedArguments.json";
import { fromAny } from "@total-typescript/shoehorn";
import type { ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError, type Value } from "convex/values";
import { appears, nameOf } from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { type LeftForm, openForm, workIn } from "./leaveForm";
import { openOperationsCompany } from "./operationsCompany";
import {
  FORMS,
  MODAL_FORMS,
  MORE_OPERATIONS_PANELS,
  MORE_PANELS,
  OPERATIONS_FORMS,
  SAVED_RECORDS,
} from "./staffForms";
import { onceStill } from "./stillness";
import { pressSave, twoStaffSave } from "./twoStaffForm";

/**
 * When the release before this one is put back, a page of this one that is still open goes on saving.
 * Every form is filled in and saved against a server that has no `comparesSaves`, and sends
 * in the end nothing that the live release would refuse the call for (`releasedArguments.json`).
 */
type Args = Record<string, Value>;
type Call = (reference: FunctionReference<"action" | "mutation">, args?: Args) => Promise<Value>;
const KNOWN = new Map(Object.entries(released.takes));
/** The fields that each command of the live release compares, as far as a form here sends them. */
const SEEN = new Map<string, string>(Object.entries(released.sees));
const MARK = "crm/staff:comparesSaves";

type Ways = Record<"action" | "mutation" | "query", Call>;
/** What a browser hears in production of any fault that is not a `ConvexError`. */
const hidden = () => Promise.reject(new Error("[Request ID: made-up] Server Error"));

/** The server of the live release: it refuses a whole call, before any of it runs, and hides why. */
function olderServer() {
  const saves: string[] = [];
  /** By the name of the function, and gone once it was sent as that release takes it. */
  const refused = new Map<string, string>();
  const strict =
    (send: Call): Call =>
    (reference, args = {}) => {
      const name = getFunctionName(reference);
      saves.push(name);
      const takes = new Set(KNOWN.get(name)?.split(" "));
      const unknown = Object.keys(args).filter((each) => !takes.has(each));
      if (unknown.length > 0) {
        refused.set(name, `${name} refuses ${unknown.join(", ")}`);
        return hidden();
      }
      const compared = new Set(SEEN.get(name)?.split(" "));
      const unseen = Object.keys(args.seen ?? {}).filter((each) => !compared.has(each));
      if (unseen.length > 0) {
        refused.set(
          name,
          `${name} compares no ${unseen.join(", ")}: name it in ADDED_SEEN, or in "sees" of releasedArguments.json when the live release does`
        );
        return Promise.reject(
          new ConvexError(`This form cannot check ${unseen[0]}. Reload the page and try again.`)
        );
      }
      refused.delete(name);
      return send(reference, args);
    };
  const server = (client: ConvexReactClient) => {
    const { action, mutation, query } = fromAny<Ways, ConvexReactClient>(client);
    Object.assign(client, {
      action: strict(action),
      mutation: strict(mutation),
      query: (reference: Parameters<Call>[0], args?: Args) =>
        getFunctionName(reference) === MARK ? hidden() : query(reference, args),
    });
  };
  return { refused, saves, server };
}

function onOlderServer(name: string, open: () => Promise<[Company, LeftForm]>) {
  defineFlow(`Older server, ${name}: Save sends nothing that it refuses`, () =>
    onTheMadeUpDate(async () => {
      const [company, form] = await open();
      if (!form.save) {
        return;
      }
      const { refused, saves, server } = olderServer();
      const { page } = await openForm(company, { ...form, server });
      try {
        await workIn(form);
        saves.length = 0;
        await pressSave(page, form.save);
        await appears(`What ${form.save} sends`, () => saves[0]);
        await onceStill(page.backend.idle, () => [nameOf(document.body)]);
      } finally {
        page.close();
      }
      if (refused.size > 0) {
        throw new Error([...refused.values()].join("\n"));
      }
    })
  );
}
const office = async () => {
  const company = await openCompany();
  company.goOn();
  return company;
};

/** Its page asks the site and not Convex: src/app/api/portal keeps both together. */
const THROUGH_THE_SITE = "paymentLinks/PaymentLinkForm.tsx";

for (const [file, formIn] of Object.entries(FORMS)) {
  if (file === THROUGH_THE_SITE) {
    continue;
  }
  onOlderServer(file, async () => {
    const company = await office();
    return [company, formIn(company.ids)];
  });
}
for (const [file, formIn] of Object.entries({ ...MODAL_FORMS, ...MORE_PANELS, ...SAVED_RECORDS })) {
  onOlderServer(file, async () => {
    const company = await office();
    return [company, formIn(company)];
  });
}
for (const [file, formIn] of Object.entries({ ...OPERATIONS_FORMS, ...MORE_OPERATIONS_PANELS })) {
  onOlderServer(file, async () => {
    const company = await openOperationsCompany();
    return [company, formIn(company)];
  });
}

/** On the server of this release nobody asks for the mark, and no fault of that question costs a change. */
function inDoubt(name: string, open: () => Promise<[Company, LeftForm]>) {
  defineFlow(`Right server whose mark fails, ${name}: the second of two staff is still told`, () =>
    onTheMadeUpDate(async () => {
      const [company, form] = await open();
      let asked = 0;
      const server = (client: ConvexReactClient) => {
        const { query } = fromAny<Ways, ConvexReactClient>(client);
        Object.assign(client, {
          query: (reference: Parameters<Call>[0], args?: Args) => {
            if (getFunctionName(reference) !== MARK) {
              return query(reference, args);
            }
            asked += 1;
            return hidden();
          },
        });
      };
      const faults = await twoStaffSave(
        company,
        { ...form, server },
        { isCutOff: true, isFinal: false }
      );
      if (faults.length > 0 || asked > 0) {
        throw new Error([...faults, `The mark was asked for ${asked} times`].join("\n"));
      }
    })
  );
}
inDoubt("an owner", async () => {
  const company = await office();
  return [company, MODAL_FORMS.assignOperationsOwner()];
});
inDoubt("the times of a check-in", async () => {
  const company = await office();
  return [company, FORMS["workspace/officeCheckIn/TeamRecordDialogs.tsx"]()];
});
inDoubt("several people", async () => {
  const company = await openOperationsCompany();
  return [company, MORE_OPERATIONS_PANELS["operations/people/PeoplePanels.tsx"](company)];
});
