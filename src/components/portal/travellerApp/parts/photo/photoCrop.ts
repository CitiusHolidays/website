/**
 * What a phone keeps of a trip's photo. The app follows this same rule: the photo fills the frame,
 * and the chosen point stands in the middle of it, unless that would show past the photo's edge.
 *
 *   scale = max(frame.width / photo.width, frame.height / photo.height)
 *   part.width = frame.width / (photo.width * scale), part.height likewise
 *   part.x = clamp(focus.x - part.width / 2, 0, 1 - part.width), part.y likewise
 *
 * A percent image position in CSS or expo-image is another rule: 80% there puts the photo's 80%
 * line on the frame's 80% line, not in its middle. `imagePosition` turns a part into that percent.
 */

export interface Focus {
  x: number;
  y: number;
}

export interface Size {
  height: number;
  width: number;
}

/** A part of the photo, as shares of its width and height from the top left. */
export type PhotoPart = Focus & Size;

/** The phone the office sees, and the photo's window on a trip in the list, in the app's points. */
export const PHONE_SCREEN: Size = { height: 874, width: 402 };
export const LIST_CARD: Size = { height: 200, width: 362 };

const between = (value: number, least: number, most: number) =>
  Math.min(most, Math.max(least, value));

/** A share of the photo, however far a pointer or a key went. */
export const insidePhoto = ({ x, y }: Focus): Focus => ({
  x: between(x, 0, 1),
  y: between(y, 0, 1),
});

export function partOfPhoto(photo: Size, focus: Focus, frame: Size = PHONE_SCREEN): PhotoPart {
  const scale = Math.max(frame.width / photo.width, frame.height / photo.height);
  const width = Math.min(1, frame.width / (photo.width * scale));
  const height = Math.min(1, frame.height / (photo.height * scale));
  return {
    height,
    width,
    x: between(focus.x - width / 2, 0, 1 - width),
    y: between(focus.y - height / 2, 0, 1 - height),
  };
}

/** The same part as `object-position` says it, from 0 to 1. A side that fits whole has no choice. */
export function imagePosition({ height, width, x, y }: PhotoPart): Focus {
  return { x: width < 1 ? x / (1 - width) : 0.5, y: height < 1 ? y / (1 - height) : 0.5 };
}

/**
 * The trip page's header in the app, the same for every photo, and what it does with a low point. The
 * rule and its numbers are the app's own `headerFrame` (citius-app, branch work/citius-b3/trip-head at
 * 1dd4bf26, not merged yet): change them here only together with it.
 */
export const TRIP_HEADER: Size = { height: 778, width: 402 };
/** From this far down, what must stay in view would stand behind the header's words. */
const LOW_FOCUS = 0.55;
/** How tall such a photo is drawn, as a share of the header. */
const LOW_PHOTO = 612 / 778;
/** Where its point stands at least: this far above the header's foot, clear of the words. */
const ABOVE_WORDS = 356;
/** Where the words begin, above the header's foot, under a name of one line. */
const WORDS = 279;

/**
 * The frame the trip's header gives its photo, and how far down the header that starts. It is the whole
 * header, but for a low point: that photo is drawn shorter and moved up until the point is clear of the
 * words. Everything that draws the header takes its frame from here.
 */
export function headerFrame({
  focus,
  height,
  width,
}: Partial<Size> & { focus?: Focus }): Size & { top: number } {
  if (!(focus && height && width) || focus.y <= LOW_FOCUS) {
    return { ...TRIP_HEADER, top: 0 };
  }
  const frame = { ...TRIP_HEADER, height: Math.round(TRIP_HEADER.height * LOW_PHOTO) };
  const part = partOfPhoto({ height, width }, focus, frame);
  const down = ((focus.y - part.y) / part.height) * frame.height;
  return { ...frame, top: Math.min(0, Math.round(TRIP_HEADER.height - ABOVE_WORDS - down)) };
}

export const isLow = ({ y }: Focus) => y > LOW_FOCUS;

/** What the header shows of the photo: the part in its frame, less what stands above the header's edge. */
export function partInHeader(photo: Size, focus: Focus): PhotoPart {
  const frame = headerFrame({ ...photo, focus });
  const part = partOfPhoto(photo, focus, frame);
  const cut = (-frame.top / frame.height) * part.height;
  return { ...part, height: part.height - cut, y: part.y + cut };
}

/** How far past the line between the two frames a hand has to go before the frame changes. */
const SLACK = 0.01;

/** A dragged point, held at that line for a moment: a hand that rests on it would switch the frame to and fro. */
export function steadied(to: Focus, before: Focus): Focus {
  const beyond = to.y - LOW_FOCUS;
  if (isLow(to) === isLow(before) || Math.abs(beyond) >= SLACK) {
    return to;
  }
  return { ...to, y: isLow(before) ? LOW_FOCUS + 0.001 : LOW_FOCUS };
}

const NAME_LINE = 13;
const SPACES = /\s+/;

/**
 * Where the trip's name begins, as a share of what the header shows of the photo: the name stands low,
 * and each more line of it reaches higher. A line holds about 13 letters. From 1 on, the photo ends
 * above the name.
 */
export function nameStart(name: string, photo: Size, focus: Focus) {
  let lines = 1;
  let used = 0;
  for (const word of name.trim().split(SPACES)) {
    if (used > 0 && used + 1 + word.length > NAME_LINE) {
      lines += 1;
      used = word.length;
    } else {
      used += (used > 0 ? 1 : 0) + word.length;
    }
  }
  const { height, top } = headerFrame({ ...photo, focus });
  return Math.max(0.2, (TRIP_HEADER.height - WORDS - 60 * (lines - 1)) / (height + top));
}
