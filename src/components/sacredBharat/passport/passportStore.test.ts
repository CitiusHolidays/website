import { describe, expect, test } from "bun:test";
import { createPassportStore, type PassportStore } from "./passportStore";
import {
  createServer,
  createShelf,
  datesOf,
  openTab,
  plansOf,
  settle,
  temple,
} from "./testPassport";

describe("A guest's passport", () => {
  test("Is not shown as empty before we know whether someone is signed in", () => {
    const store = createPassportStore(createShelf());
    expect(store.snapshot().isOpen).toBe(false);
    store.shelfChanged();
    expect(store.snapshot().isOpen).toBe(false);
    store.sessionChanged({ isKnown: true, isSignedIn: false });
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
    server.attach(store);
    await settle();
    expect(store.snapshot().notice?.kind).toBe("merge-failed");
    expect(store.snapshot().visits).toHaveLength(1);
    expect(shelf.read().visits).toHaveLength(1);

    server.refuses = false;
    store.retryMerge();
    await settle();
    expect(store.snapshot().notice?.kind).toBe("merged");
    expect(datesOf(server.saved())).toEqual({ kedarnath: "2024" });
    expect(shelf.read()).toEqual({ visits: [], wishlist: [] });
    expect(store.snapshot().visits).toHaveLength(1);
  });

  test("Shows a mark at once and takes it back with a message when it is refused", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.attach(store);
    server.refuses = true;
    const answer = store.mark("kedarnath");
    expect(store.snapshot().visits).toHaveLength(1);
    expect(await answer).toBe(false);
    expect(store.snapshot()).toMatchObject({ notice: { kind: "refused" }, visits: [] });
    expect(shelf.read().visits).toEqual([]);
  });

  test("Sends a mark again when the person signs back in before it was ever answered", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.attach(store);
    server.isSlow = true;
    store.mark("kedarnath", "2024");
    server.signOut(store);
    server.closePage(false);
    server.isSlow = false;
    server.attach(store);
    await settle();
    expect(datesOf(server.saved())).toEqual({ kedarnath: "2024" });
    expect(shelf.read().visits).toEqual([]);
  });

  test("Keeps a mark the server never answered for the next visit", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.attach(store);
    server.isSlow = true;
    store.mark("kedarnath", "2024");
    expect(server.saved().visits).toEqual([]);

    server.isSlow = false;
    server.closePage(false);
    const reloaded = openTab(shelf);
    server.attach(reloaded);
    await settle();
    expect(datesOf(server.saved())).toEqual({ kedarnath: "2024" });
    expect(reloaded.snapshot().visits).toHaveLength(1);
  });
});

