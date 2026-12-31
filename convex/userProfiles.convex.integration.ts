import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { forRandomCases, type RandomCase } from "../test-helpers/randomCases";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

// Made-up people only. `subject` is the bare user id that Better Auth's sign-in hook knows, and the
// Account and every page load know the person by the id with the issuer in front.
const ISSUER = "https://profiles.test";
const EMAIL = "asha@example.invalid";
const BARE = "asha";
const CANONICAL = `${ISSUER}|${BARE}`;

function account() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  let loginName: string | undefined = "asha k";
  const asha = () =>
    t.withIdentity({
      email: EMAIL,
      issuer: ISSUER,
      name: loginName,
      subject: BARE,
      tokenIdentifier: CANONICAL,
    });
  const rows = () => t.run((ctx) => ctx.db.query("userProfiles").collect());
  const profile = async (changes: { authUserId?: string; name: string; nameTypedAt?: number }) => {
    await t.run((ctx) =>
      ctx.db.insert("userProfiles", {
        createdAt: 1,
        email: EMAIL,
        emailNormalized: EMAIL,
        phoneNumber: "+919999900001",
        updatedAt: 1,
        ...changes,
      })
    );
  };
  return {
    asha,
    /** The staff record of the same person, linked to the login as staff setup links it. */
    hire: () =>
      t.run((ctx) =>
        ctx.db.insert("staffUsers", {
          active: true,
          authUserId: BARE,
          createdAt: 1,
          email: EMAIL,
          emailNormalized: EMAIL,
          name: "Asha From The Office",
          roles: ["Sales"],
          updatedAt: 1,
        })
      ),
    name: async () => (await asha().query(api.userProfiles.getMyProfile, {}))?.name,
    openPage: () => asha().mutation(api.userProfiles.ensureMyProfile, {}),
    profile,
    renameLogin: (name: string | undefined) => {
      loginName = name;
    },
    rows,
    signIn: () =>
      t.mutation(internal.authSync.syncFromIdentity, {
        authUserId: BARE,
        email: EMAIL,
        name: loginName,
      }),
    t,
    type: (name: string) =>
      asha().mutation(api.userProfiles.updateMyProfile, { name, phoneNumber: "+919999900001" }),
  };
}
type Account = ReturnType<typeof account>;

const later = () => vi.setSystemTime(Date.now() + 1000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-31T06:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the name on a customer's profile", () => {
  test("a name the person typed stays through every page load and sign-in", async () => {
    const { asha, name, openPage, renameLogin, rows, signIn, type } = account();
    await signIn();
    await openPage();
    expect(await name()).toBe("asha k");
    await type("Asha Kulkarni");
    await openPage();
    expect(await name()).toBe("Asha Kulkarni");
    await asha().mutation(api.authSync.syncMyAuthIdentity, {});
    await asha().mutation(api.authSync.syncMyPortalAccess, {});
    expect(await name()).toBe("Asha Kulkarni");
    // Another device, then another way to sign in, which brings another name with it.
    await signIn();
    renameLogin("Asha From Google");
    await signIn();
    await openPage();
    expect(await name()).toBe("Asha Kulkarni");
    expect(await rows()).toHaveLength(1);
  });

  test("typed before the first page load, it stays too", async () => {
    const { name, openPage, type } = account();
    await type("Asha Kulkarni");
    await openPage();
    expect(await name()).toBe("Asha Kulkarni");
  });

  test("saving only a phone number is not typing a name: the login's name keeps coming in", async () => {
    const { name, openPage, renameLogin, type } = account();
    await openPage();
    await type("asha k");
    renameLogin("Asha K. Rao");
    await openPage();
    expect(await name()).toBe("Asha K. Rao");
  });

  test("a profile from before this was written down takes the login's name, until the person types one", async () => {
    const { name, openPage, profile, type } = account();
    await profile({ authUserId: CANONICAL, name: "Asha Unrecorded" });
    await openPage();
    expect(await name()).toBe("asha k");
    await type("Asha Kulkarni");
    await openPage();
    expect(await name()).toBe("Asha Kulkarni");
  });

  test.each(["", "  ", "Traveler"])("%j never replaces a real name", async (nobody) => {
    const { name, openPage, renameLogin, type } = account();
    await openPage();
    expect((await type(nobody)).name).toBe("asha k");
    renameLogin(nobody);
    await openPage();
    expect(await name()).toBe("asha k");
    await type("Asha Kulkarni");
    await type(nobody);
    await openPage();
    expect(await name()).toBe("Asha Kulkarni");
  });

  // Found by review: a tab opened earlier saves one detail and still holds the old other one.
  test("a save of one detail leaves the other as it was saved last", async () => {
    const { asha, name, openPage, rows, type } = account();
    const save = (details: { name?: string; phoneNumber?: string }) =>
      asha().mutation(api.userProfiles.updateMyProfile, details);
    await openPage();
    await type("Asha Kulkarni");
    const [typed] = await rows();
    later();
    expect(await save({ phoneNumber: "+919999900002" })).toMatchObject({
      name: "Asha Kulkarni",
      phoneNumber: "+919999900002",
    });
    expect(await rows()).toMatchObject([{ nameTypedAt: typed?.nameTypedAt }]);
    expect(await save({ name: "Asha Rao" })).toMatchObject({
      name: "Asha Rao",
      phoneNumber: "+919999900002",
    });
    expect(await save({ phoneNumber: "" })).toMatchObject({ name: "Asha Rao", phoneNumber: "" });
    await openPage();
    expect(await name()).toBe("Asha Rao");
  });

  test("a phone number saved before the first page load does not count as typing a name", async () => {
    const { asha, name, openPage, renameLogin } = account();
    await asha().mutation(api.userProfiles.updateMyProfile, { phoneNumber: "+919999900002" });
    expect(await name()).toBe("asha k");
    renameLogin("Asha K. Rao");
    await openPage();
    expect(await name()).toBe("Asha K. Rao");
  });

  // Found by review: such a profile came from an old import, and nobody typed its name.
  test.each([false, true])(
    "a profile without a login gives up its name and keeps the rest (known before: %s)",
    async (known) => {
      const { asha, name, openPage, profile, renameLogin } = account();
      if (known) {
        renameLogin(undefined);
        await openPage();
        renameLogin("asha k");
      }
      await profile({ name: "Old Person" });
      await openPage();
      expect(await name()).toBe("asha k");
      const mine = await asha().query(api.userProfiles.getMyProfile, {});
      expect(mine?.phoneNumber).toBe("+919999900001");
    }
  );

  test("of two profiles of one person, the name typed last wins, whichever is older", async () => {
    for (const [old, recent] of [
      [BARE, CANONICAL],
      [CANONICAL, BARE],
    ]) {
      const { name, openPage, profile, rows } = account();
      await profile({ authUserId: old, name: "Asha First", nameTypedAt: 10 });
      await profile({ authUserId: recent, name: "Asha Second", nameTypedAt: 20 });
      await openPage();
      expect(await name()).toBe("Asha Second");
      expect(await rows()).toHaveLength(1);
    }
  });

  test("staff keep the name of their login, whatever they type in an Account", async () => {
    const { asha, hire, name, openPage, t, type } = account();
    await openPage();
    await hire();
    await type("Somebody Else");
    const access = await asha().mutation(api.authSync.syncMyPortalAccess, {});
    expect(access).toMatchObject({ allowed: true, name: "Asha From The Office", roles: ["Sales"] });
    expect(await name()).toBe("asha k");
    const [staff] = await t.run((ctx) => ctx.db.query("staffUsers").collect());
    expect(staff).toMatchObject({ authUserId: BARE, name: "Asha From The Office" });
  });
});

