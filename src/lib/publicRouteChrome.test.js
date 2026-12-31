import { describe, expect, it } from "bun:test";
import { hasConcierge, isStandalonePublicRoute } from "./publicRouteChrome";

describe("isStandalonePublicRoute", () => {
  it("keeps the event photo booth standalone without matching unrelated routes", () => {
    expect(isStandalonePublicRoute("/photo-booth")).toBe(true);
    expect(isStandalonePublicRoute("/photo-booth/")).toBe(true);
    expect(isStandalonePublicRoute("/photo-booth?event=qr")).toBe(true);
    expect(isStandalonePublicRoute("/photo-booths")).toBe(false);
  });

  it("preserves the normal public chrome everywhere else", () => {
    expect(isStandalonePublicRoute("/")).toBe(false);
    expect(isStandalonePublicRoute("/pilgrimage")).toBe(false);
    expect(isStandalonePublicRoute("/sacred-bharat")).toBe(false);
    expect(isStandalonePublicRoute("/sacred-bharat/places")).toBe(false);
  });

  it("leaves the chat button off the game and keeps it on the other pages", () => {
    for (const path of ["/sacred-bharat", "/sacred-bharat/places", "/photo-booth"]) {
      expect(hasConcierge(path)).toBe(false);
    }
    for (const path of ["/", "/pilgrimage", "/sacred-bharati"]) {
      expect(hasConcierge(path)).toBe(true);
    }
  });
});
