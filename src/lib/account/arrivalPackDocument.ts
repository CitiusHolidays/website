import { ARRIVAL_PACK_OFFICES, type ArrivalPack } from "./arrivalPack";
import { LOGO_ON_BLUE, LOGO_ON_WHITE } from "./arrivalPackLogo";

/**
 * The Arrival Pack as one web page file: no script, no font, picture or link it must fetch, so it
 * opens with no internet and prints on A4.
 */
export type PackLook = "engraving" | "folder" | "sheet";
const PACK_LOOK: PackLook = "engraving";

const DAY_WORD = /^day\s+/i;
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

function plan(pack: ArrivalPack, look: PackLook) {
  const label = (day: string) => (look === "sheet" ? day.replace(DAY_WORD, "") : day);
  if (pack.planText) {
    return `<p class="plan-text">${html(pack.planText)}</p>`;
  }
  const days = pack.days.map(
    ({ day, details, text, title }) =>
      `<li><p class="day">${html(label(day))}</p><div><h3>${html(title || day)}</h3>${when(text, (words) => `<p>${words}</p>`)}${when(details.join(", "), (words) => `<p class="small">${words}</p>`)}</div></li>`
  );
  return `<ol class="days">${days.join("")}</ol>`;
}

function entries(title: string, list: ArrivalPack["flights"]) {
  if (list.length === 0) {
    return "";
  }
  const rows = list.map(
    ({ day, detail, name }) =>
      `<li><span class="day">${html(day)}</span><strong>${html(name)}</strong>${when(detail, (words) => `<span class="small">${words}</span>`)}</li>`
  );
  return `<section class="entries"><h2>${title}</h2><ul>${rows.join("")}</ul></section>`;
}

function offices() {
  const rows = ARRIVAL_PACK_OFFICES.map(
    ({ address, city, dialPhone, displayPhone }) =>
      `<li><strong>${html(city)}</strong><a href="tel:${dialPhone}">${html(displayPhone)}</a><span class="small">${html(address)}</span></li>`
  );
  return `<section class="entries offices"><h2>Call Citius</h2><ul>${rows.join("")}</ul></section>`;
}

const BASE = `*{box-sizing:border-box;margin:0;padding:0}ul,ol{list-style:none}
body{font:16px/1.6 Inter,-apple-system,"Segoe UI",Roboto,sans-serif;color:#0f172a;-webkit-text-size-adjust:100%}
h1,h2,h3{font-family:Poppins,"Avenir Next","Segoe UI",Roboto,sans-serif;font-weight:600;letter-spacing:-.02em;line-height:1.15;text-wrap:balance}
h2{font-size:1.45rem}h3{font-size:1.05rem;line-height:1.35}
p{text-wrap:pretty;overflow-wrap:anywhere}a{color:inherit}.small{display:block;font-size:.875rem;color:#526078}
.plan-text{white-space:pre-wrap}main{max-width:60rem;margin:auto;padding:0 1.25rem}
.made{margin:2.5rem 0;font-size:.8125rem;color:#526078}
@page{size:A4;margin:14mm}
@media print{body{font-size:10.5pt;background:#fff!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}main{max-width:none;padding:0}li,.entries{break-inside:avoid}.offices ul{grid-template-columns:repeat(3,1fr)!important}.made{margin:5mm 0 0}h2{break-after:avoid}}`;

const waves = Array.from({ length: 13 }, (_, row) => {
  const y = 14 + row * 11;
  const swell = 5 + row * 0.9;
  const curves = Array.from({ length: 12 }, () => `q50 ${-swell} 100 0t100 0`).join("");
  return `<path d="M0 ${y}${curves}" stroke-width="${(0.7 + row * 0.42).toFixed(2)}"/>`;
}).join("");
const WAVES = `<svg class="waves" viewBox="0 0 1200 160" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><g fill="none" stroke="#fdfbf6">${waves}</g></svg>`;

