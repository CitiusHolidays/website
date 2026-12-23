import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { RecordValues } from "@/components/portal/record/recordSave";
import type { NamedProblems } from "@/lib/portal/fieldProblems";
import type { RowField } from "./RowForm";

export type Contact = FunctionReturnType<typeof api.crm.tripContacts.list>[number];

/** What a contact is saved as, once the text is out of the form. */
export type ContactWords = Pick<Contact, "name" | "phone" | "role">;

const WORDS: RowField[] = [
  { label: "Name", name: "name", required: true },
  { label: "Phone number", name: "phone", required: true, type: "tel" },
  {
    help: "For example: Local agent, Srinagar",
    label: "What they help with",
    name: "role",
    required: true,
  },
];

export const CONTACT_FIELDS: readonly RowField[] = WORDS;

/** Tour managers always see a contact, so there is no choice that hides it from everyone. */
export const NEW_CONTACT_FIELDS: readonly RowField[] = [
  ...WORDS,
  {
    label: "Who sees it",
    name: "sees",
    options: [
      { label: "Travellers and tour managers", value: "travellers" },
      { label: "Tour managers only", value: "managers" },
    ],
  },
];

export const NEW_CONTACT: RecordValues = { name: "", phone: "", role: "", sees: "travellers" };

export const contactValues = ({ name, phone, role }: Contact): RecordValues => ({
  name,
  phone,
  role,
});

const REQUIRED = {
  name: "Enter a name",
  phone: "Enter a phone number",
  role: "Say what they help with",
};

const PHONE = /^\+?[\d\s()/-]*$/;
const NOT_DIGITS = /\D/g;

/** The server's own rule for a number to call, and its words. Three digits is enough: 112 is one. */
function phoneProblem(raw = "") {
  const phone = raw.trim();
  return !phone || (PHONE.test(phone) && phone.replace(NOT_DIGITS, "").length >= 3)
    ? ""
    : "Enter one phone number, digits only, with the country code if it has one";
}

/** What each field still needs, in the words shown under it. */
export const contactProblems = (values: RecordValues): NamedProblems => ({
  phone: phoneProblem(values.phone),
  ...Object.fromEntries(Object.entries(REQUIRED).filter(([name]) => !values[name]?.trim())),
});

/** The server names the field it refuses; the message then stands under that field. */
export function contactFieldOf(message: string): string | null {
  if (message.includes("phone number")) {
    return "phone";
  }
  if (message.startsWith("The name")) {
    return "name";
  }
  return message.startsWith("What they help with") ? "role" : null;
}
