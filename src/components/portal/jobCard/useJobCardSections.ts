import { type RefObject, useEffect, useRef, useState } from "react";

export interface JobCardSectionLink {
  id: string;
  title: string;
}

const TAKEOVER_EVENTS = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
/** A section is the current one once its heading is this near the top of the window. */
const READING_LINE = 160;

function sectionNodes(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>("[data-job-card-section]")];
}

function sectionAtReadingLine(nodes: HTMLElement[]) {
  const { scrollHeight } = document.documentElement;
  const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= scrollHeight - 2;
  const current = atEnd
    ? nodes.at(-1)
    : nodes.filter((node) => node.getBoundingClientRect().top <= READING_LINE).at(-1);
  return (current ?? nodes[0])?.id ?? "";
}

/**
 * The sections on the page, in order, and the one being read. They come from the document because
 * several of them appear only after the server says this person may see them.
 */
export function useJobCardSections(rootRef: RefObject<HTMLElement | null>) {
  const [sections, setSections] = useState<JobCardSectionLink[]>([]);
  const [current, setCurrent] = useState("");
  // A chosen section stays current until the person scrolls: a short last one never reaches the top.
  const chosenRef = useRef(false);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    let frame = 0;
    // An address that names a section. It comes later than the page, and so does what is above it, so
    // the page holds that place until the person moves.
    let named = window.location.hash.slice(1);
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!chosenRef.current) {
          setCurrent(sectionAtReadingLine(sectionNodes(root)));
        }
      });
    };
    const read = () => {
      const found = sectionNodes(root).map(({ dataset, id }) => ({
        id,
        title: dataset.jobCardSection ?? "",
      }));
      setSections((known) =>
        known.length === found.length && known.every(({ id }, index) => id === found[index]?.id)
          ? known
          : found
      );
      if (named && found.some(({ id }) => id === named)) {
        chosenRef.current = true;
        setCurrent(named);
        document.getElementById(named)?.scrollIntoView();
      }
      follow();
    };
    const release = () => {
      named = "";
      chosenRef.current = false;
    };
    const observer = new MutationObserver(read);
    observer.observe(root, { childList: true, subtree: true });
    window.addEventListener("scroll", follow, { passive: true });
    for (const type of TAKEOVER_EVENTS) {
      window.addEventListener(type, release, { capture: true, passive: true });
    }
    read();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", follow);
      for (const type of TAKEOVER_EVENTS) {
        window.removeEventListener(type, release, { capture: true });
      }
    };
  }, [rootRef]);

  const goTo = (id: string) => {
    const node = document.getElementById(id);
    if (node) {
      chosenRef.current = true;
      setCurrent(id);
      node.scrollIntoView();
      node.focus({ preventScroll: true });
    }
  };
  return { current, goTo, sections };
}
