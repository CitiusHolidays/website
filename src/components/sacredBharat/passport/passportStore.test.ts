import { describe, expect, jest, test } from "bun:test";
import { createPassportStore } from "./passportStore";
import {
  createServer,
  createShelf,
  datesOf,
  openPage,
  openTab,
  plansOf,
  settle,
  shownIn,
  temple,
} from "./testPassport";
import type { WaitingChange } from "./waiting";
import { noticeText } from "./words";

const REFUSAL = /^(?:refused|clear-failed)$/;
const EMPTY = { visits: [], wishlist: [] };

describe("A guest's passport", () => {
  test("Is not shown as empty before we know whether someone is signed in", () => {
    const store = createPassportStore(createShelf());
    expect(store.snapshot().isOpen).toBe(false);
    store.shelfChanged();
    expect(store.snapshot().isOpen).toBe(false);
    store.sessionChanged({ isKnown: true });
    expect(store.snapshot().isOpen).toBe(true);
  });

  test("Comes back after a reload with its dates, and keeps what another tab added", () => {
    const shelf = createShelf();
    const [first, second] = [openTab(shelf), openTab(shelf)];
    first.mark("kedarnath", "2024");
    second.mark("somnath");
    first.plan([temple("udupi")], true);
    first.mark("kedarnath", "2024-05");
    const reloaded = openTab(shelf).snapshot();
    expect(datesOf({ visits: [...reloaded.visits] })).toEqual({
      kedarnath: "2024-05",
      somnath: "",
    });
    expect(plansOf(reloaded.planned)).toEqual(["temple:udupi"]);
  });

  test("Says so when the browser keeps nothing, and still plays", () => {
    const shelf = createShelf();
    shelf.isFull = true;
    const store = openTab(shelf);
    store.mark("kedarnath");
    store.mark("somnath");
    expect(store.snapshot().notice?.kind).toBe("not-kept");
    expect(store.snapshot().visits).toHaveLength(2);
    shelf.isFull = false;
    store.mark("konark");
    expect(store.snapshot().notice).toBeNull();
    expect(shelf.read().visits).toHaveLength(3);
  });
});

