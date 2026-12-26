"use client";

import { type ReactNode, useEffect } from "react";
import { lateCodeHelp, useLateCode } from "@/components/portal/useLateCode";
import { browserSavesData, lateCode } from "@/lib/portal/lateCode";
import type { RecordKind, RecordLink } from "@/lib/portal/recordLink";
import { pointsAtRecord } from "@/lib/portal/recordRowClick";
import { RecordLoading, RecordNotLoaded } from "./RecordDocument";
import { RecordDrawerFrame } from "./RecordDrawerFrame";
import { isSharedRecordKind, RECORD_NAMES, type SharedRecordKind } from "./recordNames";
import { recordPreview } from "./recordPreviews";
import type { RecordDefinition, RecordWorkspace } from "./recordTypes";

type RecordDefinitions = Partial<Record<RecordKind, RecordDefinition>>;

/** Every kind's document. A list opens without it; it is there before a row is pressed. */
const recordKinds = lateCode<RecordDefinitions>(() =>
  import("./recordKinds").then((module) => module.RECORD_DEFINITIONS)
);

const INTENT_EVENTS = ["pointerover", "focusin", "touchstart"] as const;

/** Pointing at a row, or reaching it by the keyboard, is intent to open it. */
function fetchOnRowIntent() {
  if (browserSavesData()) {
    return;
  }
  const stop = () => {
    for (const name of INTENT_EVENTS) {
      document.removeEventListener(name, onIntent);
    }
  };
  function onIntent({ target }: Event) {
    if (target instanceof Element && pointsAtRecord(target)) {
      stop();
      recordKinds.ahead();
    }
  }
  for (const name of INTENT_EVENTS) {
    document.addEventListener(name, onIntent, { passive: true });
  }
  return stop;
}

function SharedRecord({
  id,
  kind,
  workspace,
}: {
  id: string;
  kind: SharedRecordKind;
  workspace: RecordWorkspace;
}) {
  const { code, outdated, status } = useLateCode(recordKinds, true);
  const Document = code?.[kind]?.Document;
  if (Document) {
    return <Document id={id} workspace={workspace} />;
  }
  return status === "failed" ? (
    <RecordNotLoaded {...RECORD_NAMES[kind]} help={lateCodeHelp(recordKinds, outdated)} />
  ) : (
    <RecordLoading {...RECORD_NAMES[kind]} preview={recordPreview({ id, kind }, workspace)} />
  );
}

/** The record drawer of every workspace page, with the kinds those pages share. */
export function RecordDrawerProvider({
  children,
  workspace,
}: {
  children: ReactNode;
  workspace: RecordWorkspace;
}) {
  const { code: definitions } = useLateCode(recordKinds, false);
  useEffect(fetchOnRowIntent, []);
  const renderRecord = ({ id, kind }: RecordLink) =>
    isSharedRecordKind(kind) ? <SharedRecord id={id} kind={kind} workspace={workspace} /> : null;
  return (
    <RecordDrawerFrame
      allowed={Boolean(workspace.allowed)}
      covered={Boolean(workspace.modal)}
      listedIds={(kind) => definitions?.[kind]?.listOrder(workspace) ?? []}
      renderRecord={renderRecord}
    >
      {children}
    </RecordDrawerFrame>
  );
}
