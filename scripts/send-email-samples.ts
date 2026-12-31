// Sends the four sample emails, with made-up people, to one address, to see them in a real inbox.
//
//   bun scripts/send-email-samples.ts --to you@example.com          shows what would be sent
//   RESEND_API_KEY=... bun scripts/send-email-samples.ts --to you@example.com --send
//
// Nothing is sent without --send. The pictures travel inside the email, because the website may not
// serve them yet. The links lead to the real site with a made-up token, so they open nothing private.
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { Resend } from "resend";
import { formatCliHelp, parseCliArguments } from "../config/commands/cli";
import { AUTH_EMAIL_FROM } from "../convex/lib/emailConfig";
import { EMAIL_LOGO_URL, EMAIL_TRAVEL_ART_URL } from "../convex/lib/transactionalEmail";
import { EMAIL_CASES, FOUR_SAMPLES } from "../test-helpers/emailCases";

const CLI = {
  command: "bun scripts/send-email-samples.ts",
  description: "Show, or with --send really send, the four sample emails to one address.",
  options: [
    { description: "The one address that gets them", name: "to", type: "string" },
    { description: "Really send. Needs RESEND_API_KEY", name: "send", type: "boolean" },
  ],
} as const;
const ONE_ADDRESS = /^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/;

async function sample(name: string) {
  const email = await EMAIL_CASES.get(name)?.();
  if (!email) {
    throw new Error(`No sample email is called "${name}"`);
  }
  let { html } = email;
  const attachments = [EMAIL_LOGO_URL, EMAIL_TRAVEL_ART_URL].flatMap((url) => {
    if (!html.includes(url)) {
      return [];
    }
    const filename = basename(url);
    html = html.replaceAll(url, `cid:${filename}`);
    const content = readFileSync(join(import.meta.dir, "../public", new URL(url).pathname));
    return [{ content, contentId: filename, contentType: "image/png", filename }];
  });
  return { attachments, html, subject: email.subject, text: email.text };
}

export function readRequest(args: readonly string[]) {
  const { help, values } = parseCliArguments(args, CLI);
  const to = String(values.to ?? "");
  // The parser keeps the last of two, which could be a forgotten address.
  const addresses = args.filter((arg) => arg === "--to" || arg.startsWith("--to="));
  if (!(help || (addresses.length === 1 && ONE_ADDRESS.test(to)))) {
    throw new Error("Give one address: --to you@example.com");
  }
  return { help, send: values.send === true, to };
}

async function main() {
  const { help, send, to } = readRequest(process.argv.slice(2));
  if (help) {
    console.log(formatCliHelp(CLI));
    return;
  }
  const samples = await Promise.all(FOUR_SAMPLES.map(sample));
  if (!send) {
    for (const { attachments, html, subject } of samples) {
      console.log(`${subject} (${html.length} characters, ${attachments.length} pictures)`);
    }
    console.log(`Nothing was sent. Add --send to send these ${samples.length} emails to ${to}.`);
    return;
  }
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) {
    throw new Error("Set RESEND_API_KEY to send.");
  }
  const resend = new Resend(key);
  await Promise.all(
    samples.map(async ({ subject, ...message }, index) => {
      // Spread out, because the service allows only a few a second.
      await setTimeout(index * 1000);
      const { error } = await resend.emails.send({
        ...message,
        from: AUTH_EMAIL_FROM,
        subject,
        to,
      });
      if (error) {
        throw new Error(`"${subject}" was not accepted: ${error.message}`);
      }
      console.log(`Accepted: ${subject}`);
    })
  );
}

if (import.meta.main) {
  await main();
}
