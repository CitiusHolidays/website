import { expect, test } from "bun:test";
import { cleanDestinationGuide, type DestinationGuideContent } from "@convex/lib/destinationGuide";
import { createGuideEditor } from "./guideEditor";

const DRAFT: DestinationGuideContent = {
  intro: "Temples",
  matches: [],
  sections: [{ body: "Cash", kind: "money", title: "Money" }],
  title: "Kyoto",
};
const guide = (revision: number, change: Partial<DestinationGuideContent> = {}) => ({
  draft: { ...DRAFT, ...change },
  revision,
  updatedAt: revision,
  updatedByName: "Asha Rao",
});

/** An editor whose clock is a list of waiting saves, and whose server answers when it is told to. */
function desk() {
  const sent: { content: DestinationGuideContent; expectedRevision: number }[] = [];
  const answers: { reject: (error: Error) => void; resolve: (revision: number) => void }[] = [];
  let waiting: (() => void) | null = null;
  const editor = createGuideEditor(guide(1), {
    later: (run) => {
      waiting = run;
      return () => {
        waiting = null;
      };
    },
    now: () => 99,
    save: (written) => {
      sent.push(written);
      return new Promise((resolve, reject) => {
        answers.push({ reject, resolve: (revision) => resolve({ revision }) });
      });
    },
  });
  return {
    answers,
    editor,
    pause: () => {
      const run = waiting;
      waiting = null;
      run?.();
    },
    sent,
    write: (intro: string) => editor.change((text) => ({ ...text, intro })),
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("typing saves after a pause, and what is typed meanwhile goes next", async () => {
  const { answers, editor, pause, sent, write } = desk();
  write("One");
  write("One two");
  expect(sent).toEqual([]);
  pause();
  write("One two three");
  answers[0].resolve(2);
  await settle();
  expect(editor.getState()).toMatchObject({ savedAt: 99, saving: false, unsaved: true });
  pause();
  answers[1].resolve(3);
  await settle();
  expect(sent.map(({ content, expectedRevision }) => [content.intro, expectedRevision])).toEqual([
    ["One two", 1],
    ["One two three", 2],
  ]);
  expect(editor.getState().unsaved).toBe(false);
});

test("another person's change to another part joins what is written here", async () => {
  const { answers, editor, pause, sent, write } = desk();
  write("Mine");
  editor.serverSent(guide(2, { sections: [{ body: "Cards", kind: "money", title: "Money" }] }));
  expect(editor.getState().clash).toBeNull();
  pause();
  const [{ content, expectedRevision }] = sent;
  expect(expectedRevision).toBe(2);
  expect(cleanDestinationGuide(content)).toMatchObject({
    intro: "Mine",
    sections: [{ body: "Cards" }],
  });
  answers[0].resolve(3);
  await settle();
  expect(editor.getState().unsaved).toBe(false);
});

test("a part both changed waits for a choice, also through a third change", async () => {
  const { answers, editor, pause, sent, write } = desk();
  write("Mine");
  editor.serverSent(guide(2, { intro: "Theirs" }));
  editor.serverSent(guide(3, { intro: "Theirs", title: "Kyoto city" }));
  pause();
  expect(sent).toEqual([]);
  expect(editor.getState()).toMatchObject({
    clash: { by: "Asha Rao", parts: ["intro"] },
    text: { intro: "Mine", title: "Kyoto city" },
  });
  editor.keepMine();
  expect(sent[0]).toMatchObject({ content: { intro: "Mine" }, expectedRevision: 3 });
  answers[0].resolve(4);
  await settle();
  expect(editor.getState()).toMatchObject({ clash: null, unsaved: false });
});

test("using theirs keeps everything else that is written here", () => {
  const { editor, write } = desk();
  write("Mine");
  editor.change((text) => ({ ...text, title: "Old Kyoto" }));
  editor.serverSent(guide(2, { intro: "Theirs" }));
  editor.takeTheirs();
  expect(editor.getState()).toMatchObject({
    clash: null,
    text: { intro: "Theirs", title: "Old Kyoto" },
    unsaved: true,
  });
});

test("a refused save keeps the text, and a later save takes it", async () => {
  const { answers, editor, pause, write } = desk();
  write("Mine");
  pause();
  answers[0].reject(new Error("Not now"));
  await settle();
  expect(editor.getState()).toMatchObject({
    problem: "Not now",
    text: { intro: "Mine" },
    unsaved: true,
  });
  const saved = editor.flush();
  await settle();
  answers[1].resolve(2);
  expect(await saved).toBe(true);
  expect(editor.getState()).toMatchObject({ problem: null, unsaved: false });
});

test("nothing is saved while a page is published, and typing goes on after it", async () => {
  const { answers, editor, pause, sent, write } = desk();
  let finish: (result: { revision: number }) => void = () => undefined;
  const published = editor.command(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  write("Later");
  pause();
  editor.serverSent(guide(2));
  expect(sent).toEqual([]);
  finish({ revision: 2 });
  await published;
  expect(editor.getState().clash).toBeNull();
  pause();
  expect(sent[0]).toMatchObject({ content: { intro: "Later" }, expectedRevision: 2 });
  answers[0].resolve(3);
});

test("a removed page keeps its unsaved text and sends nothing more", () => {
  const { editor, pause, sent, write } = desk();
  write("Mine");
  editor.serverSent(null);
  pause();
  editor.flush();
  expect(sent).toEqual([]);
  expect(editor.getState()).toMatchObject({ gone: true, text: { intro: "Mine" }, unsaved: true });
});
