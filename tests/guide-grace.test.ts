import { expect, it, vi } from "vitest";
import { GuideGrace, guideGraceMs } from "../src/main/remote/guide-grace";

it("only a verified guide sync resets the five-minute deadline", () => {
  vi.useFakeTimers();
  try {
    const drop = vi.fn();
    const grace = new GuideGrace(drop);
    grace.update(false);
    vi.advanceTimersByTime(guideGraceMs - 1);
    grace.update(false);
    expect(grace.overdue).toBe(false);
    vi.advanceTimersByTime(1);
    expect(drop).toHaveBeenCalledTimes(1);
    expect(grace.overdue).toBe(true);
    grace.update(true);
    grace.update(false);
    vi.advanceTimersByTime(60000);
    grace.update(true);
    vi.advanceTimersByTime(guideGraceMs);
    expect(grace.waiting).toBe(false);
    expect(drop).toHaveBeenCalledTimes(1);
    grace.update(false);
    vi.setSystemTime(Date.now() + guideGraceMs);
    expect(grace.overdue).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
