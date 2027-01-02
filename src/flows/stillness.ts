import { settle } from "./pageClock";

/** What is there once the page has nothing more to do soon. Its backend has then answered as well. */
export async function onceStill(idle: () => boolean, look: () => readonly string[]) {
  await settle();
  if (!idle()) {
    throw new Error("The page is still, and its backend goes on working");
  }
  return look().join("\n");
}
