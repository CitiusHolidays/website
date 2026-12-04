import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Phones ran out of tile memory on the home hero: Chromium rasterises a transform-animated layer at
// the animation's largest scale, and the zoomed window with its trim and pane details filled the
// GPU tile budget. Dropped tiles showed up as a blank header, a broken window on scroll-up and a
// laggy zoom. The window is now resized for real through animated custom properties, so it is
// drawn at its true size. These checks keep any scale transform from creeping back onto it.

const css = readFileSync(join(import.meta.dir, "home.module.css"), "utf8");
const stage = readFileSync(join(import.meta.dir, "WindowStage.js"), "utf8");

const ZOOM_TARGET = /([^{}]+)\{[^{}]*animation(?:-name)?:\s*window-zoom-/g;
const COMMENT = /\/\*[\s\S]*?\*\//g;
const NESTED_WINDOW =
  /className=\{styles\.panel\}>\s*<div className=\{styles\.bezel\}>\s*<div className=\{styles\.windowBox\}>/;
const WINDOW_RULE =
  /(?<=^|[{}])([^{}@]*\.(?:panel|bezel|windowBox|glass|blind|pane)\b[^{}]*)\{([^{}]*)\}/g;
const SCALE_TRANSFORM = /transform:[^;]*scale\(|(?:^|\s)scale:/;
const KEYFRAME_TRANSFORM = /@keyframes window-zoom-[a-z]+ \{[^@]*transform:/;
const REGISTERED = (name: string) => new RegExp(`@property --${name} \\{\\s*syntax: "<`);
const FINAL_FRAME = (name: string) =>
  new RegExp(`@keyframes window-zoom-${name} \\{[\\s\\S]*?100% \\{([^}]*)\\}`);
// A pill radius stays round at any size; every other px length must be written as N px * --win-k.
const FIXED_PX = /(?<![\w.-])-?\d+(?:\.\d+)?px(?! \* var\(--win-k\))/g;
const PILL = "999px";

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

  test("no part of the window is scaled with a transform", () => {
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

  test("the zoom ends on the parked window", () => {
    for (const [name, film] of [
      ["mobile", "0.8"],
      ["tablet", "0.72"],
      ["desktop", "0.72"],
    ]) {
      const last = css.match(FINAL_FRAME(name))?.[1] ?? "";
      expect(last).toContain("--win-k: 1;");
      expect(last).toContain("--win-x: 0vw;");
      expect(last).toContain("--win-y: 0svh;");
      expect(last).toContain(`--film-s: ${film};`);
    }
  });
});
