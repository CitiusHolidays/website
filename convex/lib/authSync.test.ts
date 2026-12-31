import { describe, expect, test } from "bun:test";
import { fromAny } from "@total-typescript/shoehorn";
import { PAGE_LOAD_SYNC, syncAuthRecords } from "./authSync";
import type { RuntimeObject, RuntimeValue } from "./runtimeValues";

function makeCtx(profileRows: RuntimeObject[], staffRows: RuntimeObject[] = []) {
  const tables = {
    sacredBharatLeaderboardSummaries: [],
    staffUsers: staffRows,
    userProfiles: profileRows,
  } satisfies Record<string, RuntimeObject[]>;
  let fullProfileScans = 0;
  let writes = 0;
  return {
    ctx: {
      db: {
        delete: (_table: string, id: string) => {
          writes += 1;
          tables.userProfiles = tables.userProfiles.filter((row) => row._id !== id);
        },
        insert: (table: string, value: RuntimeObject) => {
          writes += 1;
          const id = `${table}_new`;
          tables[table].push({ _id: id, ...value });
          return id;
        },
        patch: (_table: string, id: string, value: RuntimeObject) => {
          writes += 1;
          for (const table of Object.values(tables)) {
            const row = table.find((candidate) => candidate._id === id);
            if (row) {
              Object.assign(row, value);
            }
          }
        },
        query: (table: string) => {
          let rows = [...tables[table]];
          let indexed = false;
          const query = {
            collect: () => {
              if (table === "userProfiles" && !indexed) {
                fullProfileScans += 1;
              }
              return rows;
            },
            unique: () => {
              if (rows.length > 1) {
                throw new Error("unique() query matched more than one document");
              }
              return rows[0] ?? null;
            },
            withIndex: (_name: string, callback: (q: any) => RuntimeValue) => {
              indexed = true;
              const filters: [string, unknown][] = [];
              const q = {
                eq: (field: string, value: RuntimeValue) => {
                  filters.push([field, value]);
                  return q;
                },
              };
              callback(q);
              rows = rows.filter((row) => filters.every(([field, value]) => row[field] === value));
              return query;
            },
          };
          return query;
        },
      },
    },
    getFullProfileScans: () => fullProfileScans,
    getWrites: () => writes,
    tables,
  };
}