describe("An account's passport", () => {
  test("Takes the guest's passport once, and offers another try when that fails", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    store.mark("kedarnath", "2024");
    store.plan([temple("udupi")], true);
    server.refuses = true;
    server.signIn(store, "asha");
    await settle();
    expect(store.snapshot().notice?.kind).toBe("merge-failed");
    expect(store.snapshot().visits).toHaveLength(1);
    expect(shelf.readWaiting("asha")).toHaveLength(1);

    server.refuses = false;
    store.retryMerge();
    await settle();
    expect(store.snapshot().notice?.kind).toBe("merged");
    expect(datesOf(server.saved("asha"))).toEqual({ kedarnath: "2024" });
    expect(shelf.read()).toEqual(EMPTY);
    expect(shelf.readWaiting("asha")).toEqual([]);
    expect(store.snapshot().visits).toHaveLength(1);
  });

  test("Shows a mark at once and takes it back with a message when it is refused", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    server.refuses = true;
    const answer = store.mark("kedarnath");
    expect(store.snapshot().visits).toHaveLength(1);
    expect(await answer).toBe(false);
    expect(store.snapshot()).toMatchObject({ notice: { kind: "refused" }, visits: [] });
    expect(shelf.readWaiting("asha")).toEqual([]);
  });

  test("Keeps a mark the server never answered for the next visit", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    server.isSlow = true;
    store.mark("kedarnath", "2024");
    expect(server.saved("asha").visits).toEqual([]);

    server.isSlow = false;
    server.closePage(store);
    const reloaded = openPage(shelf);
    server.signIn(reloaded, "asha");
    await settle();
    expect(datesOf(server.saved("asha"))).toEqual({ kedarnath: "2024" });
    expect(reloaded.snapshot().visits).toHaveLength(1);
  });

  test("Sends an undo and a new date made offline on the next visit", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    await store.mark("konark");
    await store.mark("somnath", "2020");
    server.isSlow = true;
    store.unmark("konark");
    store.mark("somnath", "2023");
    expect(shownIn(store)).toEqual({ somnath: "2023" });

    server.isSlow = false;
    server.closePage(store);
    const reloaded = openPage(shelf);
    server.signIn(reloaded, "asha");
    expect(shownIn(reloaded)).toEqual({ somnath: "2023" });
    await settle();
    expect(datesOf(server.saved("asha"))).toEqual({ somnath: "2023" });
    expect(shelf.readWaiting("asha")).toEqual([]);
  });

  test("Keeps what is marked before the account opens, for that person", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openPage(shelf);
    store.sessionChanged({ isKnown: true, owner: "asha" });
    store.accountUnreachable();
    await store.mark("kedarnath");
    expect(shownIn(store)).toEqual({ kedarnath: "" });
    expect(store.snapshot()).toMatchObject({ isAccount: false, isGuest: false, isOpen: true });
    expect(shelf.read()).toEqual(EMPTY);

    server.signIn(store, "asha");
    await settle();
    expect(datesOf(server.saved("asha"))).toEqual({ kedarnath: "" });
  });

  test("Is not mistaken for an empty one when the session check fails", () => {
    const store = openPage(createShelf());
    store.sessionChanged({ isKnown: false });
    store.sessionFailed();
    expect(store.snapshot()).toMatchObject({
      isGuest: false,
      isOpen: false,
      isUnreachable: true,
      notice: { kind: "session-unknown" },
    });
    store.sessionChanged({ isKnown: true });
    expect(store.snapshot()).toMatchObject({ isGuest: true, isOpen: true, notice: null });
  });

  test("Still saves a change when the browser keeps nothing", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    server.isSlow = true;
    shelf.isFull = true;
    store.mark("kedarnath");
    expect(shownIn(store)).toEqual({ kedarnath: "" });
    await server.deliver();
    expect(shownIn(store)).toEqual({ kedarnath: "" });
    expect(datesOf(server.saved("asha"))).toEqual({ kedarnath: "" });
  });
});

describe("What only this device holds, after a merge that failed", () => {
  const before = {
    dates: { dwarka: "2015", kedarnath: "2019", somnath: "" },
    plans: ["temple:udupi"],
  };

  async function openWithFailedMerge() {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    store.mark("somnath");
    store.mark("dwarka", "2015");
    store.mark("kedarnath", "2019");
    store.plan([temple("udupi")], true);
    server.refuses = true;
    server.signIn(store, "asha");
    await settle();
    expect(store.snapshot().notice?.kind).toBe("merge-failed");
    return { server, shelf, store };
  }

  /** What the same person finds on a page they open later, before the account answers. */
  function foundLater(shelf: ReturnType<typeof createShelf>) {
    const page = openPage(shelf);
    page.sessionChanged({ isKnown: true, owner: "asha" });
    return { dates: shownIn(page), plans: plansOf(page.snapshot().planned) };
  }

  test("Survives a refused date, undo, plan and clear", async () => {
    const { shelf, store } = await openWithFailedMerge();
    const changes = [
      () => store.mark("dwarka", "2016"),
      () => store.mark("dwarka", null),
      () => store.unmark("dwarka"),
      () => store.plan([temple("udupi")], true),
      () => store.plan([temple("udupi"), temple("konark")], false),
      () => store.clear(),
    ];
    for (const change of changes) {
      // biome-ignore lint/performance/noAwaitInLoops: each change follows the answer to the last.
      expect(await change()).toBe(false);
      expect(store.snapshot().notice?.kind).toMatch(REFUSAL);
      expect(store.snapshot().visits.map(({ templeId }) => templeId)).toEqual([
        "somnath",
        "dwarka",
        "kedarnath",
      ]);
      expect({ dates: shownIn(store), plans: plansOf(store.snapshot().planned) }).toEqual(before);
      expect(foundLater(shelf)).toEqual(before);
    }
  });

  test("Survives several refused changes that were all on their way at once", async () => {
    const { server, shelf, store } = await openWithFailedMerge();
    server.isSlow = true;
    store.mark("dwarka", "2016");
    store.unmark("dwarka");
    store.mark("dwarka", "2017");
    store.clear();
    store.mark("dwarka", "2018");
    expect(shownIn(store)).toEqual({ dwarka: "2018" });
    await server.deliver();
    expect(foundLater(shelf)).toEqual(before);
  });

  test("Gives way to a change the account took, whatever is refused later", async () => {
    const { server, store } = await openWithFailedMerge();
    server.isSlow = true;
    server.refuses = false;
    store.mark("dwarka", "2016");
    server.refuses = true;
    store.mark("dwarka", "2017");
    await server.deliver();
    expect(datesOf(server.saved("asha"))).toEqual({ dwarka: "2016" });
    expect(shownIn(store)).toEqual({ ...before.dates, dwarka: "2016" });

    server.refuses = false;
    store.retryMerge();
    await server.deliver();
    expect(datesOf(server.saved("asha"))).toEqual({ ...before.dates, dwarka: "2016" });
  });

  test("Does not come back by way of another try after it was undone", async () => {
    const { server, store } = await openWithFailedMerge();
    server.isSlow = true;
    server.refuses = false;
    store.unmark("dwarka");
    store.retryMerge();
    await server.deliver();
    expect(datesOf(server.saved("asha"))).toEqual({ kedarnath: "2019", somnath: "" });
    expect(shownIn(store)).toEqual({ kedarnath: "2019", somnath: "" });
  });

  test("Keeps its date when the place is marked again without one", async () => {
    const { server, store } = await openWithFailedMerge();
    server.refuses = false;
    await store.mark("dwarka");
    expect(datesOf(server.saved("asha"))).toEqual({ dwarka: "2015" });
  });
});

