import { expect, test } from "bun:test";
import { publicFiles } from "../../test-helpers/publicFiles";

const FIELD = /<(?:input|select|textarea|Input|Select|Textarea|Checkbox|Switch)\b(?:=>|[^>])*>/g;
const VALUE = /\s(?:value|checked)=\{/;
const BROWSER_HOLDS_IT = /\sdefault(?:Value|Checked)\b/;
/** A field whose value React holds. What is typed before React starts is lost to the form behind it. */
const holdsAField = (source: string) =>
  (source.match(FIELD) ?? []).some((field) => VALUE.test(field) && !BROWSER_HOLDS_IT.test(field));
const FORM = /<form\b(?:=>|[^>])*>/g;
const HANDS_OVER = /\buseEarlyInput\(/;

/** Fields the server never draws: nobody can type in them before the scripts are there. */
const DRAWN_LATER = {
  "app/(auth)/auth/forgot-password/page.client.js": "reads the address first, in the browser",
  "app/(auth)/auth/reset-password/page.client.js": "reads the address first, in the browser",
  "components/account/AccountDeletionSection.tsx": "opens with a press",
  "components/account/AccountUi.js": "the account is read in the browser",
  "components/account/PhoneMessagesChoice.tsx": "the account is read in the browser",
  "components/eventPhotoBooth/EventPhotoBooth.tsx": "the booth is read in the browser",
  "components/sacredBharat/passport/LeaderboardLive.tsx": "a late part",
  "components/sacredBharat/passport/PlaceRow.tsx": "opens with a press",
  "components/travelerFeedback/TravelerFeedbackForm.tsx": "its key is in the address's hash",
  "components/ui/application-field.tsx": "the field itself, its form decides",
  "components/ui/ChatbotComposer.js": "a late part",
  "components/ui/ConciergeContactHandoff.js": "opens with a press",
};

const files = publicFiles();
const held = [...files].filter(([, source]) => holdsAField(source));

test("Every public form hears what was typed before its scripts, or is drawn after them", () => {
  const silent = held.filter(([, source]) => !HANDS_OVER.test(source)).map(([file]) => file);
  // A new name here: call `useEarlyInput` in it. List it only when the server's HTML has no such field.
  expect(silent.filter((file) => !(file in DRAWN_LATER))).toEqual([]);
  expect(Object.keys(DRAWN_LATER).filter((file) => !files.has(file))).toEqual([]);
});

test("A form that the server draws does nothing when it is sent before its scripts", () => {
  const forms = held
    .filter(([, source]) => HANDS_OVER.test(source))
    .flatMap(([file, source]) => (source.match(FORM) ?? []).map((form) => ({ file, form })));
  expect(forms.length).toBeGreaterThan(1);
  // Any other method opens the page again with the fields in its address, a password too.
  expect(forms.filter(({ form }) => !form.includes('method="dialog"'))).toEqual([]);
});

test.each([
  ["<input onChange={change} value={name} />", true],
  ["<textarea\n  onChange={(event) => change(event)}\n  value={text}\n/>", true],
  ['<input checked={isOn} type="checkbox" />', true],
  ['<input defaultChecked={first} type="radio" value={place} />', false],
  ['<input onChange={upload} type="file" />', false],
])("The check reads %s", (source, isHeld) => {
  expect(holdsAField(source)).toBe(isHeld);
});
