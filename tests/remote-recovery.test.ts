import { expect, it, vi, afterEach } from "vitest";
import { LinkRecovery } from "../src/renderer/remote/link-recovery";
import {
  parseRestart,
  restartSdp,
  RestartSequence,
  parseResume,
  resumeSdp,
} from "../src/main/remote/ice-restart";

function fixture() {
  vi.useFakeTimers();
  const ping = vi.fn(),
    phase = vi.fn(),
    restart = vi.fn(),
    expire = vi.fn();
  const link = new LinkRecovery(ping, phase, restart, expire);
  link.capable = true;
  return { link, ping, phase, restart, expire };
}
afterEach(() => {
  vi.useRealTimers();
});

it("keeps the same connection on short outages, requiring a current bidirectional reply", () => {
  const { link, ping, phase, restart, expire } = fixture();
  link.tick(true);
  const original = ping.mock.calls[0][0];
  link.tick(false);
  vi.advanceTimersByTime(3100);
  link.tick(true);
  const next = ping.mock.lastCall![0];
  expect(original).not.toBe(next);
  link.acknowledged(original, true);
  link.acknowledged(next, false);
  expect(link.waiting).toBe(true);
  link.acknowledged(next, true);
  expect(link.waiting).toBe(false);
  expect(phase.mock.calls).toEqual([["waiting"], ["checking"]]);
  expect(restart).not.toHaveBeenCalled();
  expect(expire).not.toHaveBeenCalled();
});

it("detects a one-way stall even when ICE stays connected and the peer keeps sending", () => {
  const { link, ping, restart } = fixture();
  link.tick(true);
  vi.advanceTimersByTime(4000);
  link.tick(true);
  expect(link.waiting).toBe(true);
  expect(ping.mock.lastCall![0]).not.toBe(ping.mock.calls[0][0]);
  vi.advanceTimersByTime(5000);
  link.tick(true);
  expect(restart).toHaveBeenCalledOnce();
  link.acknowledged(ping.mock.lastCall![0], true);
  expect(link.waiting).toBe(false);
});

it("does not prolong an outage through flapping or overlapping restarts", () => {
  const { link, restart, expire } = fixture();
  link.lost();
  for (let i = 1; i <= 11; i++) {
    vi.advanceTimersByTime(1000);
    link.tick(i % 2 === 0);
    if (i < 5) expect(restart).not.toHaveBeenCalled();
    if (i < 10) expect(expire).not.toHaveBeenCalled();
  }
  expect(restart).toHaveBeenCalledOnce();
  expect(expire.mock.calls).toEqual([["rtcDisconnects"]]);
});

it("waits for a current reply after ICE recovers before ordered data", () => {
  const { link, ping, phase, expire } = fixture();
  link.tick(true);
  const old = ping.mock.lastCall![0];
  link.iceLost();
  vi.advanceTimersByTime(5600);
  link.tick(false);
  link.iceRestored();
  link.tick(true);
  vi.advanceTimersByTime(5500);
  link.tick(true);
  link.acknowledged(old, true);
  expect(link.waiting).toBe(true);
  expect(expire).not.toHaveBeenCalled();
  link.acknowledged(ping.mock.lastCall![0], true);
  expect(phase.mock.lastCall).toEqual(["checking"]);
  expect(link.waiting).toBe(false);
  link.lost();
  vi.advanceTimersByTime(10000);
  link.tick(true);
  expect(expire).toHaveBeenCalledOnce();
});

it("does not restart a recovered ICE path while waiting for data", () => {
  const { link, restart, ping, phase, expire } = fixture();
  link.iceLost();
  vi.advanceTimersByTime(4800);
  link.iceRestored();
  link.tick(true);
  vi.advanceTimersByTime(20600);
  link.tick(true);
  expect(restart).not.toHaveBeenCalled();
  expect(expire).not.toHaveBeenCalled();
  expect(link.waiting).toBe(true);
  link.acknowledged(ping.mock.lastCall![0], true);
  expect(phase.mock.lastCall).toEqual(["checking"]);
});

it("keeps the old ICE pair when a late disconnect races a ten-second transfer outage", () => {
  const { link, ping, restart, expire } = fixture();
  link.tick(true);
  vi.advanceTimersByTime(4000);
  link.tick(true);
  vi.advanceTimersByTime(3400);
  link.iceLost();
  vi.advanceTimersByTime(2600);
  link.tick(false);
  vi.advanceTimersByTime(250);
  link.iceRestored();
  link.tick(false); // ICE connected before the peer connection event.
  vi.advanceTimersByTime(2300);
  link.tick(true);
  link.acknowledged(ping.mock.lastCall![0], true);
  expect(link.waiting).toBe(false);
  expect(restart).not.toHaveBeenCalled();
  expect(expire).not.toHaveBeenCalled();
});

