import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { GET } from "./route";

const ID = "0123456789abcdef0123456789abcdef";
const site = process.env.NEXT_PUBLIC_CONVEX_SITE_URL;
const get = (file: string) =>
  GET(new Request(`https://example.test/trip-photo/${file}`), {
    params: Promise.resolve({ file }),
  });

afterEach(() => {
  process.env.NEXT_PUBLIC_CONVEX_SITE_URL = site;
});

describe("a trip photo's website path", () => {
  test("Serves the file for a day, and keeps it out of search", async () => {
    process.env.NEXT_PUBLIC_CONVEX_SITE_URL = "https://synthetic.convex.site";
    const fetched = spyOn(globalThis, "fetch").mockResolvedValue(new Response("photo"));
    const response = await get(`${ID}.webp`);
    expect(String(fetched.mock.calls[0][0])).toBe(
      `https://synthetic.convex.site/trip-photo?id=${ID}`
    );
    expect(await response.text()).toBe("photo");
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    fetched.mockRestore();
  });

  test("A wrong address asks nothing, and a missing or failed photo is never cached", async () => {
    process.env.NEXT_PUBLIC_CONVEX_SITE_URL = "https://synthetic.convex.site";
    const fetched = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 404 })
    );
    expect((await get("../secrets.webp")).status).toBe(404);
    expect((await get(`${ID}.png`)).status).toBe(404);
    expect(fetched).not.toHaveBeenCalled();
    const missing = await get(`${ID}.webp`);
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBeNull();
    fetched.mockRejectedValue(new Error("down"));
    expect((await get(`${ID}.webp`)).status).toBe(502);
    fetched.mockRestore();
  });
});
