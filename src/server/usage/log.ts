/**
 * Error logging with no personal data: one JSON line per error.
 *
 * An error's message is never logged. A database error's message holds the
 * values of the query, which can be a name, an email address or a password
 * hash. What is logged is the kind of error, its code, and where in our code
 * it happened.
 */
export type ErrorFacts = {
  kind: string;
  code?: string;
  /** Up to six places in the code, innermost first. */
  at: string[];
  cause?: ErrorFacts;
};

const SAFE = /^[A-Za-z0-9_.-]{1,60}$/;

export function errorFacts(error: unknown, depth = 0): ErrorFacts {
  if (!(error instanceof Error)) return { kind: typeof error, at: [] };
  const code = (error as { code?: unknown }).code;
  const at = (error.stack ?? "")
    .split("\n")
    // A message can have several lines; only real stack lines are kept.
    .filter((line) => /^\s+at .*:\d+:\d+\)?$/.test(line))
    .slice(0, 6)
    .map((line) => line.trim().replace(/^at /, "").slice(0, 200));
  return {
    kind: SAFE.test(error.name) ? error.name : "Error",
    ...(typeof code === "string" && SAFE.test(code) ? { code } : {}),
    at,
    ...(error.cause && depth < 2 ? { cause: errorFacts(error.cause, depth + 1) } : {}),
  };
}

/** `where` is a fixed name such as `email.send`, never a value from a request. */
export function logError(where: string, error: unknown): void {
  console.error(
    JSON.stringify({
      level: "error",
      time: new Date().toISOString(),
      where,
      ...errorFacts(error),
    }),
  );
}
