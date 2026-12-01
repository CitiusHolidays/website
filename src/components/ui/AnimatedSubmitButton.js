"use client";

import {
  AnimatePresence,
  domMax,
  LazyMotion,
  m,
  useReducedMotion,
  useTime,
  useTransform,
} from "motion/react";
import {
  contextualIconMotion,
  PUBLIC_PRESS_TRANSITION,
  publicPressTarget,
} from "@/lib/publicInteractionMotion";

const EASE = [0.23, 1, 0.32, 1];

// The pill resizes with a layout (transform) animation when the icon arrives or leaves, so it
// opens out only when there is a state to show. Children animate position so text never stretches.
function Badge({ state }) {
  const shouldReduceMotion = useReducedMotion();
  return (
    <m.div
      className="bg-citius-orange text-public-night transition-colors duration-200 fine-hover:hover:bg-[#ffa53d]"
      layout
      style={styles.badge}
      transition={{ layout: shouldReduceMotion ? { duration: 0 } : { duration: 0.22, ease: EASE } }}
    >
      <AnimatePresence initial={false}>
        {state === "idle" ? null : <Icon key="icon" state={state} />}
      </AnimatePresence>
      <Label state={state} />
    </m.div>
  );
}

const Icon = ({ state }) => {
  const shouldReduceMotion = useReducedMotion();
  const iconMotion = contextualIconMotion(shouldReduceMotion);
  const StateIcon = { error: X, processing: Loader, success: Check }[state];
  const IconComponent = StateIcon ? <StateIcon /> : null;

  return (
    <m.span
      animate={{ opacity: 1, transform: "scale(1)" }}
      exit={{ opacity: 0, transform: "scale(0.6)" }}
      initial={{ opacity: 0, transform: "scale(0.6)" }}
      layout="position"
      style={styles.iconContainer}
      transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.18, ease: EASE }}
    >
      <AnimatePresence initial={false}>
        <m.span
          animate={iconMotion.animate}
          exit={iconMotion.exit}
          initial={iconMotion.initial}
          key={state}
          style={styles.icon}
          transition={iconMotion.transition}
        >
          {IconComponent}
        </m.span>
      </AnimatePresence>
    </m.span>
  );
};

const ICON_SIZE = 20;
const STROKE_WIDTH = 2;
const VIEW_BOX_SIZE = 24;

const svgProps = {
  fill: "none",
  height: ICON_SIZE,
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  strokeWidth: STROKE_WIDTH,
  viewBox: `0 0 ${VIEW_BOX_SIZE} ${VIEW_BOX_SIZE}`,
  width: ICON_SIZE,
};

function Check() {
  return (
    <m.svg {...svgProps}>
      <m.polyline points="4 12 9 17 20 6" {...animations} />
    </m.svg>
  );
}

function Loader() {
  const shouldReduceMotion = useReducedMotion();

  if (shouldReduceMotion) {
    return <LoaderGraphic style={{ transform: "rotate(0deg)" }} />;
  }

  return <RotatingLoader />;
}

function RotatingLoader() {
  const time = useTime();
  const rotate = useTransform(time, [0, 1000], [0, 360], { clamp: false });

  return <LoaderGraphic style={{ rotate }} />;
}

function LoaderGraphic({ style }) {
  return (
    <m.div
      style={{
        alignItems: "center",
        display: "flex",
        height: ICON_SIZE,
        justifyContent: "center",
        width: ICON_SIZE,
        ...style,
      }}
    >
      <m.svg {...svgProps}>
        <m.path d="M21 12a9 9 0 1 1-6.219-8.56" {...animations} />
      </m.svg>
    </m.div>
  );
}

function X() {
  return (
    <m.svg {...svgProps}>
      <m.line x1="6" x2="18" y1="6" y2="18" {...animations} />
      <m.line x1="18" x2="6" y1="6" y2="18" {...secondLineAnimation} />
    </m.svg>
  );
}

const animations = {
  animate: { pathLength: 1 },
  initial: { pathLength: 0 },
  transition: { damping: 20, stiffness: 150, type: "spring" },
};

const secondLineAnimation = {
  ...animations,
  transition: { ...animations.transition, delay: 0.1 },
};

const Label = ({ state }) => (
  <m.span layout="position" style={{ position: "relative" }}>
    <AnimatePresence initial={false} mode="sync">
      <m.div
        animate={{
          filter: "blur(0px)",
          opacity: 1,
          position: "relative",
          transform: "translateY(0)",
        }}
        exit={{
          filter: "blur(6px)",
          opacity: 0,
          position: "absolute",
          transform: "translateY(8px)",
        }}
        initial={{
          filter: "blur(6px)",
          opacity: 0,
          position: "absolute",
          transform: "translateY(-8px)",
        }}
        key={state}
        style={{ textWrap: "nowrap" }}
        transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
      >
        {STATES[state]}
      </m.div>
    </AnimatePresence>
  </m.span>
);

const styles = {
  badge: {
    alignItems: "center",
    borderRadius: 999,
    display: "flex",
    fontWeight: 600,
    gap: 8,
    justifyContent: "center",
    overflow: "hidden",
    padding: "12px 20px",
  },
  icon: {
    left: 0,
    position: "absolute",
    top: 0,
  },
  iconContainer: {
    alignItems: "center",
    display: "flex",
    height: 20,
    justifyContent: "center",
    position: "relative",
    width: ICON_SIZE,
  },
};

const STATES = {
  error: "Try sending again",
  idle: "Send Message",
  processing: "Sending…",
  success: "Sent!",
};

export default function AnimatedSubmitButton({ state, isSubmitting }) {
  const shouldReduceMotion = useReducedMotion();
  return (
    <m.button
      className="flex w-full justify-center"
      disabled={isSubmitting}
      transition={PUBLIC_PRESS_TRANSITION}
      type="submit"
      whileTap={publicPressTarget(shouldReduceMotion)}
    >
      {/* The site loads domAnimation; this pill also needs layout animation for its resize. */}
      <LazyMotion features={domMax}>
        <Badge state={state} />
      </LazyMotion>
    </m.button>
  );
}
