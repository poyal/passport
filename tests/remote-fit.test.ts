import { describe, expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
import { appearanceSchema } from "../src/shared/model";
import {
  fitViewer,
  fittedFontSize,
  hasAgentFooter,
  manualFontSize,
  watchAgentAlignment,
} from "../src/renderer/remote/fit";
import { viewerTerminal } from "../src/renderer/remote/history";
import {
  extraRows,
  historyView,
  marginWheel,
} from "../src/renderer/remote/history-view";
import { agentBoundary } from "../src/renderer/agent-history";

describe("Orbit terminal fitting", () => {
  it("keeps each host pane's original size independent of the fit cache and manual zoom", () => {
    const settings = appearanceSchema.parse({
      fontSize: 17,
      lineHeight: 1.4,
      letterSpacing: 1,
    });
    const pane = { offsetWidth: 400, offsetHeight: 300 } as HTMLElement;
    const fit = fitViewer(pane, settings, "original");
    const first = viewerTerminal();
    const second = viewerTerminal();
    try {
      fit(first, undefined, 12);
      fit(second, undefined, 19);
      expect(first.options.fontSize).toBe(12);
      expect(second.options.fontSize).toBe(19);
      expect(first.options.letterSpacing).toBe(1);
      expect(first.options.lineHeight).toBe(1.4);
      first.resize(132, 33);
      fit(first, undefined, 12);
      expect(first.options.fontSize).toBe(12);
      fit(second, undefined, 15);
      expect(second.options.fontSize).toBe(15);
      fitViewer(pane, settings, "manual")(first, undefined, 12);
      expect(first.options.fontSize).toBe(17);
      expect(second.options.fontSize).toBe(15);
      expect([first.cols, first.rows]).toEqual([132, 33]);
    } finally {
      first.dispose();
      second.dispose();
    }
  });

  it.each([1, 1.25, 1.5, 2])(
    "fills a wide pane at %sx without clipping the footer or changing the host grid",
    (dpr) => {
      vi.stubGlobal("window", { devicePixelRatio: dpr });
      try {
        const settings = appearanceSchema.parse({});
        const pane = {
          offsetWidth: 1218,
          offsetHeight: 1067,
          clientWidth: 1218,
          clientHeight: 1067,
        } as HTMLElement;
        const options = { fontSize: 14, lineHeight: 1.2, letterSpacing: 0 };
        // As in the DOM renderer, spacing and line height use device pixels.
        const element = {
          get offsetWidth() {
            const cell =
              options.fontSize * 0.6 * dpr + Math.round(options.letterSpacing);
            return Math.round((cell * 93) / dpr);
          },
          get offsetHeight() {
            const glyph = Math.ceil(options.fontSize * 1.3 * dpr);
            return Math.round(
              (Math.floor(glyph * options.lineHeight) * 39) / dpr,
            );
          },
        };
        const term = {
          cols: 93,
          rows: 39,
          element,
          options,
        } as unknown as Terminal;
        const auto = fitViewer(pane, settings, "both");
        auto(term);
        const first = { ...options };
        const original = fitViewer(pane, settings, "original");
        original(term, undefined, 12);
        expect(options).toEqual({
          fontSize: 12,
          lineHeight: 1.2,
          letterSpacing: 0,
        });
        // An older host without a font size must fall back to full fit.
        original(term);
        expect(options).toEqual(first);
        expect(element.offsetWidth).toBeGreaterThan(1140);
        expect(element.offsetWidth).toBeLessThanOrEqual(1202);
        expect(element.offsetHeight).toBeLessThanOrEqual(1051);
        expect(options.lineHeight).toBeGreaterThanOrEqual(1);
        expect(options.lineHeight).toBeLessThan(settings.lineHeight);
        fitViewer(pane, settings, "height")(term);
        expect(options.lineHeight).toBe(1.2);
        expect(options.letterSpacing).toBe(0);
        expect(element.offsetHeight).toBeLessThanOrEqual(1051);
        fitViewer(pane, settings, "manual")(term);
        expect(options).toEqual({
          fontSize: 14,
          lineHeight: 1.2,
          letterSpacing: 0,
        });
        auto(term);
        expect(options).toEqual(first);
        fitViewer(pane, { ...settings, lineHeight: 1.5 }, "both")(term);
        expect(options.lineHeight).toBe(1.5);
        expect(options.letterSpacing).toBe(0);
        fitViewer(pane, { ...settings, letterSpacing: 1 }, "both")(term);
        expect(options.letterSpacing).toBe(options.fontSize / 14);
        expect(options.lineHeight).toBe(1.2);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it("scrolls the margins in pixels, lines and pages, with independent trackpad remainders", () => {
    const scroll = marginWheel();
    expect(scroll(-5, 0, 800, 40)).toBeCloseTo(0);
    expect(scroll(-15, 0, 800, 40)).toBe(-1);
    expect(scroll(19, 0, 800, 40)).toBe(0);
    expect(scroll(-21, 0, 800, 40)).toBe(-1);
    expect(scroll(3, 1, 800, 40)).toBe(3);
    expect(scroll(-1, 2, 800, 40)).toBe(-40);
    expect(scroll(-1, 0, 0, 40)).toBe(0);
    expect(marginWheel()(100, 0, 800, 64)).toBe(8);
  });

  it.each([0, 100])(
    "excludes older output through a repaint, trim and clear with %i prior lines",
    async (lines) => {
      const term = viewerTerminal();
      const write = (s: string) =>
        new Promise<void>((resolve) => term.write(s, resolve));
      try {
        term.resize(109, 29);
        await write("old\r\n".repeat(lines));
        const b = term.buffer.normal;
        const start = agentBoundary(term)!;
        expect(start.line).toBe(b.baseY + 29);
        await write("\x1b[2J\x1b[H" + "new\r\n".repeat(100));
        expect(start.isDisposed).toBe(false);
        expect(b.getLine(start.line)?.translateToString(true)).toBe("new");
        await write("\x1b[?1049h");
        expect(agentBoundary(term)).toBeUndefined();
        await write("\x1b[?1049l\x1b[3J");
        expect(start.isDisposed).toBe(true);
      } finally {
        term.dispose();
      }
    },
  );

  it("uses only complete spare rows and keeps the live grid at fractional scale", () => {
    expect(extraRows(858, 16, 29, 2400)).toBe(24);
    expect(extraRows(858, 16.5, 28, 2400)).toBe(24);
    expect(extraRows(857, 16.5, 28, 2400)).toBe(23);
    expect(extraRows(858, 16, 29, 5)).toBe(5);
    expect(extraRows(858, 16, 29, 0)).toBe(0);
    expect(extraRows(440, 16, 29, 2400)).toBe(0);
    expect(extraRows(858, 0, 29, 2400)).toBe(0);
  });

  it("keeps pre-launch rows out and releases the run marker on shell return", async () => {
    const term = viewerTerminal();
    const write = (s: string) =>
      new Promise<void>((resolve) => term.write(s, resolve));
    const view = historyView(term, { clientHeight: 900 } as HTMLElement);
    try {
      term.resize(109, 29);
      await write("shell\r\n".repeat(100));
      const last = term.buffer.normal.baseY - 1;
      view.agent("codex");
      expect(term.markers.map((m) => m.line)).toEqual([last]);
      view.initial("codex", -9999);
      expect(term.markers.map((m) => m.line)).toEqual([last]);
      view.initial("codex", -10);
      expect(term.markers[0].line).toBe(term.buffer.normal.baseY - 10);
      const before = term.buffer.normal.cursorY;
      view.fit();
      view.align(true);
      // No DOM renderer in this test. The unsupported backend must leave
      // the parser and its cursor at exactly the original coordinates.
      expect([view.extra, term.rows, term.buffer.normal.cursorY]).toEqual([
        0,
        29,
        before,
      ]);
      view.agent(undefined);
      expect(term.markers).toHaveLength(0);
      view.agent("claude");
      expect(term.markers.map((m) => m.line)).toEqual([last]);
      term.resize(70, 29);
      expect(term.markers).toHaveLength(0);
    } finally {
      view.dispose();
      term.dispose();
    }
  });

  // Simulate xterm's grid rounding instead of assuming a linear zoom.
  const measure = (size: number) => ({
    width: Math.ceil(size * 0.6) * 100,
    height: Math.ceil(size * 1.25) * 40,
  });
  it("uses the limiting axis for both orientations and can exceed the default font", () => {
    const wide = { width: 1500, height: 800 };
    const tall = { width: 800, height: 1500 };
    expect(fittedFontSize("both", wide, measure)).toBe(16);
    expect(fittedFontSize("both", tall, measure)).toBe(13);
    expect(fittedFontSize("width", wide, measure)).toBe(25);
    expect(fittedFontSize("height", tall, measure)).toBe(29.5);
  });

  it("selects the largest fitting half pixel and bounds work during resizing", () => {
    const sample = vi.fn(measure);
    expect(fittedFontSize("both", { width: 1000, height: 900 }, sample)).toBe(
      16.5,
    );
    expect(sample.mock.calls.length).toBeLessThanOrEqual(6);
    expect(fittedFontSize("both", { width: 1, height: 1 }, measure)).toBe(7);
    expect(fittedFontSize("both", { width: 5000, height: 5000 }, measure)).toBe(
      36,
    );
  });

  it("continues manual zoom from the active panel in whole pixels", () => {
    expect(manualFontSize(21.5, 1)).toBe(22);
    expect(manualFontSize(21.5, -1)).toBe(21);
    expect(manualFontSize(21, -1)).toBe(20);
    expect(manualFontSize(36, 1)).toBe(36);
    expect(manualFontSize(7)).toBe(8);
  });

  it("finds live input and status rows independently of scrollback and buffer", async () => {
    const term = viewerTerminal();
    const write = (s: string) =>
      new Promise<void>((resolve) => term.write(s, resolve));
    try {
      term.resize(80, 24);
      await write("history\r\n".repeat(40) + "\x1b[2J\x1b[HWelcome");
      term.scrollToTop();
      expect(term.buffer.active.baseY).toBeGreaterThan(0);
      expect(hasAgentFooter(term)).toBe(false);
      await write("\x1b[22;1H");
      expect(hasAgentFooter(term)).toBe(true);
      await write("\x1b[23;1H상태\x1b[10;1H");
      term.scrollToTop();
      expect(hasAgentFooter(term)).toBe(true);
      await write("\x1b[?1049h\x1b[H");
      expect(hasAgentFooter(term)).toBe(false);
      await write("\x1b[24;1Hready\x1b[H");
      expect(hasAgentFooter(term)).toBe(true);
      await write("\x1b[?1049l\x1b[2J\x1b[H");
      expect(hasAgentFooter(term)).toBe(false);
      term.resize(50, 3);
      await write("\x1b[2J\x1b[HWelcome");
      expect(hasAgentFooter(term)).toBe(false);
    } finally {
      term.dispose();
    }
  });

  it("keeps the grid steady across a split redraw and cancels pending release on exit", () => {
    vi.useFakeTimers();
    const screen = { cursorY: 23, baseY: 0, getLine: () => undefined };
    let render!: () => void;
    const dispose = vi.fn();
    const term = {
      rows: 24,
      buffer: { active: screen },
      onRender: (callback: () => void) => {
        render = callback;
        return { dispose };
      },
    } as unknown as ReturnType<typeof viewerTerminal>;
    const classes = { add: vi.fn(), remove: vi.fn() };
    try {
      const stop = watchAgentAlignment(
        { classList: classes } as unknown as HTMLElement,
        term,
      );
      expect(classes.add).toHaveBeenCalledOnce();
      screen.cursorY = 1;
      render();
      vi.advanceTimersByTime(60);
      screen.cursorY = 23;
      render();
      vi.advanceTimersByTime(300);
      expect(classes.remove).not.toHaveBeenCalled();
      screen.cursorY = 1;
      render();
      stop();
      vi.advanceTimersByTime(300);
      expect(classes.remove).toHaveBeenCalledOnce();
      expect(dispose).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
