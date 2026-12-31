import { expect, test } from "@playwright/test";

const HEX_COLOR_PATTERN = /^#[\da-f]{6}$/i;
const BILLING_POLICY_URL = /\/policies\?view=billing$/;
const PILGRIMAGE_CALLBACK_URL = /\/contact\?intent=pilgrimage-callback$/;
const PILGRIMAGE_ENQUIRY_URL = /\/contact\?intent=pilgrimage-enquiry$/;

function channelLuminance(channel: number) {
  const value = channel / 255;
  return value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function parseRgb(value: string) {
  if (HEX_COLOR_PATTERN.test(value)) {
    return [1, 3, 5].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16));
  }
  const channels = value
    .match(/[\d.]+/g)
    ?.slice(0, 3)
    .map(Number);
  if (channels?.length !== 3) {
    throw new Error(`Expected computed RGB color, received ${value}`);
  }
  return channels;
}

function contrastRatio(foreground: string, background: string) {
  const luminance = ([red, green, blue]: number[]) =>
    0.2126 * channelLuminance(red) +
    0.7152 * channelLuminance(green) +
    0.0722 * channelLuminance(blue);
  const foregroundLuminance = luminance(parseRgb(foreground));
  const backgroundLuminance = luminance(parseRgb(background));
  return (
    (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
    (Math.min(foregroundLuminance, backgroundLuminance) + 0.05)
  );
}

async function expectConciergeFocusLifecycle(page: import("@playwright/test").Page) {
  const opener = page.getByRole("button", { name: "Open Citius Concierge chat" });
  await opener.focus();
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Citius Concierge" });
  await expect(dialog).toBeVisible();
  await expect(page.locator('[role="dialog"]')).toHaveCount(1);
  await expect(page.locator('[role="log"]')).toHaveCount(1);
  await expect(page.locator('[role="status"]')).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Close chat" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.getByRole("button", { name: "Minimize chat" }).click();
  await expect(page.getByRole("button", { name: "Expand chat" })).toBeVisible();
  await page.getByRole("button", { name: "Expand chat" }).click();
  await expect(page.locator('[role="status"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await opener.click();
  await page.getByRole("button", { name: "Close chat" }).click();
  await expect(opener).toBeFocused();
}

/** The muted line under a sign-in page's title, as painted: both it and its card are part transparent. */
function paintedAuthCopy(page: import("@playwright/test").Page) {
  return page
    .getByRole("heading", { level: 1 })
    .locator("xpath=following-sibling::p[1]")
    .evaluate((element) => {
      const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const card = element.closest("section");
      if (!(paint && card?.parentElement?.parentElement)) {
        throw new Error("Expected the sign-in card on its page");
      }
      const layer = (color: string) => {
        paint.fillStyle = color;
        paint.fillRect(0, 0, 1, 1);
        return `rgb(${[...paint.getImageData(0, 0, 1, 1).data].slice(0, 3).join(", ")})`;
      };
      // The page's own dark ground is the least light the card can stand on.
      layer(getComputedStyle(card.parentElement.parentElement).backgroundColor);
      const background = layer(getComputedStyle(card).backgroundColor);
      return { background, foreground: layer(getComputedStyle(element).color) };
    });
}

async function expectFooterMutedContrast(page: import("@playwright/test").Page) {
  // The texture is drawn as layers over the dark ground, so the ground itself has no blend.
  const texture = page.locator('footer > [aria-hidden="true"]').first();
  await expect(texture).toHaveCSS("background-image", /\/gallery\/bgfooter\.webp/);
  // The page may swap the line while it is read, and a line that is gone has no colour.
  await expect(async () => {
    const footerPair = await page
      .locator("footer .text-brand-muted-on-dark")
      .first()
      .evaluate((element) => {
        const surface = element.closest("footer");
        const style = getComputedStyle(surface);
        return {
          background: style.backgroundColor,
          foreground: getComputedStyle(element).color,
        };
      });
    expect(contrastRatio(footerPair.foreground, footerPair.background)).toBeGreaterThanOrEqual(4.5);
  }).toPass({ timeout: 15_000 });
}

test.describe("@smoke Public interface accessibility matrix", () => {
  test("Concierge owns one modal, contains focus, and restores its durable opener", async ({
    page,
  }) => {
    await page.goto("/");
    await expectConciergeFocusLifecycle(page);
    await page.setViewportSize({ height: 844, width: 390 });
    await expectConciergeFocusLifecycle(page);
  });

  for (const scenario of [
    { current: "Terms & Conditions", heading: "Terms & Conditions", view: "terms" },
    { current: "Billing Policy", heading: "Billing & Payment Policy", view: "billing" },
    { current: "Privacy Policy", heading: "Privacy Policy", view: "privacy" },
    { current: "Terms & Conditions", heading: "Terms & Conditions", view: "unexpected" },
  ]) {
    test(`Policy ${scenario.view} renders truthful initial state`, async ({ page }) => {
      await page.goto(`/policies?view=${scenario.view}`);
      await expect(page.getByRole("heading", { name: scenario.heading })).toBeVisible();
      await expect(
        page
          .getByRole("navigation", { name: "Policy documents" })
          .getByRole("link", { name: scenario.current })
      ).toHaveAttribute("aria-current", "page");
    });
  }

  test("Policy tabs preserve refresh and browser history semantics at 390px", async ({ page }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto("/policies");
    await expect(page.getByRole("heading", { name: "Terms & Conditions" })).toBeVisible();
    await page
      .getByRole("navigation", { name: "Policy documents" })
      .getByRole("link", { name: "Billing Policy" })
      .click();
    await expect(page).toHaveURL(BILLING_POLICY_URL);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Billing & Payment Policy" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Terms & Conditions" })).toBeVisible();
    await page.goForward();
    await expect(page.getByRole("heading", { name: "Billing & Payment Policy" })).toBeVisible();
  });

  for (const scenario of [
    {
      intent: "pilgrimage-callback",
      message: "Please contact me about a Citius pilgrimage programme.",
      subject: "Pilgrimage callback request",
    },
    {
      intent: "pilgrimage-enquiry",
      message: "I would like to learn more about Citius pilgrimage programmes.",
      subject: "Pilgrimage programme enquiry",
    },
  ]) {
    test(`Contact ${scenario.intent} arrives with an editable brief`, async ({ page }) => {
      await page.goto(`/contact?intent=${scenario.intent}`);
      const subject = page.getByRole("textbox", { name: "Subject" });
      const message = page.getByRole("textbox", { name: "Message" });
      await expect(subject).toHaveValue(scenario.subject);
      await expect(message).toHaveValue(scenario.message);
      await subject.fill("Edited pilgrimage brief");
      await expect(subject).toHaveValue("Edited pilgrimage brief");
    });
  }

  test("Pilgrimage action labels preserve distinct destinations", async ({ page }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto("/pilgrimage");
    await page.getByRole("link", { name: "Request Callback" }).click();
    await expect(page).toHaveURL(PILGRIMAGE_CALLBACK_URL);
    await expect(page.getByRole("textbox", { name: "Subject" })).toHaveValue(
      "Pilgrimage callback request"
    );
    await page.goBack();
    await page.getByRole("link", { exact: true, name: "Enquire" }).click();
    await expect(page).toHaveURL(PILGRIMAGE_ENQUIRY_URL);
    await expect(page.getByRole("textbox", { name: "Subject" })).toHaveValue(
      "Pilgrimage programme enquiry"
    );
  });

  test("Unknown contact intents preserve the ordinary blank form", async ({ page }) => {
    await page.goto("/contact?intent=unexpected");
    await expect(page.getByRole("textbox", { name: "Subject" })).toHaveValue("");
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("");
  });

  test("Rendered Footer and auth muted copy retain AA contrast on their dark surfaces", async ({
    page,
  }) => {
    await page.goto("/");
    await expectFooterMutedContrast(page);

    for (const route of ["/auth/guest", "/auth/forgot-password", "/auth/email-verified"]) {
      await page.goto(route);
      await expect(async () => {
        const authPair = await paintedAuthCopy(page);
        expect(contrastRatio(authPair.foreground, authPair.background)).toBeGreaterThanOrEqual(4.5);
      }).toPass({ timeout: 15_000 });
    }

    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto("/");
    await expectFooterMutedContrast(page);
  });
});