const isName = (name: string | undefined) => Boolean(name?.trim()) && name?.trim() !== "Traveler";
const NAMES = ["Asha One", "Asha Two", "Asha Three", " Asha Four ", "", "Traveler"] as const;

/** What a page load finds besides: another profile of theirs with a name typed later, or an old import. */
interface OtherProfiles {
  old?: string;
  second?: string;
}

/** Whose name wins, said without looking at how it is saved. */
class NameModel {
  login: string | undefined = "asha k";
  shown = "Traveler";
  staff = false;
  /** Whether `shown` was typed by the person. */
  typed = false;

  type(name: string) {
    if (isName(name) && name.trim() !== this.shown) {
      this.shown = name.trim();
      this.typed = true;
    }
  }

  pageLoad({ old, second }: OtherProfiles) {
    if (second && !this.staff) {
      this.shown = second.trim();
      this.typed = true;
    }
    if (this.typed && !this.staff) {
      return;
    }
    this.typed = false;
    const names = [this.login, this.shown, old];
    this.shown = names.find(isName)?.trim() ?? "Traveler";
  }
}

async function randomStep(random: RandomCase, person: Account, model: NameModel) {
  later();
  const step = random.pick(["type", "type", "page", "sign in", "rename", "old", "second", "staff"]);
  const name = random.pick(NAMES);
  random.note(`${step} ${JSON.stringify(name)}`);
  const others: OtherProfiles = {};
  if (step === "type") {
    model.type(name);
    expect((await person.type(name)).name).toBe(model.shown);
    return;
  }
  if (step === "rename") {
    model.login = random.chance(4) ? undefined : name;
    person.renameLogin(model.login);
  } else if (step === "old") {
    await person.profile({ name });
    others.old = name;
  } else if (step === "second" && isName(name)) {
    await person.profile({ authUserId: BARE, name: name.trim(), nameTypedAt: Date.now() });
    others.second = name;
  } else if (step === "staff" && !model.staff) {
    await person.hire();
    model.staff = true;
  } else if (step === "sign in") {
    await person.signIn();
  }
  later();
  if (random.chance(2)) {
    await person.openPage();
  } else {
    await person.asha().mutation(api.authSync.syncMyPortalAccess, {});
  }
  model.pageLoad(others);
}

test("in any order of typing, page loads, sign-ins and merges, the same person's name wins", async () => {
  await forRandomCases(60, async (random) => {
    const person = account();
    const model = new NameModel();
    await person.openPage();
    model.pageLoad({});
    for (let steps = random.int(4, 14); steps > 0; steps -= 1) {
      await randomStep(random, person, model);
      expect(await person.name()).toBe(model.shown);
      expect(await person.rows()).toHaveLength(1);
    }
  });
});
