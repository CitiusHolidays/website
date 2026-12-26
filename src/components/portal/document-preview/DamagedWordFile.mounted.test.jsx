import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal",
});

const destroyDocument = mock();
const openViewer = mock(() => ({
  destroy: () => undefined,
  fitWidth: () => undefined,
  pageCount: 2,
}));
let partFailures = [];

mock.module("@silurus/ooxml/docx", () => ({
  DocxDocument: {
    load: async () => ({
      destroy: destroyDocument,
      partFailures,
      toMarkdown: async () => "Tour plan",
    }),
  },
  DocxScrollViewer: { fromDocument: openViewer },
}));

let createRoot;
let DocumentPreviewRenderer;
let root;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  ({ createRoot } = await import("react-dom/client"));
  ({ DocumentPreviewRenderer } = await import("./DocumentPreviewRenderers"));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  destroyDocument.mockClear();
  openViewer.mockClear();
});
afterAll(() => dom.window.close());

async function openWordFile() {
  const onError = mock();
  const onPosition = mock();
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => {
    root.render(
      <DocumentPreviewRenderer
        bytes={new ArrayBuffer(8)}
        fileName="plan.docx"
        kind="docx"
        mimeType="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        objectUrl={null}
        onController={() => undefined}
        onDetail={() => undefined}
        onError={onError}
        onPosition={onPosition}
        onWarning={() => undefined}
        searchQuery=""
      />
    );
    await Promise.resolve();
  });
  return { onError, onPosition };
}

describe("A Word file in the preview", () => {
  test("A damaged one gets our own message, not the viewer's error page", async () => {
    partFailures = [{ kind: "document", message: "word/document.xml: invalid archive limit" }];
    const { onError, onPosition } = await openWordFile();

    expect(onError.mock.calls).toEqual([
      ["Preview could not be prepared for this file. Download remains available."],
    ]);
    expect(openViewer).not.toHaveBeenCalled();
    expect(onPosition).not.toHaveBeenCalled();
    expect(destroyDocument).toHaveBeenCalledTimes(1);
  });

  test("A sound one opens", async () => {
    partFailures = [];
    const { onError, onPosition } = await openWordFile();

    expect(onError).not.toHaveBeenCalled();
    expect(onPosition.mock.calls).toEqual([["Page 1 of 2"]]);
  });
});
