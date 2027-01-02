import type { Company } from "@convex/everyFunction/company.fixture";
import { readEverything } from "@convex/everyFunction/ledger.fixture";
import { fromAny } from "@total-typescript/shoehorn";
import type { FunctionReference } from "convex/server";
import type { Value } from "convex/values";
import { nameOf } from "./flowAppPage";
import { connectFlowBackend, FlowConnections } from "./flowBackend";
import {
  answerButton,
  heldIn,
  type LeftForm,
  openForm,
  placeOfForm,
  question,
  TYPED,
  workIn,
} from "./leaveForm";
import { watchSight } from "./messageInSight";
import { comes, settle } from "./pageClock";
import { onceStill } from "./stillness";

/**
 * Two staff have the same record open in the same panel. Bina saves first. Then Asha, whose panel is
 * older, presses Save with other words in the same fields: she has to be told, nothing of Bina's or of
 * hers may be gone, and her next press saves.
 */
interface SentCall {
  args: Record<string, Value>;
  kind: "action" | "mutation";
  reference: FunctionReference<"action" | "mutation">;
}

type Send = (reference: SentCall["reference"], args: SentCall["args"]) => Promise<Value>;

/** What follows by itself, or tells what was. */
const NOT_THE_RECORD =
  /^(?:crm|notification|queryCommercial|proposalAttachmentSummary|invoiceOutstanding|portalNavigation|operationalEffect|activityLogs|e2e|phone|userPresence)|Audit|RateLimits$|CountMarks$|FillRequests$/;
const ABOUT_A_COLLEAGUE = /(?:Someone else|Somebody else|A colleague) .*/;
/** What the form says went wrong, or what it says of a colleague. */
const told = () =>
  [...placeOfForm().querySelectorAll('[role="alert"]')].map(nameOf).filter(Boolean).join(" ") ||
  (ABOUT_A_COLLEAGUE.exec(nameOf(placeOfForm()))?.[0] ?? "");

/** As it is stored: what is encrypted reads differently after each save, and so shows that one came. */
async function recordsOf(company: Company) {
  const { before } = await readEverything(company);
  return [...before]
    .filter(([table]) => !NOT_THE_RECORD.test(table))
    .flatMap(([table, rows]) => [...rows.values()].map((row) => `${table} ${JSON.stringify(row)}`));
}
const differing = (one: readonly string[], other: readonly string[]) => {
  const known = new Set(other);
  return one.filter((row) => !known.has(row));
};

const NAMED = /“([^”]+)” is now/g;
/** What stands beside a name and is not part of it: a star, "optional", or a unit in brackets. */
const SPOKEN = /\*|, optional|\([^)]*\)\s*$/gi;
const spoken = (words: string) =>
  words.replace(SPOKEN, "").replace(/\s+/g, " ").trim().toLowerCase();

const textsOf = (form: Element, selector: string, attribute?: string) =>
  [...form.querySelectorAll(selector)].map(
    (part) => (attribute ? part.getAttribute(attribute) : part.textContent) ?? ""
  );
/** What a form calls its fields. */
export const fieldNames = (form: Element = placeOfForm()) =>
  new Set(
    [
      ...textsOf(form, "label, legend, h3, dt, th"),
      ...textsOf(form, "[data-field-label]", "data-field-label"),
      ...textsOf(form, "[aria-label]", "aria-label"),
    ].map(spoken)
  );

/** "Surname and given names" are two fields, and "Note" can be "Note for Asha". */
const isField = (name: string, names: ReadonlySet<string>) =>
  names.has(name) ||
  name.split(" and ").every((part) => names.has(part)) ||
  [...names].some((each) => each.startsWith(`${name} for `));

/** A clash names each field as the form does, or the person looks for one that is not there. */
export const misnamed = (words: string, names = fieldNames()) =>
  [...words.matchAll(NAMED)].flatMap(([, name]) =>
    isField(spoken(name), names) ? [] : [`The clash names “${name}”, which this form does not have`]
  );

type Opened = Awaited<ReturnType<typeof openForm>>["page"];

/** Presses Save, and says yes when it asks whether to go on. */
export async function pressSave(page: Opened, save: string) {
  const button = await page.button(save);
  // A list has the focus back a moment after something was chosen in it.
  await settle();
  button.focus();
  button.click();
  await settle();
  if (question()) {
    answerButton("submit")?.click();
  }
}

/** What the form sends for Bina, without sending it. */
async function savedByBina(company: Company, form: LeftForm, save: string): Promise<SentCall> {
  const { page } = await openForm(company, form);
  const answer = Promise.withResolvers<never>();
  answer.promise.catch(() => undefined);
  try {
    await workIn(form, true);
    let sent: SentCall | undefined;
    const note =
      (kind: SentCall["kind"]) =>
      (reference: SentCall["reference"], args: Record<string, Value> = {}) => {
        sent ??= { args, kind, reference };
        return answer.promise;
      };
    Object.assign(page.backend.client, { action: note("action"), mutation: note("mutation") });
    await pressSave(page, save);
    const call = await comes(() => sent);
    if (!call) {
      throw new Error(
        `Bina's Save sends nothing. On screen: ${nameOf(placeOfForm()).slice(0, 900)}`
      );
    }
    return call;
  } finally {
    page.close();
    // The page is gone, and what it still does ends: the app asks before the window closes until then.
    answer.reject(new Error("Kept back, and not sent"));
    await settle();
  }
}

