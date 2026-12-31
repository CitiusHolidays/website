import { describe, expect, test } from "bun:test";
import { abraTrip, planeTrip, sceneClock, windowLights } from "./dubaiMotion";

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

// The painting pixels a visitor sees: a 1440 x 900 window, and a 390 x 844 phone.
describe.each([
  ["a desktop", 84, 1588],
  ["a phone", 619, 1053],
])("The plane on %s", (_, left, right) => {
  const plane = (second: number) => planeTrip(second, left, right);
  const inSight = (second: number) => {
    const { x } = plane(second);
    return x > left - 40 && x < right + 40;
  };
  const crossing = SECONDS.filter((second) => second < 60 && inSight(second));
  const [entered] = crossing;
  const gone = crossing.at(-1) ?? 0;

  test("Is out of sight at first and on its way within two seconds", () => {
    expect(inSight(0)).toBe(false);
    expect(entered).toBeLessThan(2);
  });

  test("Crosses the whole view unhurried, behind the tower and clear of header and card", () => {
    const took = gone - entered;
    expect(took).toBeGreaterThan(9);
    expect(took).toBeLessThan(20);
    expect(plane(entered).x).toBeLessThan(left);
    expect(plane(gone).x).toBeGreaterThan(right);
    for (const second of crossing) {
      expect(plane(second).y).toBeGreaterThan(100);
      expect(plane(second).y).toBeLessThan(230);
    }
  });

  test("Leaves the sky empty for a while, then comes back the other way", () => {
    const back = SECONDS.find((second) => second > 60 && inSight(second)) ?? 0;
    expect(back - gone).toBeGreaterThan(40);
    expect(back).toBeLessThan(90);
    expect(plane(back + 5).facing).toBe(-1);
    expect(plane(back + 5).x).toBeLessThan(plane(back).x);
  });

  test("Glides the way it faces, never jumps, and turns round only out of sight", () => {
    for (const second of SECONDS) {
      const from = plane(second);
      const to = plane(second + 0.1);
      expect(Math.hypot(to.x - from.x, to.y - from.y)).toBeLessThan(10);
      if (to.x !== from.x && to.facing === from.facing) {
        expect(Math.sign(to.x - from.x)).toBe(from.facing);
      }
      if (to.facing !== from.facing) {
        expect(inSight(second)).toBe(false);
      }
    }
  });

  test("Carries on from the same spot after a pause", () => {
    const clock = sceneClock();
    let seconds = 0;
    for (let now = 0; now <= 5000; now += 50) {
      seconds = clock.tick(now);
    }
    clock.pause();
    expect(inSight(seconds)).toBe(true);
    expect(plane(clock.tick(600_000))).toEqual(plane(seconds));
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
