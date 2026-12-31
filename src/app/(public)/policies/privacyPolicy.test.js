import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { getPublicOffices } from "@/data/publicContacts";
import { AI_RUNTIME_POLICIES } from "@/lib/ai/runtimePolicy";
import { plainText } from "./policyText";
import { POLICY_VIEW_HREFS } from "./policyView";
import { COMPANY, GRIEVANCE_OFFICER, PRIVACY_POLICY_DATE, privacyPolicy } from "./privacyPolicy";

const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_SCHEDULE = "convex/crm/lib/retentionSchedule.ts";
const REVIEW_LEFTOVERS = /\[to confirm|draft|not yet in force|razorpay|—/i;
const PUBLISHED_DATE = /^\d{1,2} [A-Z][a-z]+ 20\d{2}$/;
const PRIVACY_LINK_REFERENCE = /privacyPolicyLink, "\."\)/g;

/** The name each OpenRouter model prefix goes by in the policy. */
const AI_COMPANIES = { google: "Google", nvidia: "NVIDIA", openai: "OpenAI", "z-ai": "Z.ai" };

function sectionText(section) {
  return [
    section.heading,
    ...(section.list ?? []).map(plainText),
    ...(section.subsections ?? []).flatMap((sub) => [sub.title, ...sub.list.map(plainText)]),
  ].join("\n");
}

const policyText = [privacyPolicy.intro, ...privacyPolicy.content.map(sectionText)].join("\n");

function source(path) {
  return readFileSync(path, "utf8");
}

function scheduledPeriod(key) {
  const match = source(RETENTION_SCHEDULE).match(
    new RegExp(`\\b${key}: \\{ (days|years): (\\d+) \\}`)
  );
  if (!match) {
    throw new Error(`Expected RETENTION_PERIODS.${key} in ${RETENTION_SCHEDULE}`);
  }
  return { [match[1]]: Number(match[2]) };
}

function numericConstant(path, name) {
  const match = source(path).match(new RegExp(`const ${name} = ([\\d\\s*_]+);`));
  if (!match) {
    throw new Error(`Expected ${name} in ${path}`);
  }
  return match[1]
    .split("*")
    .map((factor) => Number(factor.replaceAll("_", "").trim()))
    .reduce((product, factor) => product * factor, 1);
}