describe("SyncAuthRecords normalized email lookup", () => {
  test("Migrates only the authoritative legacy identity and leaves same-email owners separate", async () => {
    const { ctx, getFullProfileScans, tables } = makeCtx([
      { _id: "profile_1", authUserId: "legacy_1", email: "Foo@Example.com", name: "Foo" },
      { _id: "profile_2", authUserId: "legacy_2", email: "foo@example.com", name: "Duplicate" },
    ]);

    // SAFETY: This test controls the asserted value at the framework boundary below.
    await syncAuthRecords(fromAny<any, unknown>(ctx), {
      authUserId: "auth_foo",
      email: "Foo@Example.com",
      legacyAuthUserId: "legacy_1",
      name: "Foo",
    });
    expect(tables.userProfiles).toHaveLength(2);
    expect(tables.userProfiles.find((row) => row._id === "profile_1")).toMatchObject({
      authUserId: "auth_foo",
      emailNormalized: "foo@example.com",
    });
    expect(tables.userProfiles.find((row) => row._id === "profile_2")?.authUserId).toBe("legacy_2");
    expect(getFullProfileScans()).toBe(0);

    tables.userProfiles.push({
      _id: "profile_mixed_legacy",
      authUserId: "legacy_mixed",
      email: "FOO@example.com",
      name: "Mixed duplicate",
    });

    // SAFETY: This test controls the asserted value at the framework boundary below.
    await syncAuthRecords(fromAny<any, unknown>(ctx), {
      authUserId: "auth_foo",
      email: "foo@example.com",
      name: "Foo",
    });
    expect(tables.userProfiles).toHaveLength(3);
    expect(getFullProfileScans()).toBe(0);
  });

  test("Guest profile synchronization never claims a staff record by email", async () => {
    const { ctx, tables } = makeCtx(
      [],
      [
        {
          _id: "staff_1",
          active: true,
          authUserId: "provisioned_staff_auth",
          email: "staff@example.com",
          emailNormalized: "staff@example.com",
          name: "Staff User",
          roles: ["Sales"],
        },
      ]
    );

    // SAFETY: This test controls the asserted value at the framework boundary below.
    const result = await syncAuthRecords(fromAny<any, unknown>(ctx), {
      authUserId: "guest_auth",
      email: "staff@example.com",
      name: "Guest User",
    });

    expect(result.linkedStaff).toBe(false);
    expect(tables.staffUsers[0]).toMatchObject({
      authUserId: "provisioned_staff_auth",
      roles: ["Sales"],
    });
    expect(tables.userProfiles).toHaveLength(1);
    expect(tables.userProfiles[0]).toMatchObject({
      authUserId: "guest_auth",
      emailNormalized: "staff@example.com",
    });
  });

  test("Merges durable Customer fields before removing a duplicate profile", async () => {
    const { ctx, tables } = makeCtx([
      {
        _id: "profile_auth",
        authUserId: "auth_foo",
        createdAt: 200,
        email: "foo@example.com",
        emailNormalized: "foo@example.com",
        name: "Traveler",
        passportDetailsEncrypted: "",
        phoneNumber: "",
      },
      {
        _id: "profile_legacy",
        authUserId: "legacy_foo",
        createdAt: 100,
        email: "Foo@Example.com",
        emailNormalized: "foo@example.com",
        legacyUserId: "legacy-user-7",
        name: "Legacy Name",
        passportDetailsEncrypted: "encrypted-passport",
        phoneNumber: "+91 99999 11111",
        sacredBharatLeaderboardOptOut: true,
      },
    ]);

    // SAFETY: This test controls the asserted value at the framework boundary below.
    await syncAuthRecords(fromAny<any, unknown>(ctx), {
      authUserId: "auth_foo",
      email: "foo@example.com",
      legacyAuthUserId: "legacy_foo",
    });

    expect(tables.userProfiles).toHaveLength(1);
    expect(tables.userProfiles[0]).toMatchObject({
      _id: "profile_auth",
      legacyUserId: "legacy-user-7",
      name: "Legacy Name",
      passportDetailsEncrypted: "encrypted-passport",
      phoneNumber: "+91 99999 11111",
      sacredBharatLeaderboardOptOut: true,
    });
  });

  test("Selects the oldest orphan deterministically regardless of query order", async () => {
    const { ctx, tables } = makeCtx([
      {
        _id: "profile_newer",
        authUserId: undefined,
        createdAt: 200,
        email: "foo@example.com",
        emailNormalized: "foo@example.com",
        name: "Newer",
      },
      {
        _id: "profile_older",
        authUserId: undefined,
        createdAt: 100,
        email: "foo@example.com",
        emailNormalized: "foo@example.com",
        name: "Older",
      },
    ]);

    // SAFETY: This test controls the asserted value at the framework boundary below.
    const result = await syncAuthRecords(fromAny<any, unknown>(ctx), {
      authUserId: "auth_foo",
      email: "foo@example.com",
    });

    expect(result.profileId).toBe("profile_older");
    expect(tables.userProfiles).toHaveLength(1);
    expect(tables.userProfiles[0]._id).toBe("profile_older");
  });

  test("Archives a conflicting duplicate instead of deleting durable data", async () => {
    const { ctx, tables } = makeCtx([
      {
        _id: "profile_auth",
        authUserId: "auth_foo",
        createdAt: 100,
        email: "foo@example.com",
        emailNormalized: "foo@example.com",
        name: "Foo",
        phoneNumber: "+91 11111 11111",
      },
      {
        _id: "profile_conflict",
        authUserId: "legacy_foo",
        createdAt: 200,
        email: "foo@example.com",
        emailNormalized: "foo@example.com",
        name: "Foo legacy",
        phoneNumber: "+91 22222 22222",
      },
    ]);

    // SAFETY: This test controls the asserted value at the framework boundary below.
    await syncAuthRecords(fromAny<any, unknown>(ctx), {
      authUserId: "auth_foo",
      email: "foo@example.com",
      legacyAuthUserId: "legacy_foo",
    });

    expect(tables.userProfiles).toHaveLength(2);
    expect(tables.userProfiles.find((row) => row._id === "profile_conflict")).toMatchObject({
      archivedAuthUserId: "legacy_foo",
      authUserId: undefined,
      mergeConflictFields: ["phoneNumber"],
      mergedIntoProfileId: "profile_auth",
    });
    expect(
      tables.userProfiles.find((row) => row._id === "profile_conflict")?.archivedAt
    ).toBeNumber();
  });

  test("Repairs duplicate rows sharing one auth identity without a unique lookup", async () => {
    const { ctx, tables } = makeCtx([
      {
        _id: "profile_older",
        authUserId: "auth_foo",
        createdAt: 100,
        email: "foo@example.com",
        emailNormalized: "foo@example.com",
        name: "Traveler",
        phoneNumber: "",
      },
      {
        _id: "profile_newer",
        authUserId: "auth_foo",
        createdAt: 200,
        email: "foo@example.com",
        emailNormalized: "foo@example.com",
        name: "Foo",
        phoneNumber: "+91 99999 11111",
      },
    ]);

    // SAFETY: This test controls the asserted value at the framework boundary below.
    const result = await syncAuthRecords(fromAny<any, unknown>(ctx), {
      authUserId: "auth_foo",
      email: "foo@example.com",
    });

    expect(result.profileId).toBe("profile_older");
    expect(tables.userProfiles).toHaveLength(1);
    expect(tables.userProfiles[0]).toMatchObject({
      _id: "profile_older",
      authUserId: "auth_foo",
      name: "Foo",
      phoneNumber: "+91 99999 11111",
    });
  });

  test("Does not let a retired auth identity take over the canonical profile", async () => {
    const { ctx, tables } = makeCtx([
      {
        _id: "profile_canonical",
        authUserId: "auth_current",
        createdAt: 100,
        email: "foo@example.com",
        emailNormalized: "foo@example.com",
        name: "Foo",
      },
      {
        _id: "profile_archived",
        archivedAt: 200,
        archivedAuthUserId: "auth_retired",
        createdAt: 150,
        email: "foo@example.com",
        emailNormalized: "foo@example.com",
        mergedIntoProfileId: "profile_canonical",
        name: "Old Foo",
      },
    ]);

    await expect(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      syncAuthRecords(fromAny<any, unknown>(ctx), {
        authUserId: "auth_retired",
        email: "foo@example.com",
      })
    ).rejects.toThrow("PROFILE_IDENTITY_CONFLICT");
    expect(tables.userProfiles.find((row) => row._id === "profile_canonical")?.authUserId).toBe(
      "auth_current"
    );
  });
});

