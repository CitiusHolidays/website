import { ARRIVAL_PACK_OFFICES, type ArrivalPack, type PackDay, type PackStop } from "./arrivalPack";
import { HEADING_FONT, LOGO } from "./arrivalPackAssets";

/**
 * The Arrival Pack as one web page file: no script and nothing it must fetch, so it opens with no
 * internet and prints on A4. One template for every trip, set in type alone. The day numbers carry it,
 * on hairlines as in the numbered list of the Services page; one heavy orange line opens the plan, so
 * that the plan leads; flights, hotels and offices are small tables below.
 */

const ESCAPES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);
const html = (value: string) => value.replace(/[&<>"']/g, (letter) => ESCAPES.get(letter) ?? "");
const when = (part: string | number | null, build: (text: string) => string) =>
  part ? build(html(String(part))) : "";

const MADE_ON = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

/** Longer than this, a title is a sentence and is set as one. */
const TITLE_LENGTH = 48;
/** Indian scripts hang from a line that tight letters break, and need taller lines than Latin. */
const INDIAN_SCRIPT = /[\u0900-\u0DFF]/;

function titleClass(title: string) {
  const names = [title.length > TITLE_LENGTH && "long", INDIAN_SCRIPT.test(title) && "indian"];
  const classes = names.filter(Boolean).join(" ");
  return classes && ` class="${classes}"`;
}

/** The office writes a day's stops in one line: "09:00 Old city. 14:30 Fort." */
const NEXT_STOP = /(?<=[.;!?।])\s+(?=\d{1,2}:\d{2}(?:\s|[-–]\d))|\n+/;
const STOP = /^(\d{1,2}:\d{2}(?:\s*(?:[-–]|to)\s*\d{1,2}:\d{2})?)\s+(\S.*)$/;

const RANGE = /\s*(?:[-\u2013]|to)\s*/;

function stopsIn(text: string): PackStop[] {
  return text
    .split(NEXT_STOP)
    .filter((line) => line.trim())
    .map((line) => {
      const [, time, place] = STOP.exec(line.trim()) ?? [];
      return time && place
        ? { text: place, time: time.replace(RANGE, "\u2013") }
        : { text: line, time: null };
    });
}

const stopsOf = ({ stops, text }: PackDay) => stops ?? stopsIn(text);

function words(list: PackStop[]) {
  const lines: string[] = [];
  let stops = "";
  const endStops = () => {
    if (stops) {
      lines.push(`<ul class="stops">${stops}</ul>`);
      stops = "";
    }
  };
  for (const { text, time } of list) {
    if (time) {
      stops += `<li><b>${html(time)}</b><span>${html(text)}</span></li>`;
    } else {
      endStops();
      lines.push(`<p>${html(text)}</p>`);
    }
  }
  endStops();
  return lines.join("");
}

const DAY_NUMBER = /^(days?\s*)(\d.*)$/i;
const DASH = /\s*[-\u2013]\s*/;

/** "Day 2" as a large 2, read aloud in full; "Day 3 to 5" a step smaller, and a day with a name as words. */
function dayLabel(day: string) {
  const [, word = "", number = ""] = DAY_NUMBER.exec(day) ?? [];
  if (!number) {
    return { isWide: true, name: "num name", text: html(day) };
  }
  const isWide = number.length > 2;
  return {
    isWide,
    name: isWide ? "num range" : "num",
    text: `<span class="aloud">${html(word)}</span>${html(number.replace(DASH, "\u2013"))}`,
  };
}

const quiet = (text: string) => when(text, (shown) => `<p class="quiet">${shown}</p>`);

function dayRow(packDay: PackDay) {
  const { date, day, details, title } = packDay;
  const { name, text: label } = dayLabel(day);
  const tag = title ? "p" : "h3";
  const heading = title && `<h3${titleClass(title)}>${html(title)}</h3>`;
  return `<li><div class="first"><${tag} class="${name}">${label}</${tag}>${quiet(date)}</div><div class="what">${heading}${words(stopsOf(packDay))}${quiet(details.join("\u00a0\u00b7 "))}</div></li>`;
}

/** On a phone a date, a time or a long day label needs the row's width, and then every day has it. */
const needsWidth = (day: PackDay) =>
  Boolean(day.date || dayLabel(day.day).isWide || stopsOf(day).some(({ time }) => time));

function plan({ days, planText }: ArrivalPack) {
  const body = planText
    ? `<div class="plan-text">${html(planText)}</div>`
    : `<ol class="rows${days.some(needsWidth) ? " stacked" : ""}">${days.map(dayRow).join("")}</ol>`;
  return `<section class="plan"><h2>Day by day</h2>${body}</section>`;
}

function entries(title: string, list: ArrivalPack["flights"]) {
  if (list.length === 0) {
    return "";
  }
  const rows = list.map(
    ({ day, detail, name }) =>
      `<li><p class="first">${html(day)}</p><div class="what"><p class="entry">${html(name)}</p>${quiet(detail)}</div></li>`
  );
  return `<section class="table"><h2>${title}</h2><ul class="rows">${rows.join("")}</ul></section>`;
}

function offices() {
  const rows = ARRIVAL_PACK_OFFICES.map(
    ({ address, city, dialPhone, displayPhone }) =>
      `<li><p class="first">${html(city)}</p><div class="what"><p><a href="tel:${dialPhone}">${html(displayPhone)}</a></p>${quiet(address)}</div></li>`
  );
  return `<section class="table offices"><h2>Call Citius</h2><ul class="rows">${rows.join("")}</ul></section>`;
}

function facts({ dates, destination, title, travellers }: ArrivalPack) {
  const people = travellers ? `${travellers} traveller${travellers === 1 ? "" : "s"}` : "";
  return [destination === title ? "" : destination, dates, people]
    .map((fact) => when(fact, (shown) => `<p>${shown}</p>`))
    .join("");
}

/** From these many rows on, print sets them closer, so that five days stay on one page and thirty on three. */
const DENSE_ROWS = 7;
const LONG_ROWS = 20;

/**
 * Two left edges carry the page: logo, title, day numbers and headings start on the first, what belongs
 * to a day, flight, hotel or office on the second. All space is one of four steps: `--in` inside a row,
 * `--row` around one, `--col` between columns, `--sec` between sections. Print only changes the steps.
 */
const STYLE = `@font-face{font-family:Poppins;font-weight:600;src:url(${HEADING_FONT}) format("woff2")}
:root{color-scheme:light;--night:#0b1026;--ink:#3b4054;--quiet:#5a6074;--line:#0b102633;--blue:#1a4387;--orange:#f7941d;--in:.5rem;--row:1.25rem;--col:1.5rem;--sec:3.5rem;--side:1.5rem;--first:8.5rem;--time:6.5rem;--body:Inter,-apple-system,"Segoe UI",Roboto,"Noto Sans Devanagari","Nirmala UI",sans-serif}
*{box-sizing:border-box;margin:0;padding:0}ul,ol{list-style:none}
body{background:#fff;color:var(--ink);font:1rem/1.6 var(--body);-webkit-text-size-adjust:100%;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1,h2,h3,.num{font-family:Poppins,var(--body);font-weight:600;color:var(--night)}h1,h2,h3{text-wrap:balance}
p,h1,h3,span,div{overflow-wrap:anywhere;min-width:0}p{text-wrap:pretty}.quiet{color:var(--quiet);font-size:.875rem;line-height:1.5}.aloud{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.page{max-width:calc(56rem + 2*var(--side));margin:auto;padding:var(--side) var(--side) var(--sec)}header img{display:block;width:7.5rem;height:auto}
h1{margin-top:calc(1.5*var(--row));color:var(--blue);font-size:clamp(2.6rem,8.5vw,5rem);line-height:1.04;letter-spacing:-.04em}h1.long{font-size:clamp(1.9rem,4.6vw,3rem);line-height:1.12;letter-spacing:-.03em}
.facts{margin-top:var(--row);color:var(--night);font-size:1.0625rem}section{margin-top:var(--sec)}
.plan{border-top:.5rem solid var(--orange);padding-top:var(--row)}.plan h2{margin-bottom:var(--in);font-size:1.6rem;line-height:1.2;letter-spacing:-.025em}.plan-text{margin-top:var(--row);max-width:42rem;white-space:pre-wrap;color:var(--night);line-height:1.7}
.rows>li{display:grid;grid-template-columns:3.75rem minmax(0,1fr);gap:var(--in) var(--col);align-items:first baseline;padding-block:var(--row);border-bottom:1px solid var(--line)}.rows>li:last-child{border:0}.plan .rows>li:last-child{padding-bottom:0}
.num{color:var(--blue);font-size:2.25rem;line-height:1;letter-spacing:-.05em;font-variant-numeric:tabular-nums}.num.range{white-space:nowrap}.num.name{font-size:1.1rem;line-height:1.3;letter-spacing:-.015em}.first .quiet{margin-top:var(--in)}
.what{display:grid;gap:var(--in);max-width:42rem;align-content:start}.what h3{font-size:1.35rem;line-height:1.25;letter-spacing:-.025em}.what h3.long{font-size:1.1rem;line-height:1.4;letter-spacing:-.015em}
.stops{display:grid;grid-template-columns:var(--time) minmax(0,1fr);gap:var(--in) var(--col)}.stops li{display:contents}.stops b{white-space:nowrap;color:var(--night);font-weight:600;font-variant-numeric:tabular-nums}
.table h2{padding-bottom:var(--in);border-bottom:2px solid var(--night);font-size:1.1rem;line-height:1.3;letter-spacing:-.015em}.table .rows>li{grid-template-columns:minmax(0,1fr);gap:0;padding-block:calc(var(--row)*.6)}.table .first{color:var(--quiet);font-variant-numeric:tabular-nums}.table .what{gap:0}.entry{color:var(--night);font-weight:500}
a{display:inline-block;margin-block:-.3rem;padding-block:.3rem;color:var(--blue);font-weight:600;text-decoration-thickness:1px;text-underline-offset:.25em}footer{margin-top:var(--row);max-width:62ch}
@media screen and (max-width:43.99rem){.stacked.rows>li{grid-template-columns:minmax(0,1fr)}.stacked .first{display:flex;align-items:baseline;gap:var(--col)}.stacked .first .quiet{margin:0}}
@media print,(min-width:44rem){:root{--sec:4.5rem;--side:4rem}.rows>li,.table .rows>li{grid-template-columns:var(--first) minmax(0,1fr);column-gap:var(--col)}.num{font-size:2.6rem}.num.range{font-size:2rem}.what h3:not(.long){font-size:1.6rem}
.table .what{display:flex;flex-wrap:wrap;align-items:baseline;column-gap:var(--col);max-width:none}.offices .what{display:grid;grid-template-columns:10rem minmax(0,1fr)}.facts{display:flex;flex-wrap:wrap;column-gap:calc(2*var(--col))}}
@page{size:A4;margin:12mm 15mm}
@media print{:root{font-size:9.5pt;--in:1mm;--row:3.4mm;--col:5mm;--sec:9mm;--side:0mm}.dense{--row:2.1mm;--sec:7mm}body{line-height:1.45;letter-spacing:-.01em}.quiet{line-height:1.4}.page{max-width:none;padding:0}header img{width:30mm}h1{margin-top:6mm;font-size:40pt}h1.long{font-size:21pt}.facts{font-size:10.5pt}
.plan{border-top-width:1.6mm}.plan h2{font-size:13pt}.num{font-size:20pt}.num.range{font-size:16pt}.packed .num:not(.name){font-size:14pt}.num.name{font-size:10.5pt}.first .quiet{margin-top:1.4mm}.what h3:not(.long){font-size:12pt}.what h3.long,.table h2{font-size:10.5pt}.table h2{border-bottom-width:.4mm}.offices .what{grid-template-columns:32mm minmax(0,1fr)}
.rows>li,.offices,footer{break-inside:avoid}h2{break-after:avoid}.rows>li:nth-child(2),.rows>li:last-child,footer{break-before:avoid}a{text-decoration:none}footer{max-width:none}}
h1.indian,.what h3.indian{letter-spacing:0;line-height:1.4}`;

export function renderArrivalPack(pack: ArrivalPack, now: number) {
  const { days, flights, stays, title } = pack;
  const rows = days.length + flights.length + stays.length;
  const print = [rows >= DENSE_ROWS && "dense", rows >= LONG_ROWS && "packed"].filter(Boolean);
  const [name, madeOn] = [html(title), html(MADE_ON.format(now))];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src data:; img-src data:; style-src 'unsafe-inline'"><meta name="robots" content="noindex"><title>${name}, Arrival Pack</title><style>${STYLE}</style></head>
<body class="${print.join(" ")}"><div class="page"><header><img alt="Citius" src="${LOGO}" width="240" height="85"><h1${titleClass(title)}>${name}</h1><div class="facts">${facts(pack)}</div></header><main>${plan(pack)}${entries("Flights", flights)}${entries("Hotels", stays)}${offices()}</main><footer class="quiet">Downloaded from your Citius Travel Account on ${madeOn}, India time. Plans can change after that, so download it again before you leave.</footer></div></body></html>
`;
}