describe("A computer that people share", () => {
  test("Shows and sends the next person nothing that waits for the last one", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    server.isSlow = true;
    store.mark("jagannath");
    server.signOut(store);
    server.closePage(store);
    expect(store.snapshot()).toMatchObject({ isGuest: true, visits: [] });
    expect(shelf.read()).toEqual(EMPTY);

    server.isSlow = false;
    server.signIn(store, "ravi");
    await settle();
    expect(shownIn(store)).toEqual({});
    expect(server.saved("ravi").visits).toEqual([]);
    server.signOut(store);

    server.signIn(store, "asha");
    await settle();
    expect(datesOf(server.saved("asha"))).toEqual({ jagannath: "" });
  });

  test("Keeps a refused guest passport for the person who signed in with it", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    store.mark("konark");
    server.refuses = true;
    server.signIn(store, "asha");
    await settle();
    server.signOut(store);
    expect(shownIn(store)).toEqual({});

    server.refuses = false;
    server.signIn(store, "ravi");
    await settle();
    expect(server.saved("ravi").visits).toEqual([]);
    server.signOut(store);
    server.signIn(store, "asha");
    await settle();
    expect(datesOf(server.saved("asha"))).toEqual({ konark: "" });
  });

  test("Asks again for a change that was refused only after the person had left", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    server.isSlow = true;
    server.refuses = true;
    store.mark("jagannath");
    server.signOut(store);
    await server.deliver();
    expect(store.snapshot().notice).toBeNull();

    server.isSlow = false;
    server.refuses = false;
    server.signIn(store, "asha");
    await settle();
    expect(datesOf(server.saved("asha"))).toEqual({ jagannath: "" });
  });

  test("Does not ask again to start again, once the person has left", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    await store.mark("somnath");
    server.isSlow = true;
    server.refuses = true;
    store.clear();
    server.refuses = false;
    store.mark("jagannath");
    server.signOut(store);
    await server.deliver();

    server.isSlow = false;
    server.signIn(store, "asha");
    await settle();
    expect(datesOf(server.saved("asha"))).toEqual({ jagannath: "", somnath: "" });
    expect(shelf.readWaiting("asha")).toEqual([]);
  });
});

