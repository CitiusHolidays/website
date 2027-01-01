/**
 * What a log may say of a caught error. Its message and data can quote a name, an email or a whole
 * form, and Convex prints the arguments of a call it refuses, so only the kind of error is logged.
 */
export const failureName = (cause: unknown) => (cause instanceof Error ? cause.name : "unknown");
