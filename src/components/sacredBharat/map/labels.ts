import { clamp } from "./camera";
import type { Box } from "./types";

/** Names of places, as ordinary text over the map. A name that has no room is not shown. */

interface Spot {
  radius: number;
  x: number;
  y: number;
}

interface Size {
  height: number;
  width: number;
}

const EDGE = 4;

const touches = (one: Box, other: Box) =>
  one.x < other.x + other.width &&
  other.x < one.x + one.width &&
  one.y < other.y + other.height &&
  other.y < one.y + one.height;

function sidesOf({ radius, x, y }: Spot, { height, width }: Size): Box[] {
  const gap = radius * 1.9 + 4;
  const [right, left, middle] = [x + gap, x - gap - width, x - width / 2];
  const spots = [
    [right, y - height / 2],
    [left, y - height / 2],
    [middle, y + radius * 1.8],
    [middle, y - radius * 3.4 - height],
    [right, y - height - radius * 0.4],
    [left, y - height - radius * 0.4],
    [right, y + radius * 0.5],
    [left, y + radius * 0.5],
  ];
  return spots.map(([boxX, boxY]) => ({ height, width, x: boxX, y: boxY }));
}

export function createLabels(host: HTMLElement, classes: { chosen: string; name: string }) {
  const layer = host.ownerDocument.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = "position:absolute;inset:0;overflow:hidden;pointer-events:none";
  host.append(layer);
  const tags = new Map<string, HTMLElement>();
  const sizes = new Map<string, Size>();

  const tagFor = (id: string, name: string, className: string) => {
    const known = tags.get(id);
    const tag = known ?? layer.ownerDocument.createElement("span");
    if (!known) {
      tag.textContent = name;
      layer.append(tag);
      tags.set(id, tag);
    }
    if (tag.className !== className) {
      tag.className = className;
    }
    const key = `${id} ${className}`;
    const size = sizes.get(key) ?? { height: tag.offsetHeight, width: tag.offsetWidth };
    sizes.set(key, size);
    return { size, tag };
  };
  const put = (tag: HTMLElement, box: Box) => {
    tag.style.transform = `translate(${Math.round(box.x)}px,${Math.round(box.y)}px)`;
  };

  return {
    /** Names measured before the web font arrived are measured again. */
    forgetSizes: () => sizes.clear(),
    remove: () => layer.remove(),
    show({
      chosen,
      nameOf,
      names,
      size,
      spotOf,
      taken,
    }: {
      chosen: string | null;
      nameOf: (id: string) => string | null;
      names: readonly string[];
      size: Size;
      spotOf: (id: string) => Spot | null;
      taken: Box[];
    }) {
      const shown = new Set<string>();
      const used = [...taken];
      const isFree = (box: Box) =>
        box.x > EDGE &&
        box.y > EDGE &&
        box.x + box.width < size.width - EDGE &&
        box.y + box.height < size.height - EDGE &&
        !used.some((other) => touches(box, other));

      const place = (
        id: string,
        className: string,
        boxFor: (spot: Spot, own: Size) => Box | null
      ) => {
        const spot = spotOf(id);
        const name = nameOf(id);
        if (!(spot && name) || shown.has(id)) {
          return;
        }
        const { size: own, tag } = tagFor(id, name, className);
        const box = boxFor(spot, own);
        if (box) {
          put(tag, box);
          used.push(box);
          shown.add(id);
        }
      };
      const isInside = ({ x, y }: Spot) => x >= 0 && y >= 0 && x <= size.width && y <= size.height;

      if (chosen) {
        place(chosen, classes.chosen, ({ radius, x, y }, own) => {
          const above = y - radius * 3 - own.height - 8;
          return {
            ...own,
            x: clamp(6, x - own.width / 2, size.width - own.width - 6),
            y: above > EDGE ? above : y + radius * 2 + 10,
          };
        });
      }
      for (const id of names) {
        place(id, classes.name, (spot, own) =>
          isInside(spot) ? (sidesOf(spot, own).find(isFree) ?? null) : null
        );
      }
      for (const [id, tag] of tags) {
        tag.style.opacity = shown.has(id) ? "1" : "0";
      }
    },
  };
}
