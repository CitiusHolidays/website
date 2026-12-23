import { Check, ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { TRIP_HEADER } from "../parts/photo/photoCrop";
import styles from "./phone.module.css";

function StatusBar() {
  return (
    <div className={styles.status}>
      <span>9:41</span>
      <svg aria-hidden="true" fill="currentColor" height="14" viewBox="0 0 68 14" width="68">
        <rect height="5" rx="1" width="3.4" x="0" y="8" />
        <rect height="7" rx="1" width="3.4" x="5" y="6" />
        <rect height="10" rx="1" width="3.4" x="10" y="3" />
        <rect height="13" rx="1" width="3.4" x="15" y="0" />
        <path d="M31 2.2c2.7 0 5.1 1 6.9 2.7l-1.5 1.6A7.7 7.7 0 0 0 31 4.5c-2.1 0-4 .8-5.4 2l-1.5-1.6A10 10 0 0 1 31 2.2Zm0 4.6c1.5 0 2.8.6 3.8 1.5L31 12.5l-3.8-4.2c1-.9 2.3-1.5 3.8-1.5Z" />
        <rect fillOpacity=".35" height="12" rx="3.5" width="21" x="43" y=".5" />
        <rect height="9" rx="2.2" width="18" x="44.5" y="2" />
        <rect fillOpacity=".5" height="4" rx=".9" width="1.8" x="65" y="4.5" />
      </svg>
    </div>
  );
}

/**
 * The traveller's phone with one screen of the app on it. It is a picture for the office: a screen
 * reader skips it, because the form beside it says the same. Show only what the traveller would read,
 * from the same data; `caption` is the office's own word about it and stands under the phone.
 */
export function PhoneFrame({
  bare = false,
  caption,
  children,
  title,
}: {
  /** For a screen that draws its own top, such as the trip's cover or an email. */
  bare?: boolean;
  caption?: ReactNode;
  children?: ReactNode;
  title?: string;
}) {
  return (
    <>
      <div aria-hidden="true" className={styles.phone} data-testid="traveller-phone">
        <div className={styles.screen}>
          {bare ? (
            children
          ) : (
            <>
              <StatusBar />
              <div className={styles.bar}>
                <span className={styles.round}>
                  <ChevronLeft size={26} strokeWidth={2.2} />
                </span>
                <span className={styles.barTitle}>{title}</span>
              </div>
              <PhoneBody>{children}</PhoneBody>
            </>
          )}
        </div>
      </div>
      {caption ? (
        <p className="mt-2 max-w-64 text-[length:var(--portal-meta-size)] text-brand-muted">
          {caption}
        </p>
      ) : null}
    </>
  );
}

/**
 * One thing from a screen, without the phone around it: for a narrow place beside what changes it.
 * Like the phone, it is a picture, and a line breaks in it where it breaks in the traveller's hand.
 */
export function PhonePiece({ children }: { children: ReactNode }) {
  return (
    <div aria-hidden="true" className={styles.piece} data-testid="traveller-phone-piece">
      {children}
    </div>
  );
}

/** The part of a screen that scrolls. The keyboard passes it by, like the rest of the picture. */
function PhoneBody({ children }: { children: ReactNode }) {
  return (
    <div className={styles.body} tabIndex={-1}>
      {children}
    </div>
  );
}

/** An email on the phone: the status bar, then the letter. */
export function PhoneMail({ children }: { children: ReactNode }) {
  return (
    <>
      <StatusBar />
      <PhoneBody>{children}</PhoneBody>
    </>
  );
}

/** The trip's header: the photo with the trip's name on it, and the page's white sheet under it. */
export function PhoneCover({
  children,
  focus,
  frame,
  photo,
  tag,
  title,
}: {
  children?: ReactNode;
  /** The point of the photo that must stay in view, from 0 to 1 on each side. */
  focus?: { x: number; y: number };
  /** Where the photo stands in the header, in the phone's own points. */
  frame: { height: number; top: number };
  photo: string | null;
  /** For example "In 23 days". */
  tag?: string;
  title: string;
}) {
  const { height, top } = frame;
  const { x, y } = focus ?? { x: 0.5, y: 0.5 };
  const picture = (at: number, mirrored = false) =>
    photo ? (
      // biome-ignore lint/performance/noImgElement: a private storage address, shown once at this size.
      <img
        alt=""
        className={`${styles.coverPicture} ${mirrored ? styles.coverMirror : ""}`}
        height={height}
        src={photo}
        style={{ height, objectPosition: `${x * 100}% ${y * 100}%`, top: at }}
        width={402}
      />
    ) : null;
  return (
    <>
      <div className={styles.cover}>
        {picture(top)}
        {/* A photo that ends above the header's foot goes on under itself, as water does. */}
        {top + height < TRIP_HEADER.height ? picture(top + height, true) : null}
        <div className={styles.coverShade} />
        <StatusBar />
        <div className={styles.coverWords}>
          {tag ? <span className={styles.coverTag}>{tag}</span> : null}
          <div className={styles.coverTitle}>{title}</div>
          <div className={styles.lead}>{children}</div>
        </div>
      </div>
      <div className={styles.coverSheet} />
    </>
  );
}

export function PhoneHeading({ aside, children }: { aside?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.headingRow}>
      <span className={styles.heading}>{children}</span>
      {aside ? <span className={styles.muted}>{aside}</span> : null}
    </div>
  );
}

