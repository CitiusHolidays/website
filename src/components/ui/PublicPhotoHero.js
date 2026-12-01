import Image from "next/image";
import { PUBLIC_FRAME } from "./publicFrame";

/**
 * Full-bleed photograph with the headline low and centred, the pattern the MICE page set. The
 * photograph darkens into night at the foot so the type always reads; `children` sit above the
 * headline (MICE puts its sample proposal there) and `action` below it.
 */
export default function PublicPhotoHero({
  action = null,
  body = null,
  children = null,
  image,
  muted = null,
  scene = null,
  title,
  titleId,
}) {
  return (
    <section
      aria-labelledby={titleId}
      className="relative isolate flex min-h-[100svh] flex-col overflow-hidden bg-public-night text-white"
    >
      {/* A subpixel clip keeps a full-viewport scene's poster eligible for Chromium LCP. */}
      <div className={`absolute inset-0 -z-10 ${scene ? "[clip-path:inset(0.02px_0_0)]" : ""}`}>
        <Image
          alt={image.alt}
          className={`object-cover ${image.position ?? "object-[50%_40%]"}`}
          fill
          priority
          sizes="100vw"
          src={image.src}
        />
        {scene}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[linear-gradient(to_bottom,rgb(0_0_0/0.35),transparent_20%,transparent_50%,rgb(10_16_36/0.72)_78%,rgb(10_16_36/0.9)_100%)]"
        />
      </div>

      <div
        className={`${PUBLIC_FRAME} flex flex-1 flex-col items-center justify-end pt-32 pb-[max(6.5rem,10svh)] sm:pb-[max(3.5rem,7svh)]`}
      >
        {children}

        <h1
          className={`public-enter relative max-w-[22ch] text-balance text-center font-heading font-normal text-[clamp(1.9rem,3.3vw,3rem)] leading-[1.12] tracking-[-0.025em] [--public-enter-delay:80ms] ${children ? "-mt-6" : ""}`}
          id={titleId}
        >
          <span className="block">{title}</span>
          {muted ? <span className="block text-white/55">{muted}</span> : null}
        </h1>
        {body ? (
          <p className="public-enter mt-5 max-w-[48ch] text-pretty text-center text-base text-white/75 leading-7 [--public-enter-delay:100ms]">
            {body}
          </p>
        ) : null}
        {action}
      </div>
    </section>
  );
}
