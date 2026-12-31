/**
 * In place of `pdfjs-dist` in a flow: the file has to be a PDF, and its one page is empty. What is on a
 * page takes a real browser to see, and passport-upload.spec.ts looks at one there.
 */
export const GlobalWorkerOptions = { workerSrc: "" };
export const AnnotationMode = { DISABLE: 0 };
const A4 = { height: 842, width: 595 };

const page = {
  getTextContent: () => Promise.resolve({ items: [], styles: {} }),
  getViewport: ({ scale }: { scale: number }) => ({
    height: A4.height * scale,
    scale,
    width: A4.width * scale,
  }),
  render: () => ({ cancel: () => undefined, promise: Promise.resolve() }),
};

export function getDocument({ data }: { data: Uint8Array }) {
  const isPdf = new TextDecoder().decode(data.slice(0, 5)) === "%PDF-";
  return {
    destroy: () => Promise.resolve(),
    promise: isPdf
      ? Promise.resolve({ getPage: () => Promise.resolve(page), numPages: 1 })
      : Promise.reject(new Error("This is no PDF")),
  };
}

export class TextLayer {
  textDivs: HTMLElement[] = [];
  cancel() {
    this.textDivs = [];
  }
  render() {
    return Promise.resolve();
  }
}