describe("Writes of a page load", () => {
  const HOUR = 60 * 60 * 1000;
  const visitor = {
    authUserId: "auth_foo",
    email: "foo@example.com",
    image: "https://images.test/foo.png",
    name: "Foo",
  };
  const stored = (changes: RuntimeObject = {}, age = HOUR) => ({
    _id: "profile_1",
    createdAt: 100,
    emailNormalized: "foo@example.com",
    passportDetailsEncrypted: "",
    phoneNumber: "+91 99999 11111",
    updatedAt: Date.now() - age,
    ...visitor,
    ...changes,
  });

  test("Writes nothing for the same person, however many pages load", async () => {
    const { ctx, getWrites, tables } = makeCtx([stored()]);
    const before = structuredClone(tables.userProfiles);
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        // SAFETY: This test controls the asserted value at the framework boundary below.
        syncAuthRecords(fromAny<any, unknown>(ctx), visitor, PAGE_LOAD_SYNC)
      )
    );
    expect(results.map(({ profileId }) => profileId)).toEqual(
      Array.from({ length: 8 }, () => "profile_1")
    );
    expect(getWrites()).toBe(0);
    expect(tables.userProfiles).toEqual(before);
  });

  test("Stamps a profile once after a day, and at every sign-in", async () => {
    const { ctx, getWrites, tables } = makeCtx([stored({}, 25 * HOUR)]);
    // SAFETY: This test controls the asserted value at the framework boundary below.
    const db = fromAny<any, unknown>(ctx);
    const startedAt = Date.now();
    await syncAuthRecords(db, visitor, PAGE_LOAD_SYNC);
    await syncAuthRecords(db, visitor, PAGE_LOAD_SYNC);
    expect(getWrites()).toBe(1);
    expect(tables.userProfiles[0].updatedAt).toBeGreaterThanOrEqual(startedAt);
    await syncAuthRecords(db, visitor);
    expect(getWrites()).toBe(2);
  });

  test.each([
    [{ name: "Old Name" }, { name: "Foo" }],
    [{ email: "old@example.com", emailNormalized: "old@example.com" }, { email: visitor.email }],
    [{ image: "https://images.test/old.png" }, { image: visitor.image }],
    [{ emailNormalized: undefined }, { emailNormalized: visitor.email }],
  ])("Brings a fresh profile up to date when it holds %p", async (held, expected) => {
    const { ctx, getWrites, tables } = makeCtx([stored(held)]);
    // SAFETY: This test controls the asserted value at the framework boundary below.
    const db = fromAny<any, unknown>(ctx);
    await syncAuthRecords(db, visitor, PAGE_LOAD_SYNC);
    expect(tables.userProfiles).toHaveLength(1);
    expect(tables.userProfiles[0]).toMatchObject({ _id: "profile_1", ...expected });
    const writes = getWrites();
    expect(writes).toBeGreaterThan(0);
    await syncAuthRecords(db, visitor, PAGE_LOAD_SYNC);
    expect(getWrites()).toBe(writes);
  });

  test("Still joins a duplicate into a fresh profile", async () => {
    const { ctx, tables } = makeCtx([
      stored({ phoneNumber: "" }),
      stored({ _id: "profile_2", authUserId: "foo", phoneNumber: "+91 99999 22222" }),
    ]);
    await syncAuthRecords(
      // SAFETY: This test controls the asserted value at the framework boundary below.
      fromAny<any, unknown>(ctx),
      { ...visitor, legacyAuthUserId: "foo" },
      PAGE_LOAD_SYNC
    );
    expect(tables.userProfiles).toHaveLength(1);
    expect(tables.userProfiles[0]).toMatchObject({
      _id: "profile_1",
      phoneNumber: "+91 99999 22222",
    });
  });
});