const TEXT = {
  body: "",
  lead: styles.lead,
  small: styles.small,
  strong: styles.strong,
} as const;

export function PhoneText({
  children,
  muted = false,
  size = "body",
}: {
  children: ReactNode;
  muted?: boolean;
  size?: keyof typeof TEXT;
}) {
  return <p className={`${TEXT[size]} ${muted ? styles.muted : ""}`}>{children}</p>;
}

/** White card. With `rows`, each child is a row with a hairline between. */
export function PhoneCard({ children, rows = false }: { children: ReactNode; rows?: boolean }) {
  return <div className={`${styles.card} ${rows ? styles.rows : ""}`}>{children}</div>;
}

/** The pale box for what Citius adds: a hotel's note, what changed, a word for this trip. */
export function PhoneNote({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <div className={styles.note}>
      {title ? <strong>{title}</strong> : null}
      <p>{children}</p>
    </div>
  );
}

/** A stop or a flight: its time, then what happens. */
export function PhoneTimed({ children, time }: { children: ReactNode; time: string }) {
  return (
    <div className={styles.timed}>
      <span className={styles.strong}>{time}</span>
      <div>{children}</div>
    </div>
  );
}

/** A row with a mark before it or a round button after it. */
export function PhoneEntry({
  after,
  before,
  children,
}: {
  after?: ReactNode;
  before?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.entry}>
      {before}
      <div className={styles.entryText}>{children}</div>
      {after ? <span className={styles.round}>{after}</span> : null}
    </div>
  );
}

export function PhoneTick({ done }: { done: boolean }) {
  return (
    <span className={`${styles.tick} ${done ? styles.tickDone : ""}`}>
      {done ? <Check size={16} strokeWidth={3} /> : null}
    </span>
  );
}

export function PhonePills({ children }: { children: ReactNode }) {
  return <div className={styles.pills}>{children}</div>;
}

export function PhonePill({ children }: { children: ReactNode }) {
  return <span className={styles.pill}>{children}</span>;
}

/** An announcement, under Updates. */
export function PhoneMessage({ children }: { children: ReactNode }) {
  return <div className={styles.message}>{children}</div>;
}

export function PhoneButton({ children }: { children: ReactNode }) {
  return <span className={styles.button}>{children}</span>;
}

export function PhonePicture({ src }: { src: string }) {
  // biome-ignore lint/performance/noImgElement: a private storage address, shown once at this size.
  return <img alt="" className={styles.picture} height={160} src={src} width={362} />;
}
