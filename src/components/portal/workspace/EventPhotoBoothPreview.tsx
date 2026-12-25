"use client";

import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/portal/PortalModalForm";
import { Button } from "@/components/ui/application-button";
import type { BoothLanguage, BoothScene } from "@/lib/eventPhotoBooth/contracts";
import {
  loadBoothArtwork,
  loadBoothLogo,
  renderBoothPhoto,
} from "@/lib/eventPhotoBooth/imageEngine";
import { mapMutationError } from "@/lib/portal/runMutation";

const LANGUAGE_OPTIONS = [
  { label: "English", value: "en" },
  { label: "हिन्दी", value: "hi" },
];
/** Typing redraws both pictures once it pauses, not on every key. */
const REDRAW_DELAY_MS = 200;
/** The same pictures come back within one frame, so a reload stays on screen long enough to be seen. */
const RELOAD_SHOWN_MS = 400;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type PreviewImages = [artwork: HTMLImageElement, logo: HTMLImageElement];

/** Whether the element is on screen. The pictures are full size, so nothing loads before it is. */
function useOnScreen() {
  const ref = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!(element && "IntersectionObserver" in window)) {
      return;
    }
    const observer = new IntersectionObserver((entries) =>
      setOnScreen(entries.some((entry) => entry.isIntersecting))
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { onScreen, ref };
}

/** Loads the artwork once per scene and draws both formats at their real export size. */
function useBoothPreview(scene: BoothScene, language: BoothLanguage, onScreen: boolean) {
  const portrait = useRef<HTMLCanvasElement>(null);
  const story = useRef<HTMLCanvasElement>(null);
  const loaded = useRef<{ images: Promise<PreviewImages>; key: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** The pictures a reload was asked for. An edit asks for others, and its news is over. */
  const [reloadKey, setReloadKey] = useState("");
  const [drawn, setDrawn] = useState({ imagesKey: "", key: "" });
  const [failure, setFailure] = useState({ imagesKey: "", text: "" });
  const { artworkUrl } = scene;
  const caption = scene.caption[language];
  const title = scene.title[language];
  const imagesKey = `${attempt}:${artworkUrl}`;
  const keyFor = (images: string) => JSON.stringify([images, language, title, caption]);
  const key = keyFor(imagesKey);
  const current = drawn.key === key;
  const isRedraw = drawn.imagesKey === imagesKey;
  const isReload = reloadKey === key;
  if (reloadKey && !isReload) {
    setReloadKey("");
  }

  useEffect(() => {
    if (!onScreen || current) {
      return;
    }
    let active = true;
    const shown = isReload && !isRedraw ? wait(RELOAD_SHOWN_MS) : undefined;
    const draw = async () => {
      try {
        if (loaded.current?.key !== imagesKey) {
          loaded.current = {
            images: Promise.all([loadBoothArtwork(artworkUrl), loadBoothLogo()]),
            key: imagesKey,
          };
        }
        const [[artwork, logo]] = await Promise.all([
          loaded.current.images,
          document.fonts.ready,
          shown,
        ]);
        if (!(active && portrait.current && story.current)) {
          return;
        }
        const options = { artwork, caption, language, logo, mode: "frame" as const, title };
        renderBoothPhoto({ ...options, canvas: portrait.current, format: "portrait" });
        renderBoothPhoto({ ...options, canvas: story.current, format: "story" });
        setDrawn({ imagesKey, key });
      } catch (cause) {
        await shown;
        if (active) {
          setFailure({
            imagesKey,
            text: mapMutationError(cause, "Unable to load scene previews. Try again."),
          });
        }
      }
    };
    const timer = setTimeout(draw, isRedraw ? REDRAW_DELAY_MS : 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [artworkUrl, caption, current, imagesKey, isRedraw, isReload, key, language, onScreen, title]);

  const error = failure.imagesKey === imagesKey ? failure.text : "";
  const reload = () => {
    setAttempt(attempt + 1);
    setReloadKey(keyFor(`${attempt + 1}:${artworkUrl}`));
  };
  return {
    error,
    isLoading: !isRedraw,
    isReloading: isReload && !isRedraw && !error,
    portrait,
    reload,
    reloaded: isReload && isRedraw,
    story,
    title,
  };
}

export function EventPhotoBoothPreview({ scene }: { scene: BoothScene }) {
  const [language, setLanguage] = useState<BoothLanguage>("en");
  const { onScreen, ref } = useOnScreen();
  const { error, isLoading, isReloading, portrait, reload, reloaded, story, title } =
    useBoothPreview(scene, language, onScreen);
  const changeLanguage = (value: string) => setLanguage(value === "hi" ? "hi" : "en");
  const pictureClass = `h-auto w-full rounded-lg border border-brand-border bg-brand-light transition-opacity ${isLoading ? "opacity-40" : ""}`;
  return (
    <div
      className="@4xl:sticky @4xl:top-[calc(var(--portal-chrome-height)+1rem)] min-w-0 max-w-xl @4xl:self-start border-brand-border border-t @4xl:border-t-0 @4xl:pt-0 pt-5"
      ref={ref}
    >
      <h3 className="sr-only">Visitor preview</h3>
      <div className="flex items-end justify-between gap-3">
        <div className="w-44">
          <Select
            label="Preview language"
            onChange={changeLanguage}
            options={LANGUAGE_OPTIONS}
            value={language}
          />
        </div>
        <Button onClick={reload} type="button" variant="outline">
          {isReloading ? "Reloading…" : "Reload previews"}
        </Button>
      </div>
      <p
        aria-live="polite"
        className="mt-2 text-right text-[length:var(--portal-meta-size)] text-brand-muted empty:hidden"
        role="status"
      >
        {reloaded ? "Previews reloaded." : ""}
      </p>
      {error ? (
        <p className="portal-form-alert mt-4" role="alert">
          {error}
        </p>
      ) : null}
      <div aria-busy={isLoading && !error} className="mt-4 grid grid-cols-2 items-start gap-4">
        <figure className="min-w-0">
          <canvas
            aria-label={`${title} 4:5 portrait preview`}
            className={pictureClass}
            height={1350}
            ref={portrait}
            role="img"
            width={1080}
          />
          <figcaption className="mt-2 text-[length:var(--portal-meta-size)] text-brand-muted">
            4:5 portrait · 1080 × 1350
          </figcaption>
        </figure>
        <figure className="min-w-0">
          <canvas
            aria-label={`${title} 9:16 Story preview`}
            className={pictureClass}
            height={1920}
            ref={story}
            role="img"
            width={1080}
          />
          <figcaption className="mt-2 text-[length:var(--portal-meta-size)] text-brand-muted">
            9:16 Story · 1080 × 1920
          </figcaption>
        </figure>
      </div>
    </div>
  );
}
