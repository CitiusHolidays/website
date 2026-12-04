import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The home hero zoom runs in two phases. Phones ran out of GPU tile memory when the whole zoom was a
// transform: Chromium rasterises a transform-animated layer at the animation's largest scale, and
// dropped tiles showed up as a blank header and a broken window on scroll-up. So most of the zoom
// resizes the window for real through animated custom properties. Redrawing the full-screen window
// every frame made the first scroll lag, though, so the opening plays a bounded compositor transform
// over a held layout and hands over to the resize at the same frame. These checks keep that split:
// a bounded, finished transform for the opening and no transform scaling anywhere else.

const css = readFileSync(join(import.meta.dir, "home.module.css"), "utf8");
const stage = readFileSync(join(import.meta.dir, "WindowStage.js"), "utf8");

const BREAKPOINTS = [
  ["mobile", "0.8"],
  ["tablet", "0.72"],
  ["desktop", "0.72"],
] as const;
// The opening transform ends, and the resize starts, at this point of the track.
const HANDOVER_RANGE = "contain 40.8%";
// The largest opening scale measured inside the phone tile budget is desktop's 3.34.
const MAX_OPENING_SCALE = 3.4;

const ZOOM_TARGET = /([^{}]+)\{[^{}]*animation(?:-name)?:\s*window-zoom-/g;
const COMMENT = /\/\*[\s\S]*?\*\//g;
const NESTED_WINDOW =
  /className=\{styles\.panel\}>\s*<div className=\{styles\.bezel\}>\s*<div className=\{styles\.windowBox\}>/;
const WINDOW_RULE =
  /(?<=^|[{}])([^{}@]*\.(?:panel|bezel|windowBox|glass|blind|pane)\b[^{}]*)\{([^{}]*)\}/g;
const SCALE_TRANSFORM = /transform:[^;]*scale\(|(?:^|\s)scale:/;
const KEYFRAME_TRANSFORM = /@keyframes window-zoom-[a-z]+ \{[^@]*transform:/;
const REGISTERED = (name: string) => new RegExp(`@property --${name} \\{\\s*syntax: "<`);
const KEYFRAMES = (name: string) => new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`);
const FRAME = /([\d.]+%(?:,\s*[\d.]+%)*) \{([^}]*)\}/g;
const NUMBER = (decls: string, prop: string) =>
  Number(decls.match(new RegExp(`--${prop}:\\s*(-?[\\d.]+)`))?.[1]);
const TRANSFORM = /transform: translate\((-?[\d.]+)vw, (-?[\d.]+)svh\) scale\((-?[\d.]+)\);/;
// A pill radius stays round at any size; every other px length must be written as N px * --win-k.
const FIXED_PX = /(?<![\w.-])-?\d+(?:\.\d+)?px(?! \* var\(--win-k\))/g;
const PILL = "999px";

const frames = (name: string) =>
  [...(css.match(KEYFRAMES(name))?.[1] ?? "").matchAll(FRAME)].map(([, selector, body]) => ({
    body,
    selector,
  }));
const transformOf = (body: string) => {
  const [, x, y, s] = body.match(TRANSFORM) ?? [];
  return { s: Number(s), x: Number(x), y: Number(y) };
};
const ruleBody = (selector: string) =>
  [...css.matchAll(/(?<=^|[{}])\s*([^{}@]+)\{([^{}]*)\}/g)]
    .filter(([, sel]) => sel.replace(COMMENT, "").trim() === selector)
    .map(([, , body]) => body);

describe("home window stage rendering contract", () => {
  test("the zoom animates the window's custom properties on the trim panel only", () => {
    const zoomTargets = [...css.matchAll(ZOOM_TARGET)].map((match) =>
      match[1].replace(COMMENT, "").trim()
    );
    expect(zoomTargets).toEqual([".panel", ".panel", ".panel"]);
    for (const name of ["win-k", "win-x", "win-y", "film-s", "film-x", "film-y", "blind"]) {
      expect(css).toMatch(REGISTERED(name));
    }
    expect(css).not.toMatch(KEYFRAME_TRANSFORM);
    expect(stage).toMatch(NESTED_WINDOW);
  });

  test("outside the opening keyframes no part of the window is scaled with a transform", () => {
    for (const [, selector, body] of css.matchAll(WINDOW_RULE)) {
      expect(`${selector.trim()} ${SCALE_TRANSFORM.test(body)}`).toBe(`${selector.trim()} false`);
    }
  });

  test("every fixed length on the live window grows with the zoom", () => {
    for (const [, selector, body] of css.matchAll(WINDOW_RULE)) {
      const fixed = (body.match(FIXED_PX) ?? []).filter((length) => length !== PILL);
      expect(`${selector.trim()}: ${fixed}`).toBe(`${selector.trim()}: `);
    }
  });

  test("the opening transform is bounded, ends at the handover and stays attached to scroll", () => {
    const [panel] = ruleBody(".panel").filter((body) => body.includes("panel-zoom-mobile"));
    const [film] = ruleBody(".videoLayer").filter((body) => body.includes("film-zoom-mobile"));
    for (const body of [panel, film]) {
      expect(body).toContain(`contain 0% ${HANDOVER_RANGE}`);
      // A forwards fill would keep the transform in effect, and its scale in the raster, after the
      // opening.
      expect(body).toContain("-zoom-mobile linear backwards");
    }
    // The compiled shorthand otherwise gives the list a 0s duration, which detaches it from scroll.
    expect(panel).toContain("animation-duration: auto;");
    // The resize starts where the transform ends, so its backwards fill holds the handover layout
    // through the opening.
    expect(panel).toContain(`${HANDOVER_RANGE} contain 68%,`);
    for (const [name] of BREAKPOINTS) {
      const scales = frames(`panel-zoom-${name}`).map(({ body }) => transformOf(body).s);
      expect(scales.length).toBeGreaterThan(1);
      expect(Math.max(...scales)).toBeLessThan(MAX_OPENING_SCALE);
    }
  });

  test("the opening hands over to the resize at the same frame", () => {
    for (const [name] of BREAKPOINTS) {
      const zoom = frames(`window-zoom-${name}`);
      // The resize's first frame is the handover frame, held through the opening.
      expect(zoom[0].selector).toBe("0%");
      const held = zoom[0].body;
      const panelEnd = transformOf(frames(`panel-zoom-${name}`).at(-1)?.body ?? "");
      expect(panelEnd).toEqual({ s: 1, x: 0, y: 0 });
      const filmEnd = transformOf(frames(`film-zoom-${name}`).at(-1)?.body ?? "");
      const k = NUMBER(held, "win-k");
      expect(filmEnd.x).toBeCloseTo(NUMBER(held, "film-x") * k, 3);
      expect(filmEnd.y).toBeCloseTo(NUMBER(held, "film-y") * k, 3);
      expect(filmEnd.s).toBeCloseTo(NUMBER(held, "film-s") * k, 3);
    }
  });

  test("the zoom ends on the parked window", () => {
    for (const [name, film] of BREAKPOINTS) {
      const last = frames(`window-zoom-${name}`).at(-1);
      expect(last?.selector).toBe("100%");
      expect(last?.body).toContain("--win-k: 1;");
      expect(last?.body).toContain("--win-x: 0vw;");
      expect(last?.body).toContain("--win-y: 0svh;");
      expect(last?.body).toContain(`--film-s: ${film};`);
    }
  });
});
