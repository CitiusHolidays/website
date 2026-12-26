import { describe, expect, test } from "bun:test";
import { createPlanEditor, type StoredDraft } from "./planEditor";
import { changeStop, planFromDays, removeStop } from "./planEdits";

const DRAFT: StoredDraft = {
  days: [
    {
      date: "2027-01-16",
      stops: [
        {
          endTime: null,
          id: "coaches",
          mapPlace: null,
          meetingPoint: null,
          note: null,
          place: "Coaches leave",
          time: "08:30",
        },
      ],
      title: "Gulmarg",
    },
  ],
  id: "draft-1",
  revision: 4,
  title: "Kashmir",
  updatedAt: 1000,
  updatedByName: "Meera Iyer",
};

const theirsAt = (revision: number, place = "Coaches leave at dawn"): StoredDraft => ({
  ...DRAFT,
  days: [{ ...DRAFT.days[0], stops: [{ ...DRAFT.days[0].stops[0], place }] }],
  revision,
});

interface Answer {
  id: string;
  revision: number;
}

/** An editor whose timers and server answer when the test says so. */
function open(start: Parameters<typeof createPlanEditor>[0] = { draft: DRAFT }) {
  const calls: { expectedRevision: number; place: string }[] = [];
  /** The draft each save named. */
  const drafts: (string | null)[] = [];
  const answers: { fail: (error: Error) => void; take: (answer: Answer) => void }[] = [];
  let timer: (() => void) | null = null;
  const editor = createPlanEditor(start, {
    later: (run) => {
      timer = run;
      return () => {
        timer = null;
      };
    },
    now: () => 2000,
    save: ({ days, draftId, expectedRevision }) => {
      drafts.push(draftId);
      calls.push({ expectedRevision, place: days[0]?.stops[0]?.place ?? "" });
      return new Promise((take, fail) => {
        answers.push({ fail, take });
      });
    },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    answer: async (revision: number) => {
      await settle();
      answers.shift()?.take({ id: "draft-1", revision });
      await settle();
    },
    calls,
    drafts,
    editor,
    fail: async (message: string) => {
      answers.shift()?.fail(new Error(message));
      await settle();
    },
    pause: () => {
      const run = timer;
      timer = null;
      run?.();
    },
    place: () => editor.getState().plan.days[0]?.stops[0]?.place,
    type: (place: string) =>
      editor.change((plan) => changeStop(plan, "coaches", { place }), "coaches:place"),
  };
}

describe("saving on its own", () => {
  test("waits for a pause, sends once, and sends again what was typed meanwhile", async () => {
    const { answer, calls, editor, pause, type } = open();
    type("Coaches");
    type("Coaches go");
    expect(calls).toHaveLength(0);
    expect(editor.getState()).toMatchObject({ saving: false, unsaved: true });
    pause();
    expect(calls).toEqual([{ expectedRevision: 4, place: "Coaches go" }]);
    type("Coaches go early");
    pause();
    expect(calls).toHaveLength(1);
    await answer(5);
    expect(editor.getState()).toMatchObject({ savedAt: 2000, saving: false, unsaved: true });
    pause();
    expect(calls[1]).toEqual({ expectedRevision: 5, place: "Coaches go early" });
    await answer(6);
    expect(editor.getState().unsaved).toBe(false);
  });

  test("a plan nobody changed is not written, and the first save asks for a new draft", async () => {
    const { answer, calls, editor, pause, type } = open({ plan: planFromDays(DRAFT) });
    expect(await editor.flush()).toBe(true);
    expect(calls).toHaveLength(0);
    type("Coaches go");
    pause();
    expect(calls[0].expectedRevision).toBe(0);
    // The page still says "no draft" while the first save is on its way.
    editor.serverSent(null);
    await answer(1);
    expect(editor.getState()).toMatchObject({
      draft: { id: "draft-1", revision: 1 },
      ended: false,
      theirs: null,
      unsaved: false,
    });
  });

  test("a failed save keeps the text, says why, and tries again after the next change", async () => {
    const { answer, calls, editor, fail, pause, place, type } = open();
    type("Coaches go");
    pause();
    await fail("Keep this under 160 characters");
    expect(place()).toBe("Coaches go");
    expect(editor.getState()).toMatchObject({
      problem: "Keep this under 160 characters",
      unsaved: true,
    });
    type("Coaches");
    pause();
    await answer(5);
    expect(calls).toHaveLength(2);
    expect(editor.getState()).toMatchObject({ problem: null, unsaved: false });
  });

  test("a half-typed time holds the save back until it is right", async () => {
    const { answer, calls, editor, pause } = open();
    const time = (typed: string) =>
      editor.change((plan) => changeStop(plan, "coaches", { time: typed }), "coaches:time");
    time("8:3");
    pause();
    expect(calls).toHaveLength(0);
    expect(editor.getState().problem).toContain("a time needs putting right");
    expect(await editor.flush()).toBe(false);
    time("8:35");
    const flushed = editor.flush();
    await answer(5);
    expect(await flushed).toBe(true);
  });

  test("flush waits for the save on its way and for what came after it", async () => {
    const { answer, calls, editor, pause, type } = open();
    type("one");
    pause();
    type("two");
    const flushed = editor.flush();
    await answer(5);
    await answer(6);
    expect(await flushed).toBe(true);
    expect(calls.map(({ place }) => place)).toEqual(["one", "two"]);
  });
});

describe("undo", () => {
  test("takes back a run of typing as one step, and a removal as another", () => {
    const { editor, place, type } = open();
    type("C");
    type("Co");
    editor.endTyping();
    type("Coach");
    editor.change((plan) => removeStop(plan, "coaches"));
    expect(place()).toBeUndefined();
    editor.undo();
    expect(place()).toBe("Coach");
    editor.undo();
    expect(place()).toBe("Co");
    editor.undo();
    expect(place()).toBe("Coaches leave");
    expect(editor.getState()).toMatchObject({ canRedo: true, canUndo: false, unsaved: false });
    editor.redo();
    expect(place()).toBe("Co");
    type("Cor");
    expect(editor.getState().canRedo).toBe(false);
  });
});

describe("someone else's change", () => {
  test("comes in quietly when nothing here is unsaved", () => {
    const { editor, place } = open();
    editor.serverSent(DRAFT);
    expect(editor.getState().plan.days[0].stops[0].place).toBe("Coaches leave");
    editor.serverSent(theirsAt(5));
    expect(place()).toBe("Coaches leave at dawn");
    expect(editor.getState()).toMatchObject({ canUndo: false, theirs: null, unsaved: false });
  });

  test("never replaces unsaved text: this version stays, and nothing more is sent", async () => {
    const { calls, editor, fail, pause, place, type } = open();
    type("Coaches go");
    pause();
    editor.serverSent(theirsAt(5));
    await fail("Someone else changed this plan.");
    expect(place()).toBe("Coaches go");
    expect(editor.getState().theirs).toMatchObject({ draft: { revision: 5 }, kind: "changed" });
    type("Coaches go now");
    pause();
    expect(calls).toHaveLength(1);
  });

  test("keeping mine writes it over theirs", async () => {
    const { answer, calls, editor, type } = open();
    type("Coaches go");
    editor.serverSent(theirsAt(5));
    editor.keepMine();
    expect(calls).toEqual([{ expectedRevision: 5, place: "Coaches go" }]);
    await answer(6);
    expect(editor.getState()).toMatchObject({ theirs: null, unsaved: false });
  });

  test("a save names the draft it was written on, and a newer one with the same number is theirs", async () => {
    const { answer, drafts, editor, fail, pause, place, type } = open();
    type("Coaches go");
    pause();
    // The first draft was thrown away meanwhile, and another one is at the same number.
    editor.serverSent({ ...theirsAt(4), id: "draft-2" });
    await fail("Someone else changed this plan.");
    expect(place()).toBe("Coaches go");
    expect(editor.getState().theirs).toMatchObject({ draft: { id: "draft-2" }, kind: "changed" });
    editor.keepMine();
    await answer(5);
    expect(drafts).toEqual(["draft-1", "draft-2"]);
    expect(editor.getState()).toMatchObject({ theirs: null, unsaved: false });
  });

  test("taking theirs can be undone, back to mine", () => {
    const { editor, place, type } = open();
    type("Coaches go");
    editor.serverSent(theirsAt(5));
    editor.takeTheirs();
    expect(place()).toBe("Coaches leave at dawn");
    expect(editor.getState()).toMatchObject({ theirs: null, unsaved: false });
    editor.undo();
    expect(place()).toBe("Coaches go");
    expect(editor.getState().unsaved).toBe(true);
  });

  test("a draft published elsewhere ends the editing, unless something here is unsaved", async () => {
    const saved = open();
    saved.editor.serverSent(null);
    expect(saved.editor.getState().ended).toBe(true);

    const { answer, calls, drafts, editor, place, type } = open();
    type("Coaches go");
    editor.serverSent(null);
    expect(editor.getState()).toMatchObject({ ended: false, theirs: { kind: "gone" } });
    editor.keepMine();
    expect([drafts, calls[0].expectedRevision]).toEqual([[null], 0]);
    await answer(1);
    expect(place()).toBe("Coaches go");
    expect(editor.getState().unsaved).toBe(false);
  });

  test("what is let go is not sent again when the save before it comes back", async () => {
    const { answer, calls, editor, pause, type } = open();
    type("Coaches go");
    pause();
    type("Coaches go at nine");
    editor.discard();
    expect(editor.getState()).toMatchObject({ ended: true, unsaved: false });
    await answer(5);
    pause();
    expect(calls).toEqual([{ expectedRevision: 4, place: "Coaches go" }]);
  });
});
