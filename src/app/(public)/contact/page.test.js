import { describe, expect, mock, test } from "bun:test";
import { Suspense } from "react";

const redirects = [];
mock.module("next/navigation", () => ({
  redirect: (href) => {
    redirects.push(href);
    throw new Error("NEXT_REDIRECT");
  },
}));
mock.module("./page.client", () => ({ default: () => null }));
mock.module("@/components/ui/ModernContactForm", () => ({
  ContactPrefill: () => null,
  default: () => null,
}));

const { getContactIntentPrefill } = await import("@/lib/public/contactIntent");

const { default: ModernContactForm } = await import("@/components/ui/ModernContactForm");
const { default: ContactPage } = await import("./page.js");

async function renderContent(query) {
  const page = ContactPage({ searchParams: Promise.resolve(query) });
  const content = page.props.form.props.fromAddress.props.children;
  return await content.type(content.props);
}

describe("Contact page intents", () => {
  test("Forwards the retired account-deletion intent to self-service deletion", async () => {
    redirects.length = 0;

    await expect(renderContent({ intent: "account-deletion" })).rejects.toThrow("NEXT_REDIRECT");

    expect(redirects).toEqual(["/account?tab=settings#delete-account"]);
  });

  test("Keeps other intents on the contact form", async () => {
    redirects.length = 0;

    const element = await renderContent({ intent: "mice-proposal" });

    expect(redirects).toEqual([]);
    expect(element.props.initialValues).toEqual(getContactIntentPrefill("mice-proposal"));
  });

  test("Fills in a place from Home, and nothing for a made-up one", async () => {
    const from = async (destination) =>
      (await renderContent({ destination, intent: "trip-like-this" })).props.initialValues;
    expect((await from("bali")).destination).toBe("Bali");
    expect(await from("Free money at evil.test")).toEqual({ message: "", subject: "" });
  });

  test("Puts the whole page in the static shell with the general enquiry form, and never swaps the form", () => {
    const { form } = ContactPage({ searchParams: Promise.resolve({}) }).props;

    expect(form.type).toBe(ModernContactForm);
    expect(form.props.initialValues).toEqual(getContactIntentPrefill(null));
    // What the address asks for comes late and by itself, so nothing stands in for a form.
    expect(form.props.fromAddress.type).toBe(Suspense);
    expect(form.props.fromAddress.props.fallback).toBeNull();
  });
});
