import type { PhoneChannel } from "./phoneCountries";

/**
 * What a person agrees to when they agree to phone messages. Each agreement keeps the version of the
 * words they were shown or read, so never change words under a version: add a version instead.
 */
export const PHONE_MESSAGE_WORDING = "2026-12-31.3";

export const PHONE_CHANNEL_NAMES = {
  rcs: "RCS",
  whatsapp: "WhatsApp",
} as const satisfies Record<PhoneChannel, string>;

const CHANNEL_IN_WORDS = {
  rcs: "RCS, in the messages app on your phone",
  whatsapp: "WhatsApp",
} as const satisfies Record<PhoneChannel, string>;

/** Beside the person's own tick. `trips` names the trips the yes is for. */
export function phoneMessageWords(channel: PhoneChannel, trips: string) {
  return {
    ask: `Send me messages about ${trips} on ${CHANNEL_IN_WORDS[channel]}`,
    stop: "You can stop at any time: clear this tick, or reply STOP to a message. Stopping covers all your trips, your day plan reminders to this number and everyone who uses it.",
  };
}

/** What staff ask before they record a yes for someone who tells them. */
export function phoneMessageQuestion(channel: PhoneChannel) {
  return `“May Citius Holidays send you messages about your trip on ${CHANNEL_IN_WORDS[channel]}? You can stop at any time by replying STOP.”`;
}
