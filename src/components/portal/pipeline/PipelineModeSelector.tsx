// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes the ref and value handlers.
"use client";

import { type KeyboardEventHandler, type RefCallback, useRef } from "react";
import { Radio, RadioGroup } from "@/components/ui/application-radio";
import { SEGMENT_TRACK, segmentStyle } from "../segmentStyle";
import type { PipelineMode } from "./pipelineModel";

const PIPELINE_MODES = [
  ["sales", "Sales pipeline"],
  ["contracting", "Contracting pipeline"],
] as const;

function PipelineModeButton({
  active,
  buttonRef,
  label,
  onKeyDown,
  value,
}: {
  active: boolean;
  buttonRef: RefCallback<HTMLElement>;
  label: string;
  onKeyDown: KeyboardEventHandler<HTMLElement>;
  value: PipelineMode;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: Base UI renders the native radio input inside this full-hit-area label.
    <label className="relative cursor-pointer">
      <Radio
        appearance="hidden"
        aria-label={label}
        data-mode={value}
        onKeyDown={onKeyDown}
        ref={buttonRef}
        tabIndex={active ? 0 : -1}
        value={value}
      />
      <span
        className={`${segmentStyle(active)} px-3 text-sm peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-citius-blue peer-focus-visible:-outline-offset-2`}
      >
        {label.replace(" pipeline", "")}
        <span className="max-md:hidden">&nbsp;pipeline</span>
      </span>
    </label>
  );
}

export function PipelineModeSelector({
  mode,
  setMode,
}: {
  mode: PipelineMode;
  setMode: (mode: PipelineMode) => void;
}) {
  const refs = useRef(new Map<PipelineMode, HTMLElement>());
  const handleKeyDown: KeyboardEventHandler<HTMLElement> = (event) => {
    if (event.key !== "Home" && event.key !== "End") {
      return;
    }
    event.preventDefault();
    const nextMode = event.key === "Home" ? "sales" : "contracting";
    setMode(nextMode);
    queueMicrotask(() => refs.current.get(nextMode)?.focus());
  };

  return (
    <RadioGroup
      aria-label="Pipeline perspective"
      className={SEGMENT_TRACK}
      name="pipeline-perspective"
      onValueChange={setMode}
      value={mode}
    >
      {PIPELINE_MODES.map(([value, label]) => (
        <PipelineModeButton
          active={mode === value}
          buttonRef={(node) => {
            if (node) {
              refs.current.set(value, node);
            } else {
              refs.current.delete(value);
            }
          }}
          key={value}
          label={label}
          onKeyDown={handleKeyDown}
          value={value}
        />
      ))}
    </RadioGroup>
  );
}