it("keeps a ten-second outage and expires an uninterrupted black hole", () => {
  const { link, restart, ping, expire } = fixture();
  link.iceLost();
  for (let n = 1; n <= 10; n++) {
    vi.advanceTimersByTime(1000);
    link.tick(false);
    expect(restart).toHaveBeenCalledTimes(n < 8 ? 0 : 1);
  }
  expect(restart).toHaveBeenCalledOnce();
  expect(expire).not.toHaveBeenCalled();
  vi.advanceTimersByTime(650);
  link.iceRestored();
  link.tick(true);
  link.acknowledged(ping.mock.lastCall![0], true);
  expect(link.waiting).toBe(false);
  link.iceLost();
  vi.advanceTimersByTime(12000);
  link.tick(false);
  expect(expire).toHaveBeenCalledOnce();
});

it("limits reply grace to one restored path and an absolute 30 seconds", () => {
  const { link, expire, restart } = fixture();
  link.iceLost();
  vi.advanceTimersByTime(8000);
  link.tick(false);
  link.iceRestored();
  link.tick(true);
  vi.advanceTimersByTime(21999);
  link.iceLost();
  link.iceRestored();
  link.tick(true);
  expect(expire).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  link.tick(true);
  expect(expire).toHaveBeenCalledOnce();
  expect(restart).toHaveBeenCalledOnce();
});

it("does not extend a stale, unconfirmed or lost route", () => {
  for (const state of ["late", "unconfirmed", "lost"]) {
    const { link, expire } = fixture();
    if (state === "unconfirmed") link.lost();
    else link.iceLost();
    vi.advanceTimersByTime(state === "late" ? 12000 : 8000);
    link.iceRestored();
    if (state !== "late")
      vi.advanceTimersByTime(state === "unconfirmed" ? 2000 : 4000);
    link.tick(state !== "lost");
    expect(expire).toHaveBeenCalledOnce();
  }
});

it("restarts failed ICE immediately, but never retries after deliberate stop", () => {
  const { link, restart, expire, ping } = fixture();
  link.lost("rtcFailures");
  expect(restart).toHaveBeenCalledOnce();
  link.stop();
  vi.advanceTimersByTime(20000);
  link.lost();
  link.tick(true);
  expect(restart).toHaveBeenCalledOnce();
  expect(ping).not.toHaveBeenCalled();
  expect(expire).not.toHaveBeenCalled();
});

it("never negotiates with a peer that did not advertise restart support", () => {
  const { link, restart, phase, ping } = fixture();
  link.capable = false;
  link.lost();
  vi.advanceTimersByTime(6000);
  link.tick(true);
  expect(phase).toHaveBeenLastCalledWith("checking");
  expect(restart).not.toHaveBeenCalled();
  expect(ping).not.toHaveBeenCalled();
});

it("binds ICE renegotiation to exactly one pending generation on the existing session", () => {
  const seq = new RestartSequence();
  expect(seq.answer(0)).toBe(false);
  expect(seq.offer(2)).toBe(false);
  expect(seq.offer(1)).toBe(true);
  expect(seq.offer(2)).toBe(false);
  expect(seq.answer(2)).toBe(false);
  expect(seq.answer(1)).toBe(true);
  expect(seq.answer(1)).toBe(false);
  expect(seq.offer(1)).toBe(false);
  expect(seq.offer(2)).toBe(true);
  const sdp = "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
  const marked = restartSdp(sdp, 1);
  expect(parseRestart(sdp)).toBeUndefined();
  expect(parseRestart(marked)).toEqual({ sdp, generation: 1 });
  expect(parseRestart(marked + marked)).toBeNull();
  expect(parseRestart(marked.replace(":1", ":-1"))).toBeNull();
  expect(() => restartSdp(marked, 2)).toThrow();
});

it("keeps automatic resume distinct from a manual open and an ICE restart", () => {
  const sdp = "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
  const previous = "a".repeat(43);
  const marked = resumeSdp(sdp, previous);
  expect(parseResume(marked)).toEqual({ sdp, previous });
  expect(parseResume(sdp)).toBeUndefined();
  expect(parseResume(marked + marked)).toBeNull();
  expect(parseResume(marked.replace(previous, "abc"))).toBeNull();
  expect(parseResume(restartSdp(sdp, 1) + marked)).toBeNull();
  expect(parseRestart(marked + restartSdp(sdp, 1))).toBeNull();
  expect(() => resumeSdp(marked, previous)).toThrow();
  expect(() => resumeSdp(sdp, previous + "\n")).toThrow();
});
