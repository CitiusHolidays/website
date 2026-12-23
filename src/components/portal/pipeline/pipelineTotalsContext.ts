"use client";

import { createContext } from "react";
import type { StageTotals } from "../workspace/stageBar/stageTotals";

/** The board's one stage-count subscription, read by its stage bar and its column headings. */
export const PipelineTotalsContext = createContext<StageTotals | undefined>(undefined);