/**
 * What went wrong, line by line. `isCutOff`: Asha hears of Bina's save only when she saves. `isFinal`:
 * what Bina saved ends it, so Asha's form may close by itself and her second press has nothing to save.
 */
export async function twoStaffSave(
  company: Company,
  form: LeftForm,
  { isCutOff, isFinal }: { isCutOff: boolean; isFinal: boolean }
) {
  const faults: string[] = [];
  const { save = "Save" } = form;
  const { args, kind, reference } = await savedByBina(company, form, save);
  const connections = new FlowConnections();
  const { page } = await openForm(company, form, connections);
  const look = () => [nameOf(document.body)];
  try {
    await workIn(form);
    const typed = heldIn(placeOfForm());
    if (isCutOff) {
      page.backend.pause();
    }
    const bina = connectFlowBackend(company.as(form.who), { connections });
    await fromAny<Record<typeof kind, Send>, typeof bina.client>(bina.client)
      [kind](reference, args)
      .catch((caught) => {
        throw new Error(`Bina's save is refused: ${JSON.stringify(bina.failures)}`, {
          cause: caught,
        });
      });
    bina.close();
    await onceStill(page.backend.idle, look);
    if (heldIn(placeOfForm()) !== typed) {
      return isFinal ? faults : [...faults, "Bina's save took away what Asha had typed"];
    }
    const before = told();
    const theirs = await recordsOf(company);
    const outOfSight = watchSight();
    // A form that heard of it already says so, and may offer something else than Save until then.
    const isPressed = !(form.goOn && ABOUT_A_COLLEAGUE.test(before));
    if (isPressed) {
      await pressSave(page, save);
    }
    await onceStill(page.backend.idle, look);
    const after = await recordsOf(company);
    const words = told();
    const written = differing(after, theirs);
    if (written.length > 0) {
      faults.push(`Asha's first Save went over Bina's: ${written.join(" | ").slice(0, 600)}`);
      return faults;
    }
    if (!words) {
      faults.push(`Asha is not told. On screen: ${nameOf(placeOfForm()).slice(0, 300)}`);
    }
    faults.push(...misnamed(words));
    if (isPressed && outOfSight()) {
      faults.push(outOfSight());
    }
    if (isFinal) {
      return faults;
    }
    if (heldIn(placeOfForm()) !== typed) {
      faults.push("After she was told, what Asha typed is gone");
      return faults;
    }
    if (isCutOff) {
      await page.backend.resume();
      await onceStill(page.backend.idle, look);
    }
    if (form.goOn) {
      await page.click(form.goOn);
      await onceStill(page.backend.idle, look);
    }
    await pressSave(page, save);
    await onceStill(page.backend.idle, look);
    await comes(() => !(told() && told() === words));
    if (differing(await recordsOf(company), theirs).length === 0) {
      faults.push(`Asha's second Save saves nothing: ${told() || "nothing is said"}`);
    }
    return faults;
  } finally {
    page.close();
  }
}

/** The fields that take words, as they stand on the screen now. */
const fieldsOf = (form: LeftForm) =>
  [...placeOfForm().querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(TYPED)].filter(
    (field) =>
      nameOf(field.labels?.[0] ?? field) &&
      !(field.disabled || field.readOnly || NOT_WORDS.has(field.type)) &&
      // Both take the same day, so a date that stays says nothing.
      field.placeholder !== "DD/MM/YYYY" &&
      !Object.keys(form.typed ?? {}).some((own) =>
        nameOf(field.labels?.[0] ?? field).startsWith(own)
      )
  );
const NOT_WORDS = new Set(["checkbox", "date", "file", "hidden", "radio"]);
const ADDS_A_LINE = /^(?:Add (?:address|another|line)|Another )/;

/**
 * Asha only looks, and Bina saves. What Asha does in the form from then on has to show: what she types,
 * and a line that she adds. Her Save then stores it, at the first press or once she was told.
 */
export async function workAfterBina(company: Company, form: LeftForm) {
  const faults: string[] = [];
  const { save = "Save" } = form;
  const { args, kind, reference } = await savedByBina(company, form, save);
  const connections = new FlowConnections();
  const { page } = await openForm(company, form, connections);
  const still = () => onceStill(page.backend.idle, () => [nameOf(document.body)]);
  try {
    const bina = connectFlowBackend(company.as(form.who), { connections });
    await fromAny<Record<typeof kind, Send>, typeof bina.client>(bina.client)[kind](
      reference,
      args
    );
    bina.close();
    await still();
    const theirs = await recordsOf(company);
    const addLine = [...placeOfForm().querySelectorAll<HTMLElement>("button")].find((button) =>
      ADDS_A_LINE.test(nameOf(button))
    );
    const lines = fieldsOf(form).length;
    addLine?.click();
    await still();
    if (addLine && fieldsOf(form).length <= lines) {
      faults.push(`${nameOf(addLine)} adds no line`);
    }
    const before = fieldsOf(form).map((field) => field.value);
    await workIn(form);
    await still();
    for (const [index, field] of fieldsOf(form).entries()) {
      if (field.value === before[index]) {
        faults.push(`${nameOf(field.labels?.[0] ?? field)}: what Asha types does not show`);
      }
    }
    await pressSave(page, save);
    await still();
    if (told()) {
      if (form.goOn) {
        await page.click(form.goOn);
        await still();
      }
      await pressSave(page, save);
      await still();
    }
    if (differing(await recordsOf(company), theirs).length === 0) {
      faults.push(`Asha's Save saves nothing: ${told() || "nothing is said"}`);
    }
    return faults;
  } finally {
    page.close();
  }
}
