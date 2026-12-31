import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/travellers",
});
const OLD = "+919999900001";
const NEWER = "+919888800001";
const NONE = {
  canRecord: true,
  channel: "whatsapp",
  given: null,
  isMinor: false,
  phone: OLD,
  phoneEnding: "0001",
  problem: null,
  state: "none",
};
const calls = [];
let agreement;
/** What the section gives its form now. The form keeps the values it was opened with. */
let edit;

mock.module("@convex/_generated/api", () => ({
  api: {
    customerPhoneAgreements: {
      getForTraveller: "getForTraveller",
      recordForTraveller: "recordForTraveller",
      withdrawForTraveller: "withdrawForTraveller",
    },
  },
}));
mock.module("@/lib/portal/trackedConvexSubscriptions", () => ({
  useTrackedQuery: () => agreement,
}));
mock.module("../record/RecordSection", () => ({
  RecordSection: (props) => {
    ({ edit } = props);
    return null;
  },
}));
mock.module("convex/react", () => ({
  useMutation: (name) => (args) => {
    calls.push({ args, name });
    return Promise.reject(new Error("The number changed"));
  },
}));

let createRoot;
let PhoneMessagesSection;
beforeAll(async () => {
  for (const name of [
    "document",
    "Element",
    "Event",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLSelectElement",
    "MouseEvent",
    "Node",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.window = dom.window;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  ({ createRoot } = await import("react-dom/client"));
  ({ PhoneMessagesSection } = await import("./PhoneMessagesSection"));
});
beforeEach(() => {
  calls.length = 0;
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

// Found by review: an open form was saved for the number that had replaced the one it was opened for.
test.each([
  ["a yes", NONE, "recordForTraveller"],
  [
    "a stop",
    { ...NONE, given: { at: 1, place: "staff_email", recordedByName: "Asha" }, state: "agreed" },
    "withdrawForTraveller",
  ],
])("%s goes with the number its form was opened for", async (_, shown, name) => {
  const root = createRoot(document.createElement("div"));
  const render = (next) => {
    agreement = next;
    return act(() =>
      root.render(
        <PhoneMessagesSection fullName="Meera Nair" id="t-1" toast={{ success: () => undefined }} />
      )
    );
  };
  await render(shown);
  const opened = edit.values;
  await render({ ...shown, phone: NEWER });
  const said = { day: "2026-12-30", how: "phone_call", time: "10:00", who: "traveller" };
  expect(await edit.save(said, opened)).toMatchObject({ ok: false });
  expect(calls).toMatchObject([{ args: { phone: OLD, travellerId: "t-1" }, name }]);
  await act(() => root.unmount());
});
