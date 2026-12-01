import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  readHeaderPortalAccess,
  readServerHeaderPortalAccess,
  subscribeToHeaderPortalAccess,
  writeHeaderPortalAccess,
} from "./headerPortalAccessStore";

const root = resolve(import.meta.dir, "../../..");
const read = (path) => readFileSync(resolve(root, path), "utf8");
const STATIC_CONVEX_CLIENT_IMPORT = /from "convex\/react"|ConvexClientProvider/;
const STATIC_CHAT_WINDOW_IMPORT = /from "\.\/ChatbotWindow"/;

describe("Public page critical path", () => {
  test("public pages and the header do not load the Convex client up front", () => {
    expect(read("src/app/(public)/layout.js")).not.toMatch(STATIC_CONVEX_CLIENT_IMPORT);
    expect(read("src/components/layout/Header.js")).not.toMatch(STATIC_CONVEX_CLIENT_IMPORT);
    const loader = read("src/components/layout/headerPortalAccessLoader.ts");
    expect(loader).not.toMatch(STATIC_CONVEX_CLIENT_IMPORT);
    expect(loader).toContain('import("./HeaderPortalAccess")');
    expect(read("src/app/(public)/photo-booth/page.tsx")).toContain("<ConvexClientProvider>");
  });

  test("the chat launcher loads the chat window only on demand", () => {
    const launcher = read("src/components/ui/Chatbot.js");
    expect(launcher).not.toMatch(STATIC_CHAT_WINDOW_IMPORT);
    expect(launcher).toContain('import("./ChatbotWindow")');
  });
});

describe("Header portal access store", () => {
  test("notifies once per change, renders false on the server, and resets", () => {
    let notifications = 0;
    const unsubscribe = subscribeToHeaderPortalAccess(() => {
      notifications += 1;
    });

    expect(readServerHeaderPortalAccess()).toBe(false);
    expect(readHeaderPortalAccess()).toBe(false);
    writeHeaderPortalAccess(true);
    writeHeaderPortalAccess(true);
    expect(readHeaderPortalAccess()).toBe(true);
    expect(notifications).toBe(1);
    writeHeaderPortalAccess(false);
    expect(notifications).toBe(2);

    unsubscribe();
    writeHeaderPortalAccess(true);
    expect(notifications).toBe(2);
    writeHeaderPortalAccess(false);
  });
});
