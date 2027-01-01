import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RELEASE, REPORT } from "@convex/everyFunction/calls.fixture";
import type { Company } from "@convex/everyFunction/company.fixture";
import { currentMoment, onTheMadeUpDate } from "@convex/everyFunction/moment.fixture";
import { fromAny } from "@total-typescript/shoehorn";
import { MotionGlobalConfig } from "motion/react";
import { expect } from "vitest";
import {
  type AppPage,
  appears,
  chooseFrom,
  front,
  holdWrites,
  nameOf,
  openAppPage,
  sharedCompany,
} from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { operationsPage } from "./operationsPage";

/**
 * What staff press outside a form of its own: that it does what it says, says when it could not, and
 * waits while it is busy. Each of these once passed every test while it was broken on purpose.
 */
const TAKE_UP = /Resume|Recover/;
const ALL_OF_THEM = /^(?:Show|View) all/;
type Opened = Awaited<ReturnType<typeof openAppPage>>;

const settings = () => import("@/app/portal/settings/page");
const office = () => import("@/app/portal/office-check-in/page");
const queries = () => import("@/app/portal/queries/page");
const feedback = () => import("@/app/portal/post-tour-feedback/page");

function onPage(
  name: string,
  page: (company: Company) => AppPage,
  work: (opened: Opened, company: Company) => Promise<void>
) {
  defineFlow(name, () =>
    onTheMadeUpDate(async () => {
      const company = await sharedCompany();
      const opened = await openAppPage(company, page(company));
      try {
        await work(opened, company);
      } catch (caught) {
        throw new Error(`${caught}\nBehind it: ${JSON.stringify(opened.backend.failures)}`, {
          cause: caught,
        });
      } finally {
        opened.close();
      }
    })
  );
}

const says = (words: string) => () => nameOf(front()).includes(words) || undefined;
const shows = (words: string) => appears(`"${words}"`, says(words));
const isGone = (words: string) =>
  appears(`"${words}" going away`, () => (says(words)() ? undefined : true));
const dialogCloses = () =>
  appears(
    "The dialog closing",
    () => document.querySelector('[role="dialog"]') === null || undefined
  );
const field = (label: string) =>
  appears(`The field ${label}`, () =>
    [...front().querySelectorAll<HTMLInputElement>("input, textarea, select")].find((each) =>
      [each.getAttribute("aria-label"), ...[...(each.labels ?? [])].map(nameOf)].some((name) =>
        name?.startsWith(label)
      )
    )
  );
async function type(label: string, words: string) {
  const found = await field(label);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(found), "value")?.set?.call(found, words);
  found.dispatchEvent(
    new Event(found.tagName === "SELECT" ? "change" : "input", { bubbles: true })
  );
}
const tick = (label: string) =>
  appears(`The box ${label}`, () =>
    [...document.querySelectorAll<HTMLElement>('[role="checkbox"]')].find((each) =>
      nameOf(each).startsWith(label)
    )
  ).then((box) => box.click());
const alertSays = () =>
  appears("What went wrong", () =>
    [...front().querySelectorAll('[role="alert"]')].map(nameOf).find((words) => words !== "")
  );

const canPress = (name: string) =>
  [...front().querySelectorAll("button")].some((each) => nameOf(each) === name && !each.disabled);

const profile = ({ ids }: Company): AppPage =>
  operationsPage("managers", "Admin", `manager.profile.${ids.externalProfileId}`);

onPage(
  "Staff press: an assignment that is refused is said, and can be tried again",
  profile,
  async (opened) => {
    await chooseFrom("Assign to a Job Card", "JC/SA/001");
    await chooseFrom("Travel in series", "B02");
    const { letGo } = holdWrites(opened.backend, new Error("The made-up backend refuses"));
    await opened.click("Add assignment");
    expect(await alertSays()).toContain("could not be added");
    await appears("The button again", () => canPress("Add assignment") || undefined);
    letGo();
  }
);

const access = ({ as, ids }: Company, enabled: boolean) =>
  as("Admin").mutation(api.crm.externalTourManagerProfiles.setAppAccess, {
    enabled,
    profileId: ids.externalProfileId,
  });

defineFlow("Staff press: an outside tour manager without access is said to have none", () =>
  onTheMadeUpDate(async () => {
    const company = await sharedCompany();
    await access(company, false);
    const { close } = await openAppPage(company, profile(company));
    try {
      await shows("Access was turned off; their assignments are kept and they cannot sign in.");
    } finally {
      close();
      await access(company, true);
    }
  })
);

