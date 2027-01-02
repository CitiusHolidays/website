import type { Company } from "@convex/everyFunction/company.fixture";
import { openCompany } from "@convex/everyFunction/company.fixture";
import { onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import released from "@convex/everyFunction/releasedArguments.json";
import { fromAny } from "@total-typescript/shoehorn";
import type { ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import type { Value } from "convex/values";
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
import { pressSave } from "./twoStaffForm";

/**
 * When the release before this one is put back, a page of this one that is still open goes on saving.
 * Every form is filled in and saved against a server that has no `comparesSaves`, and sends
 * nothing that the live release would refuse the call for (`releasedArguments.json`).
 */
type Args = Record<string, Value>;
type Call = (reference: FunctionReference<"action" | "mutation">, args?: Args) => Promise<Value>;
const KNOWN = new Map(Object.entries(released.takes));
/** The fields that each command of the live release compares, as far as a form here sends them. */
const SEEN = new Map<string, string>(Object.entries(released.sees));
const MARK = "crm/staff:comparesSaves";

function olderServer() {
  const saves: string[] = [];
  const refused: string[] = [];
  const noted =
    (send: Call): Call =>
    (reference, args = {}) => {
      const name = getFunctionName(reference);
      saves.push(name);
      const takes = new Set(KNOWN.get(name)?.split(" "));
      const unknown = Object.keys(args).filter((each) => !takes.has(each));
      if (unknown.length > 0) {
        refused.push(`${name} refuses ${unknown.join(", ")}`);
      }
      const compared = new Set(SEEN.get(name)?.split(" "));
      const unseen = Object.keys(args.seen ?? {}).filter((each) => !compared.has(each));
      if (takes.has("seen") && unseen.length > 0) {
        refused.push(
          `${name} compares no ${unseen.join(", ")}: name it in ADDED_SEEN, or in "sees" of releasedArguments.json when the live release does`
        );
      }
      return send(reference, args);
    };
  const server = (client: ConvexReactClient) => {
    const { action, mutation, query } = fromAny<
      Record<"action" | "mutation" | "query", Call>,
      ConvexReactClient
    >(client);
    Object.assign(client, {
      action: noted(action),
      mutation: noted(mutation),
      query: (reference: Parameters<Call>[0], args?: Args) =>
        getFunctionName(reference) === MARK
          ? Promise.reject(new Error("Could not find public function"))
          : query(reference, args),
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
      if (refused.length > 0) {
        throw new Error(refused.join("\n"));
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