describe("What only this device holds, after a merge that failed", () => {
  const shownOf = (store: PassportStore) => datesOf({ visits: [...store.snapshot().visits] });

  async function openWithFailedMerge() {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    store.mark("somnath");
    store.mark("dwarka", "2015");
    store.mark("kedarnath", "2019");
    store.plan([temple("udupi")], true);
    const before = shelf.read();
    server.refuses = true;
    server.attach(store);
    await settle();
    expect(store.snapshot().notice?.kind).toBe("merge-failed");
    return { before, server, shelf, store };
  }

  test("Survives any refused change, in its old place and with its old date", async () => {
    const { before, shelf, store } = await openWithFailedMerge();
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
      expect(store.snapshot().notice?.kind).toBe("refused");
      expect(shelf.read()).toEqual(before);
      expect(store.snapshot().visits).toEqual(before.visits);
      expect(store.snapshot().planned).toEqual(before.wishlist);
    }
  });

  test("Survives several refused changes that were all on their way at once", async () => {
    const { before, server, shelf, store } = await openWithFailedMerge();
    server.isSlow = true;
    store.mark("dwarka", "2016");
    store.unmark("dwarka");
    store.mark("dwarka", "2017");
    store.clear();
    store.mark("dwarka", "2018");
    expect(shownOf(store)).toEqual({ dwarka: "2018" });
    await server.deliver();
    expect(shelf.read()).toEqual(before);
  });

  test("Leaves the shelf once the account has it, whatever is refused later", async () => {
    const { server, shelf, store } = await openWithFailedMerge();
    server.isSlow = true;
    server.refuses = false;
    store.mark("dwarka", "2016");
    server.refuses = true;
    store.mark("dwarka", "2017");
    await server.deliver();
    expect(datesOf(server.saved())).toEqual({ dwarka: "2016" });
    expect(datesOf(shelf.read())).toEqual({ kedarnath: "2019", somnath: "" });
    expect(shownOf(store)).toEqual({ dwarka: "2016", kedarnath: "2019", somnath: "" });
  });

  test("Comes back when the refusal arrives after the person has signed out", async () => {
    const { before, server, shelf, store } = await openWithFailedMerge();
    server.isSlow = true;
    store.mark("dwarka", "2016");
    store.unmark("kedarnath");
    server.signOut(store);
    await server.deliver();
    expect(shelf.read()).toEqual(before);
    expect(store.snapshot().visits).toEqual(before.visits);
  });

  test("Is the guest's to change after signing out, whatever the account answers later", async () => {
    const { server, shelf, store } = await openWithFailedMerge();
    server.isSlow = true;
    store.unmark("dwarka");
    store.mark("kedarnath", "2020");
    server.signOut(store);
    store.mark("dwarka", "2021");
    store.unmark("kedarnath");
    await server.deliver();
    expect(datesOf(shelf.read())).toEqual({ dwarka: "2021", somnath: "" });
  });

  test("Stays as the guest left it, also when that looks like the change still on its way", async () => {
    const { server, shelf, store } = await openWithFailedMerge();
    server.isSlow = true;
    store.unmark("dwarka");
    server.refuses = false;
    store.mark("kedarnath", "2020");
    server.signOut(store);
    store.mark("dwarka", "2021");
    store.unmark("dwarka");
    store.unmark("kedarnath");
    store.mark("kedarnath", "2020");
    await server.deliver();
    expect(datesOf(shelf.read())).toEqual({ kedarnath: "2020", somnath: "" });
  });

  test("Stays gone when the guest clears everything before an old refusal arrives", async () => {
    const { server, shelf, store } = await openWithFailedMerge();
    server.isSlow = true;
    store.unmark("dwarka");
    server.signOut(store);
    store.clear();
    await server.deliver();
    expect(shelf.read()).toEqual({ visits: [], wishlist: [] });
  });

  test("Leaves the shelf when a second try at the merge works while a change is refused", async () => {
    const { server, shelf, store } = await openWithFailedMerge();
    server.isSlow = true;
    server.refuses = false;
    store.retryMerge();
    server.refuses = true;
    store.mark("dwarka", "2016");
    await server.deliver();
    expect(datesOf(server.saved())).toEqual({ dwarka: "2015", kedarnath: "2019", somnath: "" });
    expect(shelf.read()).toEqual({ visits: [], wishlist: [] });
    expect(shownOf(store).dwarka).toBe("2015");
  });

  test("Does not carry a change into the account by way of the merge while it waits", async () => {
    const { server, shelf, store } = await openWithFailedMerge();
    server.isSlow = true;
    store.mark("dwarka", "2016");
    server.refuses = false;
    store.retryMerge();
    await server.deliver();
    expect(datesOf(server.saved())).toEqual({ kedarnath: "2019", somnath: "" });
    expect(datesOf(shelf.read())).toEqual({ dwarka: "2015" });
  });

  test("Gives way to what another tab wrote before the refusal arrived", async () => {
    const { server, shelf, store } = await openWithFailedMerge();
    server.isSlow = true;
    store.mark("dwarka", "2016");
    openTab(shelf).mark("dwarka", "2022");
    await server.deliver();
    expect(datesOf(shelf.read()).dwarka).toBe("2022");
  });

  test("Keeps its date when the place is marked again without one", async () => {
    const { server, store } = await openWithFailedMerge();
    server.refuses = false;
    await store.mark("dwarka");
    expect(datesOf(server.saved())).toEqual({ dwarka: "2015" });
  });
});

describe("Clearing the passport", () => {
  test("Keeps what was marked after it, also from another tab", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    const store = openTab(shelf);
    server.attach(store);
    await store.mark("kedarnath");
    server.isSlow = true;
    store.clear();
    store.mark("somnath");
    openTab(shelf).mark("dwarka");
    await server.deliver();
    expect(datesOf(server.saved())).toEqual({ somnath: "" });
    expect(datesOf(shelf.read())).toEqual({ dwarka: "" });
  });
});

describe("A mark made while the guest's passport is still joining the account", () => {
  test("Stays when the browser keeps nothing", async () => {
    const [shelf, server] = [createShelf(), createServer()];
    shelf.isFull = true;
    const store = openTab(shelf);
    store.mark("kedarnath");
    server.isSlow = true;
    server.attach(store);
    server.signOut(store);
    store.mark("somnath");
    await server.deliver();
    expect(datesOf(server.saved())).toEqual({ kedarnath: "" });
    expect(datesOf({ visits: [...store.snapshot().visits] })).toEqual({ somnath: "" });
  });
});
