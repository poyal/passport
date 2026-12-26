import {
  errorCategory,
  rtcError,
  requestCause,
  type AppFailure,
  type EventDetail,
} from "../../shared/remote-events";

function classify(error: unknown, message: unknown): AppFailure["category"] {
  if (
    message === "ResizeObserver loop limit exceeded" ||
    message === "ResizeObserver loop completed with undelivered notifications."
  )
    return "ResizeObserverLoop";
  if (!(error instanceof Error || error instanceof DOMException))
    return "Unknown";
  const name = errorCategory.safeParse(error.name);
  if (!name.success) return "Unknown";
  if (typeof error.message === "string") {
    const text = error.message.slice(0, 512);
    if (name.data === "TypeError") {
      if (text.startsWith("Cannot read properties of null ")) return "ReadNull";
      if (text.startsWith("Cannot read properties of undefined "))
        return "ReadUndefined";
      if (text.endsWith(" is not a function")) return "NotCallable";
    }
    if (
      name.data === "RangeError" &&
      text === "Maximum call stack size exceeded"
    )
      return "StackOverflow";
  }
  return name.data;
}

// Keep only coordinates in this renderer bundle. Never return a filename,
// function string, stack, exception message or rejection value.
function locationInBundle(
  event: ErrorEvent | PromiseRejectionEvent,
  error: unknown,
) {
  let line: number, column: number;
  if ("filename" in event && event.filename === import.meta.url) {
    line = event.lineno;
    column = event.colno;
  } else {
    if (!(error instanceof Error) || typeof error.stack !== "string") return;
    const frame = error.stack.slice(0, 4096).split("\n", 2)[1]?.trim();
    if (!frame?.startsWith("at ")) return;
    const match = /:(\d{1,8}):(\d{1,8})\)?$/.exec(frame);
    if (!match) return;
    const prefix = frame.slice(0, match.index);
    if (
      prefix !== "at " + import.meta.url &&
      !prefix.endsWith("(" + import.meta.url)
    )
      return;
    line = Number(match[1]);
    column = Number(match[2]);
  }
  if (
    [line, column].every(
      (v) => Number.isSafeInteger(v) && v > 0 && v <= 10_000_000,
    )
  )
    return { line, column };
}

export function appFailure(
  event: ErrorEvent | PromiseRejectionEvent,
): AppFailure {
  const kind = event.type === "unhandledrejection" ? "rejection" : "exception";
  const result: AppFailure = { kind, category: "Unknown" };
  // Arbitrary rejected objects may have throwing getters.
  try {
    const error = "reason" in event ? event.reason : event.error;
    result.category = classify(
      error,
      "message" in event ? event.message : undefined,
    );
    const site = locationInBundle(event, error);
    if (site) result.site = site;
  } catch {
    // Diagnostic handling must never create another window error.
  }
  return result;
}

export function channelFailure(event: Event): EventDetail {
  const error = (event as RTCErrorEvent).error;
  const detail = rtcError.safeParse(error?.errorDetail);
  const cause = error?.sctpCauseCode;
  return {
    rtcError: detail.success ? detail.data : "unknown",
    ...(typeof cause === "number" &&
    Number.isInteger(cause) &&
    cause >= 0 &&
    cause <= 65535
      ? { sctpCause: cause }
      : {}),
  };
}

export function requestFailure(kind: string, code?: unknown): EventDetail {
  const cause =
    code === undefined ? undefined : requestCause.safeParse(code).data;
  return { ...requestOperation(kind), ...(cause && { cause }) };
}

function requestOperation(
  kind: string,
): Extract<EventDetail, { operation: string }> {
  switch (kind) {
    case "connect":
    case "history":
    case "probe":
    case "device-usage":
    case "retire":
      return { operation: kind };
    case "watch":
    case "unwatch":
      return { operation: "watch" };
    case "take":
    case "release":
      return { operation: "control" };
    case "input":
    case "paste":
      return { operation: "input" };
    case "layout":
    case "move":
    case "add":
    case "close":
      return { operation: "layout" };
  }
  if (kind.startsWith("files.")) return { operation: "files" };
  if (/^(file|transfer|image)\./.test(kind)) return { operation: "transfer" };
  if (kind === "inbox" || /^(share|activity)\./.test(kind))
    return { operation: "share" };
  return { operation: "other" };
}
