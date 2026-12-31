/**
 * Whatever a page or a spec can hand over: a browser and `@playwright/test` take any value in these
 * places, and hand it on without looking inside.
 */
export type Anything = bigint | boolean | number | object | string | symbol | null | undefined;

/** Values by name, where only the page or the spec knows the names. */
interface ByName<Value> {
  [name: string | symbol]: Value;
}
export type AnythingByName = ByName<Anything>;
export type TextByName = ByName<string>;
