import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Phones ran out of tile memory on the home hero: Chrome rasterises every layer of a scale animation
// at the animation's peak scale, and the window used to be three separately animated layers that kept
// that peak resolution after the window parked. Dropped tiles showed up as a blank header, a broken
// window on scroll-up and a laggy zoom. These checks keep the two fixes in place.

const css = readFileSync(join(import.meta.dir, "home.module.css"), "utf8");
const stage = readFileSync(join(import.meta.dir, "WindowStage.js"), "utf8");

const ZOOM_TARGET = /([^{}]+)\{[^{}]*animation(?:-name)?:\s*window-close-/g;
const NESTED_WINDOW =
  /className=\{styles\.panel\}>\s*<div className=\{styles\.bezel\}>\s*<div className=\{styles\.windowBox\}>/;
const SETTLED_PANEL = /\.stage\[data-settled\] \.panel \{\s*transform: none;\s*animation: none;/;
const SETTLED_VIEW_MOBILE =
  /\.stage\[data-settled\] \.videoLayer \{\s*transform: scale\(0\.8\);\s*animation: none;/;
const SETTLED_VIEW_WIDE =
  /@media \(min-width: 768px\) \{\s*\.stage\[data-settled\] \.videoLayer \{\s*transform: scale\(0\.72\);/;
const FINAL_FRAME = {
  close: (name: string) =>
    new RegExp(`@keyframes window-close-${name} \\{[\\s\\S]*?100% \\{\\s*transform: ([^;]+);`),
  view: (name: string) =>
    new RegExp(`@keyframes window-view-${name} \\{[\\s\\S]*?100% \\{\\s*transform: ([^;]+);`),
};

describe("home window stage layer contract", () => {
  test("only the trim panel carries the zoom; the reveal and pane ride inside it", () => {
    const zoomTargets = [...css.matchAll(ZOOM_TARGET)].map((match) => match[1].trim());
    expect(zoomTargets.length).toBe(3);
    for (const selector of zoomTargets) {
      expect(selector).toBe(".panel");
    }
    expect(stage).toMatch(NESTED_WINDOW);
  });

  test("the settled window drops the zoom animations and holds their final frame", () => {
    expect(css).toMatch(SETTLED_PANEL);
    expect(css).toMatch(SETTLED_VIEW_MOBILE);
    expect(css).toMatch(SETTLED_VIEW_WIDE);
    for (const name of ["mobile", "tablet", "desktop"]) {
      expect(css.match(FINAL_FRAME.close(name))?.[1]).toBe("translate(0vw, 0svh) scale(1)");
    }
    expect(css.match(FINAL_FRAME.view("mobile"))?.[1]).toBe("translate(0vw, 0svh) scale(0.8)");
    expect(css.match(FINAL_FRAME.view("tablet"))?.[1]).toBe("translate(0vw, 0svh) scale(0.72)");
    expect(css.match(FINAL_FRAME.view("desktop"))?.[1]).toBe("translate(0vw, 0svh) scale(0.72)");
    expect(stage).toContain('toggleAttribute("data-settled"');
  });
});