describe("Start again", () => {
  test("Sent again much later, leaves what another device marked since", async () => {
    const [phone, server] = [createShelf(), createServer()];
    const onPhone = openTab(phone);
    onPhone.mark("konark");
    server.signIn(onPhone, "asha");
    await settle();
    server.isSlow = true;
    onPhone.clear();
    // The account takes it, and the phone closes before it hears so.
    server.closePage(onPhone, 1);
    server.isSlow = false;

    const onLaptop = openTab(createShelf());
    server.signIn(onLaptop, "asha");
    onLaptop.mark("dwarka");
    onLaptop.mark("badrinath");
    await settle();

    server.signIn(openPage(phone), "asha");
    await settle();
    expect(server.saved("asha").visits).toHaveLength(2);
  });

  test("Is not carried over to a later visit when it never arrived", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    await store.mark("konark");
    server.isSlow = true;
    store.mark("somnath");
    store.clear();
    expect(shownIn(store)).toEqual({});
    server.closePage(store);
    server.isSlow = false;

    const reloaded = openPage(shelf);
    server.signIn(reloaded, "asha");
    await settle();
    expect(shownIn(reloaded)).toEqual({ konark: "", somnath: "" });
  });

  test("Arriving late, spares what another device marked after the press", async () => {
    const server = createServer();
    const [onPhone, onLaptop] = [openTab(createShelf()), openTab(createShelf())];
    server.signIn(onPhone, "asha");
    await onPhone.mark("konark");
    server.signIn(onLaptop, "asha");
    server.isSlow = true;
    onPhone.mark("somnath");
    onPhone.clear();
    onPhone.mark("kedarnath");
    server.isSlow = false;
    await onLaptop.mark("dwarka");
    await server.deliver();
    expect(datesOf(server.saved("asha"))).toEqual({ dwarka: "", kedarnath: "" });
    expect(shownIn(onPhone)).toEqual(shownIn(onLaptop));
  });

  test("Says so and changes nothing when it is refused or the account is not open", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    await store.mark("konark");
    server.refuses = true;
    expect(await store.clear()).toBe(false);
    expect(store.snapshot().notice?.kind).toBe("clear-failed");
    expect(shownIn(store)).toEqual({ konark: "" });

    const page = openPage(shelf);
    page.sessionChanged({ isKnown: true, owner: "asha" });
    expect(await page.clear()).toBe(false);
    expect(page.snapshot().notice?.kind).toBe("clear-failed");
    expect(shelf.readWaiting("asha")).toEqual([]);
  });

  test("Says that it does not know yet, until the account answers", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    await store.mark("konark");
    server.isSlow = true;
    server.refuses = true;
    jest.useFakeTimers();
    const answer = store.clear();
    jest.advanceTimersByTime(6000);
    jest.useRealTimers();
    expect(store.snapshot().notice?.kind).toBe("clear-unknown");
    await server.deliver();
    expect(await answer).toBe(false);
    expect(store.snapshot().notice?.kind).toBe("clear-failed");
    expect(shownIn(store)).toEqual({ konark: "" });
  });
});

describe("An undo that was made without a line", () => {
  test("Spares a mark that another device made after it", async () => {
    const [phone, server] = [createShelf(), createServer()];
    const onPhone = openTab(phone);
    server.signIn(onPhone, "asha");
    await onPhone.mark("konark");
    server.isSlow = true;
    onPhone.mark("konark", "2019");
    onPhone.unmark("konark");
    onPhone.plan([temple("udupi")], true);
    onPhone.plan([temple("udupi")], false);
    server.closePage(onPhone);
    server.isSlow = false;

    const onLaptop = openTab(createShelf());
    server.signIn(onLaptop, "asha");
    await onLaptop.unmark("konark");
    await onLaptop.mark("konark", "2022");
    await onLaptop.plan([temple("udupi")], true);

    const reloaded = openPage(phone);
    server.signIn(reloaded, "asha");
    await settle();
    expect(shownIn(reloaded)).toEqual({ konark: "2022" });
    expect(plansOf(reloaded.snapshot().planned)).toEqual(["temple:udupi"]);
    expect(phone.readWaiting("asha")).toEqual([]);
  });
});

