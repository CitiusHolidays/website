import { describe, expect, test } from "bun:test";
import { portalMotionTransition, resolveMotionUITransition } from "@/lib/portal/portalMotion";

describe("PortalMotion theme helpers", () => {
  test("PortalMotionTransition uses calm opacity fades when reduced motion is preferred", () => {
    expect(portalMotionTransition(true)).toEqual({ duration: 0.3, ease: "linear" });
  });

  test("PortalMotionTransition resolves spring tokens for full motion", () => {
    const transition = portalMotionTransition(false, undefined, "snap");
    expect(transition).toMatchObject({
      damping: expect.any(Number),
      duration: 0.15,
      stiffness: expect.any(Number),
      type: "spring",
    });
  });

  test("ResolveMotionUITransition includes opacity channel from theme token", () => {
    const transition = resolveMotionUITransition("ui");
    expect(transition.opacity).toEqual({
      duration: 0.3,
      ease: "linear",
      inherit: true,
      type: "tween",
    });
  });
});
