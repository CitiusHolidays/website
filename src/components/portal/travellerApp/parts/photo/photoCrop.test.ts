import { describe, expect, test } from "bun:test";
import {
  headerFrame,
  imagePosition,
  LIST_CARD,
  nameStart,
  PHONE_SCREEN,
  partInHeader,
  partOfPhoto,
  steadied,
} from "./photoCrop";

const WIDE = { height: 1440, width: 2560 };
const TALL = { height: 2400, width: 900 };
const near = (value: number) => expect.closeTo(value, 4);

describe("What a phone keeps of a photo", () => {
  test("A wide photo keeps its height, with the point in the middle", () => {
    expect(partOfPhoto(WIDE, { x: 0.7, y: 0.1 })).toEqual({
      height: 1,
      width: near(0.2587),
      x: near(0.5706),
      y: 0,
    });
  });

  test("A tall photo keeps its width, with the point in the middle", () => {
    expect(partOfPhoto(TALL, { x: 0.1, y: 0.45 })).toEqual({
      height: near(0.8153),
      width: 1,
      x: 0,
      y: near(0.0424),
    });
  });

  test("Near an edge the part stops at the photo's edge", () => {
    expect(partOfPhoto(WIDE, { x: 0, y: 0.5 }).x).toBe(0);
    expect(partOfPhoto(WIDE, { x: 0.95, y: 0.5 }).x).toBeCloseTo(1 - 0.2587, 4);
    expect(partOfPhoto(TALL, { x: 0.5, y: 1 }).y).toBeCloseTo(1 - 0.8153, 4);
  });

  test("A photo in the frame's own shape is kept whole", () => {
    const twice = { height: PHONE_SCREEN.height * 2, width: PHONE_SCREEN.width * 2 };
    expect(partOfPhoto(twice, { x: 0.9, y: 0.9 })).toEqual({ height: 1, width: 1, x: 0, y: 0 });
  });

  test("The list's wide window keeps another part of the same photo", () => {
    const part = partOfPhoto(WIDE, { x: 0.7, y: 0.1 }, LIST_CARD);
    expect(part.width).toBe(1);
    expect(part.height).toBeCloseTo(0.9822, 4);
  });

  test("As an image position it draws that same part, which the point's own percent would not", () => {
    const { width, x } = partOfPhoto(WIDE, { x: 0.7, y: 0.5 });
    const position = imagePosition(partOfPhoto(WIDE, { x: 0.7, y: 0.5 }));
    // How a browser lays out object-position: the share of what does not fit.
    expect(position.x * (1 - width)).toBeCloseTo(x, 6);
    expect(position.x).toBeCloseTo(0.7698, 4);
    expect(position.y).toBe(0.5);
  });
});

describe("What the trip's header shows, by the app's own values", () => {
  /** The app's test photo: a boat low on a lake. */
  const KASHMIR = { ...WIDE, focus: { x: 0.56, y: 0.77 } };
  const PORTRAIT = { height: 1920, width: 1080 };
  const WHOLE = { height: 778, top: 0, width: 402 };
  const LOW = [0.551, 0.56, 0.6, 0.7, 0.8, 0.95, 1];
  const at = (photo: typeof WIDE, y: number) => headerFrame({ ...photo, focus: { x: 0.5, y } });

  test("A low point's photo is drawn shorter and moved up", () => {
    expect(headerFrame(KASHMIR)).toEqual({ height: 612, top: -49, width: 402 });
    expect(at(WIDE, 0.95)).toEqual({ height: 612, top: -159, width: 402 });
    expect(at(PORTRAIT, 0.95)).toEqual({ height: 612, top: -154, width: 402 });
  });

  test("At the line, without a size or without a point it is the whole header", () => {
    expect(at(WIDE, 0.55)).toEqual(WHOLE);
    expect(at(WIDE, 0.551)).toEqual({ height: 612, top: 0, width: 402 });
    expect(headerFrame({ focus: { x: 0.5, y: 0.9 } })).toEqual(WHOLE);
    expect(headerFrame(WIDE)).toEqual(WHOLE);
  });

  test("Every low point stands clear of the words, in the part that is marked", () => {
    for (const photo of [WIDE, PORTRAIT, TALL]) {
      for (const y of LOW) {
        const { height, top } = at(photo, y);
        const part = partInHeader(photo, { x: 0.5, y });
        const down = ((y - part.y) / part.height) * (height + top);
        expect(778 - down).toBeGreaterThanOrEqual(355.5);
        expect(part.y).toBeGreaterThanOrEqual(0);
        expect(part.y + part.height).toBeLessThanOrEqual(1.000_001);
      }
    }
  });

  test("What is cut off above the header is not marked as kept", () => {
    const part = partInHeader(WIDE, KASHMIR.focus);
    expect(part.y).toBeCloseTo(49 / 612, 4);
    expect(part.height).toBeCloseTo(1 - 49 / 612, 4);
    expect(part.x + part.width / 2).toBeCloseTo(0.56, 4);
    expect(partInHeader(WIDE, { x: 0.5, y: 0.5 })).toMatchObject({ height: 1, y: 0 });
  });

  test("A hand that trembles on the line does not switch the frame, and one that goes on does", () => {
    const drag = (from: number, ...to: number[]) => {
      let now = { x: 0.5, y: from };
      return to.map((y) => {
        now = steadied({ x: 0.5, y }, now);
        return now.y > 0.55;
      });
    };
    expect(drag(0.5, 0.549, 0.552, 0.548, 0.555)).toEqual([false, false, false, false]);
    expect(drag(0.5, 0.549, 0.561, 0.548, 0.555, 0.539)).toEqual([false, true, true, true, false]);
  });
});

test("A longer name reaches higher over the photo", () => {
  const starts = ["Kashmir", "Srinagar & Gulmarg", "Bangkok & Pattaya, Thailand"].map((name) =>
    nameStart(name, WIDE, { x: 0.5, y: 0.5 })
  );
  expect(starts).toEqual([...starts].sort((a, b) => b - a));
  expect(new Set(starts).size).toBe(3);
  expect(nameStart("word ".repeat(60), WIDE, { x: 0.5, y: 0.5 })).toBe(0.2);
  // The app's words begin 279 above the header's foot.
  expect(starts[0]).toBeCloseTo(499 / 778, 4);
});