describe("A date that was chosen without a line", () => {
  test("Gives way to a later one from another device, and the page says which stands", async () => {
    const [phone, server] = [createShelf(), createServer()];
    const onPhone = openTab(phone);
    server.signIn(onPhone, "asha");
    await onPhone.mark("somnath", "2020");
    server.isSlow = true;
    onPhone.mark("somnath", "2018");
    server.closePage(onPhone);
    server.isSlow = false;
    const onLaptop = openTab(createShelf());
    server.signIn(onLaptop, "asha");
    await onLaptop.mark("somnath", "2022");

    const reloaded = openPage(phone);
    server.signIn(reloaded, "asha");
    await settle();
    expect(shownIn(reloaded)).toEqual({ somnath: "2022" });
    const { notice } = reloaded.snapshot();
    expect(notice).toMatchObject({ kind: "newer-date", templeId: "somnath", visitedOn: "2022" });
    expect(notice && noticeText(notice)).toBe(
      "Somnath Temple keeps the date 2022. It was chosen later on another device."
    );
  });

  test("Is not mistaken for an older one when the same page chose twice", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    server.isSlow = true;
    store.mark("somnath", "2018");
    store.mark("somnath", "2019");
    await server.deliver();
    expect(shownIn(store)).toEqual({ somnath: "2019" });
    expect(store.snapshot().notice).toBeNull();
  });

  test("Of a guest's passport that is sent twice, does not undo a later choice", async () => {
    const [phone, server] = [createShelf(), createServer()];
    const onPhone = openTab(phone);
    onPhone.mark("somnath", "2018");
    server.isSlow = true;
    server.signIn(onPhone, "asha");
    server.closePage(onPhone, 1);
    server.isSlow = false;
    const onLaptop = openTab(createShelf());
    server.signIn(onLaptop, "asha");
    await onLaptop.mark("somnath", "2022");
    const reloaded = openPage(phone);
    server.signIn(reloaded, "asha");
    await settle();
    expect(shownIn(reloaded)).toEqual({ somnath: "2022" });
  });
});

describe("A browser with no room left", () => {
  test("Still gives up the guest's passport once the account has it", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    store.mark("konark");
    store.mark("somnath");
    shelf.isFull = true;
    server.signIn(store, "asha");
    await settle();
    shelf.isFull = false;
    store.unmark("konark");
    await settle();
    expect(shownIn(store)).toEqual({ somnath: "" });

    const reloaded = openPage(shelf);
    server.signIn(reloaded, "asha");
    await settle();
    expect(shownIn(reloaded)).toEqual({ somnath: "" });
    server.signOut(reloaded);
    expect(shelf.read().visits).toEqual([]);
  });

  test("Does not bring back what a guest undid", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    store.mark("konark");
    shelf.isFull = true;
    store.mark("somnath");
    store.mark("dwarka");
    store.unmark("konark");
    expect(shownIn(store)).toEqual({ dwarka: "", somnath: "" });
    server.signIn(store, "asha");
    await settle();
    server.signOut(store);
    expect(shownIn(store)).toEqual({});
    expect(datesOf(server.saved("asha"))).toEqual({ dwarka: "", somnath: "" });
  });

  test("Gives up only what the account took, and the rest when there is room again", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    store.mark("konark");
    store.mark("somnath");
    shelf.isFull = true;
    server.refuses = true;
    server.signIn(store, "asha");
    await settle();
    server.refuses = false;
    await store.unmark("konark");
    expect(datesOf(shelf.read())).toEqual({ somnath: "" });

    shelf.isFull = false;
    server.isSlow = true;
    store.mark("dwarka");
    expect(shelf.read()).toEqual(EMPTY);
    expect(shelf.readWaiting("asha").map(({ kind }) => kind)).toEqual(["merge", "mark"]);
  });
});

