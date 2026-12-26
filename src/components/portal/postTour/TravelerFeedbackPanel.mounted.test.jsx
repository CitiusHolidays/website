import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/post-tour-feedback",
});
const NO_COMMENTS = {
  food: "",
  hotel: "",
  improvements: "",
  itinerary: "",
  overall: "",
  whatWentWell: "",
};
const response = (id, respondentName, source) => ({
  comments: { ...NO_COMMENTS, overall: `Comment of ${id}` },
  createdAt: Date.parse("2026-12-14T06:00:00Z"),
  id,
  job: {
    clientName: "Synthetic client",
    destination: "Kochi",
    jobCardId: "job-1",
    jobCode: "JC-1",
    travelEndDate: "",
    travelStartDate: "",
  },
  photos: [],
  respondentName,
  source,
});
const LONG = "The coaches left on time.\n".repeat(75).trim();
const unsigned = response("unsigned", "", undefined);
const responses = [
  {
    ...response("named", "Asha Rao", "app"),
    photos: [{ category: "food", fileName: "lawn.jpg", id: "photo-1" }],
  },
  response("erased", "", "app"),
  { ...unsigned, comments: { ...unsigned.comments, overall: LONG } },
];

mock.module("@convex/_generated/api", () => ({
  api: {
    crm: {
      travelerFeedback: { getRequestAccess: "access", listResponses: "responses" },
      travelerFeedbackActions: {},
    },
  },
}));
mock.module("convex/react", () => ({
  useAction: () => () => null,
  useMutation: () => () => null,
  usePaginatedQuery: () => ({
    loadMore: () => undefined,
    results: responses,
    status: "Exhausted",
  }),
  useQuery: () => undefined,
}));

let root;
beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const name of ["window", "document", "HTMLElement", "Element", "Node", "navigator"]) {
    globalThis[name] = dom.window[name] ?? dom.window;
  }
  const { createRoot } = await import("react-dom/client");
  const { TravelerFeedbackPanel } = await import("./TravelerFeedbackPanel");
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(<TravelerFeedbackPanel job={null} />));
});
afterAll(async () => {
  await act(async () => root.unmount());
  mock.restore();
  dom.window.close();
});

test("Each answer says where it came from, whole, with its photos, and whose sender was removed", () => {
  const cards = [...document.querySelectorAll("article")].map((card) => [
    card.querySelector("h4").textContent,
    card.querySelector("h4 + p").textContent.split(" · ")[0],
    card.querySelector("h5 + p").textContent,
  ]);
  expect(cards).toEqual([
    ["Asha Rao", "From the app", "Comment of named"],
    ["Name removed", "From the app", "Comment of erased"],
    ["Traveller", "From a feedback link", LONG],
  ]);
  const photos = [...document.querySelectorAll("article img")].map(({ alt }) => alt);
  expect(photos).toEqual(["Food and restaurants: lawn.jpg"]);
});
