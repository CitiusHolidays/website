import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

const ISSUER = "https://profiles.test";
const LOGIN = {
  email: "asha@example.invalid",
  issuer: ISSUER,
  name: "asha k",
  subject: "asha",
  tokenIdentifier: `${ISSUER}|asha`,
};

function account() {
  const t = convexTest({ modules, schema });
  const asha = t.withIdentity(LOGIN);
  return { asha, name: async () => (await asha.query(api.userProfiles.getMyProfile, {}))?.name, t };
}

describe("the name on a customer's profile", () => {
  test("a name the person typed stays through every later visit and sign-in", async () => {
    const { asha, name, t } = account();
    await asha.mutation(api.userProfiles.ensureMyProfile, {});
    expect(await name()).toBe("asha k");
    await asha.mutation(api.userProfiles.updateMyProfile, { name: "Asha Kulkarni" });
    await asha.mutation(api.userProfiles.ensureMyProfile, {});
    expect(await name()).toBe("Asha Kulkarni");
    await asha.mutation(api.authSync.syncMyAuthIdentity, {});
    await t.mutation(internal.authSync.syncFromIdentity, {
      authUserId: LOGIN.tokenIdentifier,
      email: LOGIN.email,
      name: LOGIN.name,
    });
    expect(await name()).toBe("Asha Kulkarni");
  });

  test("a profile without a name still takes the login's", async () => {
    const { asha, name, t } = account();
    await t
      .withIdentity({ ...LOGIN, name: undefined })
      .mutation(api.userProfiles.ensureMyProfile, {});
    await asha.mutation(api.userProfiles.ensureMyProfile, {});
    expect(await name()).toBe("asha k");
  });
});