const LOOKS = {
  engraving: {
    css: `body{background:#fdfbf6}header{position:relative;overflow:hidden;background:#102a83;color:#fff;padding:2rem 1.25rem 10rem;text-align:center}
header img{width:104px;margin-bottom:2.75rem}h1{font-weight:500;font-size:clamp(2.1rem,6vw,3.6rem);max-width:18ch;margin:auto}
header p{margin-top:.9rem;color:#dfe6fb}.waves{position:absolute;inset:auto 0 0;width:100%;height:9rem}
main>section{margin-top:3rem}.days{margin-top:1.25rem;border-top:1px solid #0f172a24}
.days li{display:grid;grid-template-columns:5.5rem 1fr;gap:1rem;padding:1.15rem 0;border-bottom:1px solid #0f172a24}.day{color:#8a3500;font-weight:600}
.days h3+p{margin-top:.25rem}.days .small{margin-top:.35rem}.pair{display:grid;gap:2.5rem;grid-template-columns:repeat(auto-fit,minmax(17rem,1fr))}
.entries ul{margin-top:.9rem}.entries li{padding:.8rem 0;border-top:1px solid #0f172a24}.entries li>*{display:block}
.offices{background:#0c112b;color:#fff;border-radius:1.5rem;padding:1.75rem}.offices ul{display:grid;gap:1.25rem;grid-template-columns:repeat(auto-fit,minmax(13rem,1fr))}
.offices li{border:0;padding:0}.offices a{color:#f7941d;font-weight:600}.offices .small{color:#ffffffb8}
@media print{header{padding:8mm 6mm 26mm;border-radius:4mm}header img{margin-bottom:6mm}.waves{height:22mm}h1{font-size:26pt}main>section{margin-top:6mm}.days li{padding:2.6mm 0}.offices{padding:5mm}}`,
    head: (pack: ArrivalPack) =>
      `<header><img alt="Citius" src="${LOGO_ON_BLUE}"><h1>${html(pack.title)}</h1><p>${facts(pack)}</p>${WAVES}</header>`,
  },
  folder: {
    css: `body{background:#e9dfc8}main{padding-top:1.25rem}header{display:grid;gap:1.5rem;background:#f7941d;color:#0c112b;border-radius:1.5rem;padding:1.5rem 1.75rem 2rem}
header img{width:92px;background:#fff;border-radius:.6rem;padding:.4rem .6rem}h1{font-size:clamp(2.3rem,8vw,4.75rem);line-height:.98;letter-spacing:-.045em}
header p{font-weight:600}main>section{margin-top:1rem}main>section>h2{padding:1rem .5rem .75rem}
.days{display:grid;gap:1rem;grid-template-columns:repeat(auto-fill,minmax(16.5rem,1fr))}
.days li{background:#fffdf7;border-radius:1.25rem;padding:1.25rem 1.35rem;display:flex;flex-direction:column;gap:1.1rem}
.days .day{align-self:flex-start;background:#102a83;color:#fff;border-radius:99px;padding:.2rem .8rem;font-weight:600;font-size:.875rem}
.days h3+p{margin-top:.4rem;font-size:.9375rem}.days .small{margin-top:.6rem;padding-top:.6rem;border-top:2px dashed #d9cba6}.plan-text{background:#fffdf7;border-radius:1.25rem;padding:1.5rem}
.pair{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(16.5rem,1fr))}.entries{background:#fffdf7;border-radius:1.25rem;padding:1.4rem}
.entries li{display:grid;padding:.7rem 0;border-top:2px dashed #d9cba6}.entries h2{margin-bottom:.8rem;font-size:1.2rem}.entries .day{font-size:.875rem;color:#8a3500}
.offices{background:#102a83;color:#fff}.offices li{border-color:#ffffff40}.offices .small{color:#ffffffc4}
@media print{main{padding-top:0}header{padding:6mm}h1{font-size:34pt}.days{grid-template-columns:1fr 1fr;gap:4mm}.days li,.entries{border:1px solid #d9cba6}.made{margin:6mm 0}}`,
    head: (pack: ArrivalPack) =>
      `<header><img alt="Citius" src="${LOGO_ON_WHITE}"><h1>${html(pack.title)}</h1><p>${facts(pack)}</p></header>`,
  },
  sheet: {
    css: `body{background:#fff}main{padding-top:2rem}header{display:grid;grid-template-columns:1fr auto;gap:1rem 2rem;align-items:end;border-bottom:3px solid #0f172a;padding-bottom:1.25rem}
header img{width:88px;grid-column:2;grid-row:1}h1{font-size:clamp(1.7rem,4.5vw,2.6rem)}header p{grid-column:1/-1;font-weight:500}
main>section{margin-top:2rem}.days{margin-top:.5rem}
.days li{display:grid;grid-template-columns:4rem 1fr;border-bottom:1px solid #0f172a33;padding:.8rem 0}
.days .day{font:600 2.1rem/1 Poppins,"Avenir Next","Segoe UI",sans-serif;letter-spacing:-.05em}
.days p{font-size:.9375rem}.pair{display:grid;gap:2rem;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))}
.entries h2{font-size:1.1rem;border-bottom:2px solid #0f172a;padding-bottom:.35rem}.entries li{display:grid;grid-template-columns:4.2rem 1fr;column-gap:.6rem;padding:.55rem 0;border-bottom:1px solid #0f172a33;font-size:.9375rem}
.entries .small{grid-column:2}.offices ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));column-gap:2rem}.offices li{display:block}.offices a{display:block}
@media print{main{padding-top:0}main>section{margin-top:6mm}}`,
    head: (pack: ArrivalPack) =>
      `<header><h1>${html(pack.title)}</h1><img alt="Citius" src="${LOGO_ON_WHITE}"><p>${facts(pack)}</p></header>`,
  },
} satisfies Record<PackLook, { css: string; head: (pack: ArrivalPack) => string }>;

function facts({ dates, destination, title, travellers }: ArrivalPack) {
  const people = travellers ? `${travellers} traveller${travellers === 1 ? "" : "s"}` : "";
  return [destination === title ? "" : destination, dates, people]
    .filter(Boolean)
    .map(html)
    .join(" · ");
}

export function renderArrivalPack(pack: ArrivalPack, now: number, look: PackLook = PACK_LOOK) {
  const { css, head } = LOOKS[look];
  const pair = entries("Flights", pack.flights) + entries("Hotels", pack.stays);
  const header = head(pack);
  const outside = look === "engraving" ? header : "";
  const inside = look === "engraving" ? "" : header;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><meta name="robots" content="noindex"><title>${html(pack.title)}, Arrival Pack</title><style>${BASE}${css}</style></head>
<body>${outside}<main>${inside}<section><h2>Day by day</h2>${plan(pack, look)}</section>${when(pair ? "yes" : "", () => `<section class="pair">${pair}</section>`)}${offices()}<p class="made">Downloaded from your Citius Travel Account on ${html(MADE_ON.format(now))}, India time. Plans can change after that, so download it again before you leave.</p></main></body></html>
`;
}
