// Draws the link-preview cards in public/social/ from src/data/socialCards.js.
//
//   bun run social-cards:generate
//
// The cards are set in the site's own Poppins and Inter, so they are drawn by Chromium rather than
// librsvg, which only sees system fonts. Fonts load from Google Fonts at generation time, as
// next/font does at build time; the run fails if either font is missing rather than falling back.
// Set PLAYWRIGHT_CHROMIUM_EXECUTABLE to use a Chromium other than Playwright's default.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { SOCIAL_CARDS, socialCardPath } from "../src/data/socialCards.js";

const root = process.cwd();
const WIDTH = 1200;
const HEIGHT = 630;

interface Card {
  headline: string;
  photo?: string;
  photos?: string[];
  position?: string;
  subline: string;
}

async function jpegDataUri(
  relativePath: string,
  width: number,
  height: number,
  position = "attention"
) {
  const buffer = await sharp(join(root, relativePath))
    .resize(width * 2, height * 2, { fit: "cover", position })
    .jpeg({ quality: 90 })
    .toBuffer();
  return `data:image/jpeg;base64,${buffer.toString("base64")}`;
}

function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function photoLayer(card: Card) {
  if (card.photos) {
    const stripWidth = WIDTH / card.photos.length;
    const strips = await Promise.all(
      card.photos.map((photo) => jpegDataUri(photo, Math.ceil(stripWidth), HEIGHT))
    );
    return `<div class="strips">${strips.map((src) => `<img alt="" src="${src}">`).join("")}</div>`;
  }
  if (!card.photo) {
    throw new Error(`The "${card.headline}" card names no photo.`);
  }
  const photoSrc = await jpegDataUri(card.photo, WIDTH, HEIGHT, card.position);
  return `<img alt="" class="photo" src="${photoSrc}">`;
}

async function cardHtml(card: Card, logoSrc: string) {
  return `<!DOCTYPE html>
<html><head>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400&family=Poppins:wght@600&display=block" rel="stylesheet">
<style>
  * { margin: 0; box-sizing: border-box; }
  body { width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: #0b1026; }
  .photo, .strips { position: absolute; inset: 0; width: 100%; height: 100%; }
  .photo { object-fit: cover; }
  .strips { display: flex; gap: 6px; background: #0b1026; }
  .strips img { flex: 1; min-width: 0; height: 100%; object-fit: cover; }
  .shade {
    position: absolute; inset: 0;
    background:
      linear-gradient(to top, rgb(11 16 38 / 0.94) 0%, rgb(11 16 38 / 0.72) 36%, rgb(11 16 38 / 0) 66%),
      linear-gradient(to bottom, rgb(11 16 38 / 0.5) 0%, rgb(11 16 38 / 0) 26%);
  }
  .logo { position: absolute; top: 52px; left: 64px; height: 58px; width: auto; }
  .copy { position: absolute; left: 64px; right: 64px; bottom: 60px; color: #fff; }
  h1 {
    max-width: 17ch; font: 600 66px/1.04 Poppins, sans-serif; letter-spacing: -0.035em;
    text-wrap: balance;
  }
  p {
    margin-top: 20px; max-width: 44ch; font: 400 27px/1.35 Inter, sans-serif;
    color: rgb(255 255 255 / 0.84); text-wrap: pretty;
  }
</style></head>
<body>
  ${await photoLayer(card)}
  <div class="shade"></div>
  <img alt="Citius Holidays" class="logo" src="${logoSrc}">
  <div class="copy">
    <h1>${escapeHtml(card.headline)}</h1>
    <p>${escapeHtml(card.subline)}</p>
  </div>
</body></html>`;
}

const logoBuffer = await sharp(join(root, "src/static/logos/logo-white.webp")).png().toBuffer();
const logo = `data:image/png;base64,${logoBuffer.toString("base64")}`;

const socialDirectory = join(root, "public/social");
mkdirSync(socialDirectory, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
});
async function renderCard(key: string, card: Card) {
  const page = await browser.newPage({
    deviceScaleFactor: 1,
    viewport: { height: HEIGHT, width: WIDTH },
  });
  await page.setContent(await cardHtml(card, logo), { waitUntil: "load" });
  const fontsReady = await page.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check("600 66px Poppins") && document.fonts.check("400 27px Inter");
  });
  if (!fontsReady) {
    throw new Error(`Poppins or Inter did not load for the ${key} card.`);
  }
  const png = await page.screenshot({ type: "png" });
  const out = join(root, "public", socialCardPath(key));
  await sharp(png).jpeg({ mozjpeg: true, quality: 84 }).toFile(out);
  await page.close();
  console.log(`wrote ${out}`);
}

try {
  await Promise.all(Object.entries(SOCIAL_CARDS).map(([key, card]) => renderCard(key, card)));
} finally {
  await browser.close();
}