onPage(
  "Staff press: one feedback link after another can be made",
  ({ ids }) => ({
    address: `/portal/post-tour-feedback?jobCardId=${ids.jobCardId}`,
    page: feedback,
    who: "Operations",
  }),
  async ({ click }) => {
    await click("Traveller feedback");
    await click("Create feedback link");
    await shows("Link created.");
    const first = await field("Feedback link").catch(() => null);
    await click("Create feedback link");
    await appears("The button again", () => canPress("Create feedback link") || undefined);
    expect(first === null || first.isConnected).toBe(true);
  }
);

const spareReport = ({ ids }: Company): AppPage => ({
  address: `/portal/post-tour-feedback?jobCardId=${ids.spareJobCardId}&view=report`,
  page: feedback,
  who: "Operations Head",
});

onPage(
  "Staff press: a new tour report is saved twice as one draft, then submitted",
  spareReport,
  async (opened, company) => {
    const reports = () =>
      company.t.run(async ({ db }) =>
        (await db.query("postTourReports").collect()).filter(
          ({ jobCardId }) => String(jobCardId) === String(company.ids.spareJobCardId)
        )
      );
    await field("Client / Company");
    await opened.click("Save draft");
    await shows("Draft saved.");
    await type("Tour Manager", "Somebody Else");
    await isGone("Draft saved.");
    await opened.click("Save draft");
    await shows("Draft saved.");
    const [draft, ...others] = await reports();
    expect(others).toEqual([]);
    expect(draft).toMatchObject({ revision: 2, status: "draft" });
    expect(draft.content.tour.tourManager).toBe("Somebody Else");

    opened.close();
    await company.t.run(({ db }) => db.patch("postTourReports", draft._id, { content: REPORT }));
    const again = await openAppPage(company, spareReport(company));
    try {
      await field("Client / Company");
      await again.click("Submit report");
      await appears("The submitted report", () => (canPress("Submit report") ? undefined : true));
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect((await reports()).map(({ status }) => status)).toEqual(["submitted"]);
    } finally {
      again.close();
    }
  }
);

const adminSettings = () => ({ address: "/portal/settings", page: settings, who: "Admin" });

onPage(
  "Staff press: the list of live controls can be cut down to the paused ones",
  adminSettings,
  async ({ click }) => {
    await click("Live controls");
    await shows("Infrastructure");
    await type("Filter feature controls", "paused");
    await isGone("Infrastructure");
  }
);

onPage(
  "Staff press: a check run that stopped halfway is taken up once",
  adminSettings,
  async (opened, company) => {
    await company.t.run(({ db }) =>
      db.insert("productionTestRuns", {
        actorId: "https://auth.citius.test|Admin",
        actorName: "Admin",
        commandId: "stopped-halfway",
        recipeIds: ["sacred_bharat_publication"],
        startedAt: currentMoment() - 60_000,
        status: "running",
        targetDeployment: RELEASE.expectedTargetDeployment,
        targetEnvironment: RELEASE.expectedTargetEnvironment,
        targetRevision: RELEASE.expectedTargetRevision,
      })
    );
    await opened.click("Live controls");
    await opened.click("Test Lab");
    const { letGo } = holdWrites(opened.backend);
    const name = await appears("The way to take it up", () =>
      [...front().querySelectorAll("button")].map(nameOf).find((each) => TAKE_UP.test(each))
    );
    await opened.click(name);
    await appears("It is busy", () => (canPress(name) ? undefined : true));
    letGo();
  }
);

onPage(
  "Staff press: a page chosen under an open list in the phone's menu closes the menu",
  () => ({ address: "/portal/queries", page: queries, who: "Sales" }),
  async ({ click }) => {
    const { matchMedia } = window;
    // A phone: no rule about a wide window holds.
    window.matchMedia = (rule) => Object.assign(matchMedia.call(window, rule), { matches: false });
    const menu = await appears("The phone's menu", () =>
      [...document.querySelectorAll<HTMLElement>('nav[aria-label="Main pages"] button')].at(-1)
    );
    menu.click();
    await appears("The menu", () => document.querySelector('[role="dialog"]') ?? undefined);
    await click("Show latest All Sales Queries");
    const all = await appears("The way to them all", () =>
      [...front().querySelectorAll("a")].find((each) => ALL_OF_THEM.test(nameOf(each)))
    );
    all.click();
    await dialogCloses();
    window.matchMedia = matchMedia;
  }
);

const setup = () => ({ address: "/portal/office-check-in", page: office, who: "Admin" });

onPage(
  "Staff press: an office whose code is taken is refused in words",
  setup,
  async ({ click }) => {
    await click("Office setup");
    await click("Add office");
    await type("Name", "Pune West");
    await type("Short code", "PUNE");
    await click("Add office");
    expect(await alertSays()).not.toBe("");
    await shows("Add an office");
  }
);

