import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const globals = readFileSync("src/app/globals.css", "utf8");
const TOKEN_BLOCK = /:root\[data-portal\],\s*\.portal-shell \{([\s\S]*?)\n\}/;
const OKLCH = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/;
const block = globals.match(TOKEN_BLOCK)?.[1] ?? "";

function luminance(token: string): number {
  const value = block.match(new RegExp(`--portal-${token}: ([^;]+);`))?.[1] ?? "";
  const parts = value.match(OKLCH);
  if (!parts) {
    throw new Error(`--portal-${token} is not a plain oklch colour: "${value}"`);
  }
  const [lightness, chroma, hue] = parts.slice(1).map(Number);
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.396_337_777_4 * a + 0.215_803_757_3 * b) ** 3;
  const m = (lightness - 0.105_561_345_8 * a - 0.063_854_172_8 * b) ** 3;
  const s = (lightness - 0.089_484_177_5 * a - 1.291_485_548 * b) ** 3;
  const [red, green, blue] = [
    4.076_741_662_1 * l - 3.307_711_591_3 * m + 0.230_969_929_2 * s,
    -1.268_438_004_6 * l + 2.609_757_401_1 * m - 0.341_319_396_5 * s,
    -0.004_196_086_3 * l - 0.703_418_614_7 * m + 1.707_614_701 * s,
  ].map((channel) => Math.min(1, Math.max(0, channel)));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: string, other: string): number {
  const [light, dark] = [luminance(one), luminance(other)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const TEXT_PAIRS = [
  ["ink", "panel"],
  ["ink", "canvas"],
  ["ink", "accent-soft"],
  ["ink", "attention-mark"],
  ["ink-muted", "panel"],
  ["ink-muted", "canvas"],
  ["ink-muted", "accent-soft"],
  ["accent", "panel"],
  ["accent", "canvas"],
  ["accent", "accent-soft"],
  ["attention", "panel"],
  ["attention", "canvas"],
  ["attention", "attention-soft"],
  ["danger", "panel"],
  ["danger", "canvas"],
  ["danger", "danger-soft"],
  ["success", "panel"],
  ["success", "canvas"],
  ["success", "success-soft"],
] as const;

const CONTROL_PAIRS = [
  ["control-line", "panel"],
  ["control-line", "canvas"],
  ["attention-mark", "panel"],
  ["attention-mark", "canvas"],
] as const;

describe("Portal token contract", () => {
  test.each(TEXT_PAIRS)("%s text on %s clears WCAG AA", (ink, ground) => {
    expect(contrast(ink, ground)).toBeGreaterThanOrEqual(4.5);
  });

  test.each(CONTROL_PAIRS)("%s on %s clears the 3:1 control minimum", (edge, ground) => {
    expect(contrast(edge, ground)).toBeGreaterThanOrEqual(3);
  });

  test("the portal has one blue, and the public blue is only a fallback", () => {
    expect(globals.match(/--color-citius-blue: [^;]+;/g)).toEqual([
      "--color-citius-blue: var(--surface-citius-blue, #1a4387);",
      "--color-citius-blue: var(--surface-citius-blue);",
    ]);
    expect(block).toContain("--surface-citius-blue: var(--portal-accent);");
  });
});
