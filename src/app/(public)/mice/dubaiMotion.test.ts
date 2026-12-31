import { describe, expect, test } from "bun:test";
import { abraTrip, sceneClock, windowLights } from "./dubaiMotion";

const SECONDS = Array.from({ length: 6000 }, (_, index) => index / 10);

describe("The Dubai scene's clock", () => {
  test("Carries on from where it stopped, however long it was paused", () => {
    const clock = sceneClock();
    clock.tick(1000);
    const before = clock.tick(1050);
    clock.pause();
    expect(clock.tick(900_000)).toBe(before);
    expect(clock.tick(900_050)).toBeCloseTo(before + 0.05);
  });

  test("Does not leap when one frame comes very late", () => {
    const clock = sceneClock();
    clock.tick(0);
    expect(clock.tick(5000)).toBeLessThanOrEqual(0.1);
  });
});

describe("The abra", () => {
  test("Starts and ends out of sight, and turns round only out of sight", () => {
    const visible = SECONDS.filter((second) => {
      const { x } = abraTrip(second);
      return x > 105 && x < 1625;
    });
    expect(abraTrip(0).x).toBe(1625);
    for (const second of visible) {
      expect(abraTrip(second + 0.1).facing).toBe(abraTrip(second).facing);
    }
    // Once in a while: the water is empty for a good part of the time.
    expect(visible.length / SECONDS.length).toBeLessThan(0.7);
  });

  test("Glides the way it faces and never jumps", () => {
    for (const second of SECONDS) {
      const from = abraTrip(second);
      const to = abraTrip(second + 0.1);
      const moved = to.x - from.x;
      expect(Math.abs(moved)).toBeLessThan(2.5);
      if (moved !== 0) {
        expect(Math.sign(moved)).toBe(from.facing);
      }
    }
  });
});

describe("The windows", () => {
  const levels = (second: number) => windowLights(second).filter((_, index) => index % 3 === 2);

  test("Match the still painting when the scene starts", () => {
    expect(levels(0).every((level) => level === 0)).toBe(true);
  });

  test("Change softly, and only now and then", () => {
    let changes = 0;
    for (const second of SECONDS) {
      const now = levels(second);
      const next = levels(second + 0.1);
      const moving = next.filter((level, index) => Math.abs(level - now[index]) > 1e-6);
      changes += moving.length ? 1 : 0;
      for (const [index, level] of next.entries()) {
        expect(Math.abs(level - now[index])).toBeLessThan(0.2);
      }
    }
    expect(changes / SECONDS.length).toBeLessThan(0.2);
  });
});