describe("What the page says", () => {
  test("Calls the passport saved only when nothing waits or was refused", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    store.mark("konark");
    server.refuses = true;
    server.signIn(store, "asha");
    await settle();
    expect(store.snapshot().isSaved).toBe(false);
    server.refuses = false;
    store.retryMerge();
    await settle();
    expect(store.snapshot().isSaved).toBe(true);
    server.isSlow = true;
    store.mark("dwarka");
    expect(store.snapshot().isSaved).toBe(false);
  });

  test("Counts the changes that were refused together", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    server.isSlow = true;
    store.mark("konark");
    store.mark("dwarka");
    server.closePage(store);
    const reloaded = openPage(shelf);
    server.refuses = true;
    server.signIn(reloaded, "asha");
    await server.deliver();
    expect(reloaded.snapshot().notice).toMatchObject({ count: 2, kind: "refused" });
    server.isSlow = false;
    await reloaded.mark("somnath");
    expect(reloaded.snapshot().notice).toMatchObject({ count: 1, kind: "refused" });
  });
});

describe("A place that a Citius trip has lit", () => {
  const trip = {
    tripMonths: new Map([["kedarnath", "2026-12"]]),
    version: 1,
    visits: [{ templeId: "kedarnath" }],
    wishlist: [],
  };
  const open = (save: () => Promise<void>) => {
    const store = openTab(createShelf());
    store.mark("kedarnath", "2019");
    store.sessionChanged({ isKnown: true, owner: "asha" });
    store.accountArrived({ save }, trip);
    return store;
  };

  test("Keeps the year a guest gave, while the account answers and when it refuses", async () => {
    const store = open(() => Promise.reject(new Error("refused")));
    expect(shownIn(store)).toEqual({ kedarnath: "2019" });
    await settle();
    expect(shownIn(store)).toEqual({ kedarnath: "2019" });
  });

  test("Shows the trip's month until the pilgrim chooses a date, or none", () => {
    const store = openTab(createShelf());
    store.sessionChanged({ isKnown: true, owner: "asha" });
    const sent: (string | null | undefined)[] = [];
    const save = (change: WaitingChange) => {
      sent.push(change.kind === "mark" ? change.visitedOn : "");
      return new Promise<void>(() => undefined);
    };
    store.accountArrived({ save }, trip);
    expect(shownIn(store)).toEqual({ kedarnath: "2026-12" });
    // Marking it again does not make the trip's month the pilgrim's own choice.
    store.mark("kedarnath");
    expect(shownIn(store)).toEqual({ kedarnath: "2026-12" });
    store.mark("kedarnath", null);
    expect(shownIn(store)).toEqual({ kedarnath: "" });
    expect(sent).toEqual([undefined, null]);
  });
});

describe("Two tabs", () => {
  test("Take a guest's passport to the account once, and leave none behind", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const [first, second] = [openTab(shelf), openTab(shelf)];
    first.mark("kedarnath");
    server.signIn(first, "asha");
    second.shelfChanged();
    expect(second.snapshot().visits).toEqual([]);
    await settle();
    // The second tab has not heard of the sign-in yet, and marks a place as a guest.
    second.mark("somnath");
    first.shelfChanged();
    await settle();
    expect(datesOf(server.saved("asha"))).toEqual({ kedarnath: "", somnath: "" });
    expect(shelf.read()).toEqual(EMPTY);
  });

  test("Forget a refused passport here once the other tab has saved it", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const first = openTab(shelf);
    first.mark("dwarka", "2015");
    server.refuses = true;
    server.signIn(first, "asha");
    await settle();
    server.refuses = false;
    const second = openPage(shelf);
    server.signIn(second, "asha");
    await settle();
    await second.unmark("dwarka");

    first.shelfChanged();
    first.retryMerge();
    await settle();
    expect(shownIn(first)).toEqual({});
    expect(server.saved("asha").visits).toEqual([]);
  });

  test("Keep what one of them marks after the other has cleared the passport", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.signIn(store, "asha");
    await store.mark("kedarnath");
    server.isSlow = true;
    store.clear();
    store.mark("somnath");
    openTab(shelf).mark("dwarka");
    await server.deliver();
    expect(datesOf(server.saved("asha"))).toEqual({ somnath: "" });
    expect(datesOf(shelf.read())).toEqual({ dwarka: "" });
  });
});