describe("Privacy Policy", () => {
  test("names a Grievance Officer before it is published", () => {
    if (!GRIEVANCE_OFFICER.name.trim()) {
      throw new Error(
        "The Privacy Policy has no Grievance Officer. Fill in GRIEVANCE_OFFICER.name in src/app/(public)/policies/privacyPolicy.js before publishing."
      );
    }
    expect(policyText).toContain(`Our Grievance Officer is ${GRIEVANCE_OFFICER.name}.`);
  });

  test("carries no review marker, draft notice or old payment provider", () => {
    expect(policyText).not.toMatch(REVIEW_LEFTOVERS);
    expect(PRIVACY_POLICY_DATE).toMatch(PUBLISHED_DATE);
  });

  test("covers the notice and the rights the DPDP Act asks for", () => {
    for (const topic of [
      "Data Fiduciary",
      "withdraw your consent at any time",
      "See your data:",
      "Correct it:",
      "Delete it:",
      "Complain:",
      "Name someone:",
      "Data Protection Board of India",
      "Children",
      "Data outside India",
      "How long we keep your data",
    ]) {
      expect(policyText).toContain(topic);
    }
  });

  test("takes the company and its offices from their own records", () => {
    const record = source("src/data/yearsInBusiness.mjs");
    expect(record).toContain(COMPANY.legalName);
    expect(record).toContain(COMPANY.cin);
    for (const office of getPublicOffices("contact")) {
      expect(policyText).toContain(office.address.contact);
      expect(policyText).toContain(office.displayPhone);
    }
  });

  test("states the director's retention schedule exactly as the retention module sets it", () => {
    const schedule = [
      [
        "unconvertedEnquiries",
        { years: 2 },
        "Website enquiries that did not become a trip: 2 years.",
      ],
      [
        "inactiveCustomerAccounts",
        { years: 3 },
        "Customer accounts: until you delete your account, or 3 years after its last activity.",
      ],
      [
        "bookingRecords",
        { years: 8 },
        "Bookings, payment records and invoices: 8 years, as tax rules require.",
      ],
      ["travellersAfterTrip", { years: 3 }, "Traveller records: 3 years after the trip."],
      [
        "passportScansAfterTrip",
        { days: 90 },
        "Passport details and scans: deleted 90 days after the trip.",
      ],
      ["feedback", { years: 3 }, "Feedback responses and photos: 3 years."],
      ["activityLogs", { days: 365 }, "Our office staff’s access and activity logs: 1 year."],
    ];
    for (const [key, period, statement] of schedule) {
      expect(scheduledPeriod(key)).toEqual(period);
      expect(policyText).toContain(statement);
    }

    expect(numericConstant(RETENTION_SCHEDULE, "FIELD_PASSPORT_AUDIT_RETENTION_DAYS")).toBe(365);
    expect(policyText).toContain(
      "Records of each time a tour manager opens a passport in Citius Connect: 1 year after the trip. Only our Operations Head and Admin can see them."
    );
  });

  test("states only the short periods the code sets", () => {
    const periods = [
      [
        "convex/crm/officeCheckInRetention.ts",
        "OFFICE_CHECK_IN_RETENTION_DAYS",
        92,
        "Staff office check-in records: 92 days.",
      ],
      [
        "convex/crm/commercialFilePolicy.ts",
        "COMMERCIAL_FILE_RETENTION_MS",
        14 * DAY_MS,
        "can be restored for 14 days and are then permanently deleted",
      ],
      [
        "convex/crm/passengerExportPolicy.ts",
        "PASSENGER_EXPORT_ARTIFACT_TTL_MS",
        15 * 60 * 1000,
        "Temporary passenger list exports expire after 15 minutes",
      ],
      [
        "convex/crm/passportNameScanValidators.ts",
        "PASSPORT_NAME_SCAN_RETENTION_MS",
        30 * DAY_MS,
        "waiting for a staff check: 30 days after the folder was last read",
      ],
      [
        "convex/aiRuntime.ts",
        "TELEMETRY_RETENTION_MS",
        30 * DAY_MS,
        "AI chat usage records and Sacred Bharat quiz events: 30 days.",
      ],
      [
        "convex/sacredBharatEditionEvents.ts",
        "ATTRIBUTION_WINDOW_MS",
        30 * DAY_MS,
        "AI chat usage records and Sacred Bharat quiz events: 30 days.",
      ],
      [
        "convex/lib/authEmailDelivery.ts",
        "AUTH_EMAIL_TOKEN_TTL_SECONDS",
        60 * 60,
        "password reset links expire after 1 hour",
      ],
      [
        "convex/lib/customerAppSignIn.ts",
        "APP_SIGN_IN_LINK_TTL_SECONDS",
        10 * 60,
        "Sign-in links for our app expire after 10 minutes",
      ],
      [
        "convex/lib/customerTripInvites.ts",
        "TRIP_INVITE_TTL_MS",
        30 * DAY_MS,
        "trip invites after 30 days",
      ],
    ];
    for (const [path, name, value, statement] of periods) {
      expect(numericConstant(path, name)).toBe(value);
      expect(policyText).toContain(statement);
    }
    expect(source("convex/betterAuth/auth.ts")).toContain("expiresIn: THIRTY_DAYS_IN_SECONDS");
    expect(policyText).toContain("You are signed out after 30 days without using your account.");
    expect(source("convex/crm/fieldPassports.ts")).toContain(
      "closes at 24:00 IST on the day after travel ends"
    );
    expect(policyText).toContain(
      "only from the day before the trip starts until the day after it ends"
    );
  });

  test("names the companies the code sends data to, and every AI company", () => {
    expect(source("src/lib/paymentLinks/cashfreeLink.ts")).toContain("customer_phone");
    expect(source("convex/crm/notificationEmailProvider.ts").toLowerCase()).toContain("resend");
    expect(source("src/components/ui/TurnstileWidget.js")).toContain("challenges.cloudflare.com");
    for (const company of [
      "Vercel",
      "Convex",
      "Resend",
      "Cashfree",
      "Sent.dm",
      "Google Drive",
      "Cloudflare Turnstile",
      "OpenRouter",
      "Sanity",
    ]) {
      expect(policyText).toContain(company);
    }
    const prefixes = new Set(
      AI_RUNTIME_POLICIES.concierge.models.map((model) => model.split("/")[0])
    );
    expect([...prefixes].toSorted()).toEqual(Object.keys(AI_COMPANIES).toSorted());
    for (const company of Object.values(AI_COMPANIES)) {
      expect(policyText).toContain(company);
    }
  });

  test("is reachable from the footer and from the Terms and Billing references", () => {
    const footer = source("src/components/layout/Footer.js");
    for (const href of Object.values(POLICY_VIEW_HREFS)) {
      expect(footer).toContain(`href="${href}"`);
    }
    const policyPage = source("src/app/(public)/policies/page.client.js");
    expect(policyPage.match(PRIVACY_LINK_REFERENCE)).toHaveLength(2);
  });
});