onPage(
  "Staff press: the staff of an office are saved and the window closes",
  setup,
  async ({ click }, company) => {
    await click("Office setup");
    const staff = await appears("The staff of the office", () =>
      [...document.querySelectorAll<HTMLElement>("button")].find((each) =>
        nameOf(each).startsWith("Staff (")
      )
    );
    staff.click();
    (await field("HR")).click();
    await click("Save changes");
    await dialogCloses();
    const officeId = await company.t.run(
      async ({ db }) =>
        (await db.query("staffUsers").collect()).find(({ name }) => name === "HR")?.officeId
    );
    expect(String(officeId)).toBe(String(company.ids.officeId));
  }
);

onPage(
  "Staff press: the calendar goes from a day to a trip and back",
  () => ({ address: "/portal/queries?tab=calendar&month=2026-12", page: queries, who: "Sales" }),
  async ({ click }) => {
    await click("Thursday, 10 December 2026, 6 trips");
    const trip = await appears("A trip", () =>
      [...document.querySelectorAll<HTMLElement>("aside button")].find((each) =>
        nameOf(each).startsWith("Journey Textiles")
      )
    );
    trip.click();
    await click("All trips on 10/12/2026");
    await isGone("All trips on");
    await shows("Thursday 10 December");
  }
);

onPage(
  "Staff press: tickets that are ticked are deleted together, after a question",
  () => ({
    address: "/portal/tickets",
    page: () => import("@/app/portal/tickets/page"),
    who: "Ticketing",
  }),
  async (_opened, company) => {
    const { ids } = company;
    const ticketIds = await company.t.run(async ({ db }) => {
      const pattern = await db.get("tickets", fromAny<Id<"tickets">, string>(ids.ticketId));
      if (!pattern) {
        throw new Error("The ticket is gone");
      }
      const { _creationTime, _id, ...ticket } = pattern;
      return [
        await db.insert("tickets", { ...ticket, ticketNumber: "T-71" }),
        await db.insert("tickets", { ...ticket, ticketNumber: "T-72" }),
      ];
    });
    for (const number of ["T-71", "T-72"]) {
      // biome-ignore lint/performance/noAwaitInLoops: one tick after another
      await tick(`Select Asha Rao, ${number}`);
    }
    await shows("2 tickets selected");
    // The space bar held down. The clock stands still here, so the time it takes is skipped.
    MotionGlobalConfig.skipAnimations = true;
    const left = async () =>
      (
        await company.t.run(({ db }) => Promise.all(ticketIds.map((id) => db.get("tickets", id))))
      ).filter(Boolean);
    const hold = (name: string, within: ParentNode) =>
      [...within.querySelectorAll("button")]
        .find((each) => nameOf(each).startsWith(name))
        ?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: " " }));
    hold("Hold to delete selected", document);
    const question = await appears(
      "The question",
      () => document.querySelector('[role="alertdialog"]') ?? undefined
    );
    expect(nameOf(question)).toContain("Delete 2 selected tickets? This cannot be undone.");
    expect(await left()).toHaveLength(2);
    hold("Hold to delete", question);
    let still = await left();
    for (let turn = 0; turn < 160 && still.length > 0; turn += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: a held button takes its time
      await new Promise((resolve) => setTimeout(resolve, 25));
      still = await left();
    }
    MotionGlobalConfig.skipAnimations = false;
    expect(still).toEqual([]);
  }
);

onPage(
  "Staff press: a half-written destination page holds the browser before it leaves",
  ({ ids }) => ({
    address: `/portal/destination-pages/${ids.guideId}`,
    page: async () => {
      const { default: Editor } = await import(
        "@/components/portal/destinations/DestinationPageWorkspace"
      );
      return { default: () => <Editor guideId={String(ids.guideId)} /> };
    },
    who: "Admin",
  }),
  async () => {
    await appears("The page to write", () => front().querySelector("textarea") ?? undefined);
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    const box = front().querySelector("textarea");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(box, "Half");
    box?.dispatchEvent(new Event("input", { bubbles: true }));
    // Drawn, and not yet saved: that comes with the first pause in the typing.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(leave()).toBe(true);
  }
);

onPage(
  "Staff press: a group without a plan of its own is said to use the trip's",
  ({ ids }) => ({
    address: `/portal/job-cards/${ids.jobCardId}?tab=app`,
    page: () => import("@/app/portal/job-cards/[jobCardId]/page"),
    params: { jobCardId: String(ids.jobCardId) },
    who: "Operations",
  }),
  async ({ button }) => {
    await button("B01Uses the trip's plan");
    await button("B02Uses the trip's plan");
  }
);
