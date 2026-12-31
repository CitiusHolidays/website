import { isRuntimeObject, isRuntimeString } from "../runtimeValues";
import { getCircuit, getSite } from "./catalogue";

export const SACRED_BHARAT_ENTRY_POINTS = Object.freeze({
  JOURNEY_PLANNER: "journey_planner",
  TRAIL: "trail",
});

export function normalizeSacredBharatIntentContext(input) {
  if (!(input && isRuntimeObject(input) && !Array.isArray(input))) {
    return null;
  }
  if (input.entryPoint === SACRED_BHARAT_ENTRY_POINTS.JOURNEY_PLANNER) {
    const site = isRuntimeString(input.templeId) ? getSite(input.templeId) : null;
    return site
      ? { entryPoint: SACRED_BHARAT_ENTRY_POINTS.JOURNEY_PLANNER, templeId: site.id }
      : null;
  }
  if (input.entryPoint === SACRED_BHARAT_ENTRY_POINTS.TRAIL) {
    const circuit = isRuntimeString(input.trailSlug) ? getCircuit(input.trailSlug) : null;
    return circuit ? { entryPoint: SACRED_BHARAT_ENTRY_POINTS.TRAIL, trailSlug: circuit.id } : null;
  }
  return null;
}

export function describeSacredBharatIntentContext(context) {
  const normalized = normalizeSacredBharatIntentContext(context);
  if (!normalized) {
    return null;
  }
  if (normalized.entryPoint === SACRED_BHARAT_ENTRY_POINTS.JOURNEY_PLANNER) {
    const temple = getSite(normalized.templeId);
    return temple
      ? {
          destination: `${temple.name}, ${temple.state}`,
          label: `Journey Planner · ${temple.name}`,
        }
      : null;
  }
  const circuit = getCircuit(normalized.trailSlug);
  return circuit ? { destination: circuit.name, label: `Trail · ${circuit.name}` } : null;
}
