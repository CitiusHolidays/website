import {
  isRuntimeObject,
  isRuntimeString,
  type RuntimeObject,
  type RuntimeValue,
} from "./runtimeValues";

/** Reading JSON from Sent.dm that nobody has checked: a missing or odd field reads as nothing. */

/** Null when it is not JSON. */
export function parseJson(body: string): RuntimeValue {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

export function readField(value: RuntimeValue, key: string): RuntimeValue {
  // SAFETY: only parsed JSON comes here, where an object is a plain record or a list.
  return isRuntimeObject(value) ? (value as RuntimeObject)[key] : undefined;
}

/** The text of a field, or null when it is empty or something else. */
export function readText(value: RuntimeValue, key: string) {
  const found = readField(value, key);
  return isRuntimeString(found) && found ? found : null;
}
