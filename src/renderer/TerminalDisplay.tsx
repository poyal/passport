import type { Appearance, CustomTheme } from "../shared/model";
import { Check } from "lucide-react";
import { getTheme, themes } from "../shared/themes";
import { ToggleField, NumberField } from "./components";
type Props = {
  appearance: Appearance;
  change: (value: Partial<Appearance>) => void;
};
export function TerminalDisplayFields({
  appearance,
  change,
  fontSizePending,
}: Props & { fontSizePending?: boolean }) {
  return (
    <>
      {" "}
      <label>
        글자 크기{" "}
        <span>{fontSizePending ? "—" : `${appearance.fontSize}px`}</span>
        <input
          aria-label="글자 크기"
          aria-valuetext={fontSizePending ? "측정 대기 중" : undefined}
          type="range"
          min="8"
          max="36"
          value={appearance.fontSize}
          onChange={(e) => change({ fontSize: Number(e.target.value) })}
        />
      </label>
      <label>
        줄 간격
        <NumberField
          step="0.1"
          min="1"
          max="2"
          value={appearance.lineHeight}
          onChange={(value) => change({ lineHeight: value })}
        />
      </label>
      <label>
        자간
        <NumberField
          step="0.1"
          min="-1"
          max="5"
          value={appearance.letterSpacing}
          onChange={(value) => change({ letterSpacing: value })}
        />
      </label>
      <label>
        글자 굵기
        <select
          value={appearance.fontWeight}
          onChange={(e) =>
            change({
              fontWeight: e.target.value as Appearance["fontWeight"],
            })
          }
        >
          <option value="normal">보통</option>
          <option value="bold">굵게</option>
        </select>
      </label>
      <label>
        커서 모양
        <select
          value={appearance.cursorStyle}
          onChange={(e) =>
            change({
              cursorStyle: e.target.value as Appearance["cursorStyle"],
            })
          }
        >
          <option value="block">블록</option>
          <option value="bar">막대</option>
          <option value="underline">밑줄</option>
        </select>
      </label>
      <ToggleField
        label="커서 깜빡임"
        checked={appearance.cursorBlink}
        onChange={(value) => change({ cursorBlink: value })}
      />
    </>
  );
}
export function TerminalThemeList({
  appearance,
  change,
  custom = [],
}: Props & { custom?: CustomTheme[] }) {
  return (
    <>
      {" "}
      <h4>
        테마 <span className="muted">{themes.length + custom.length}</span>
      </h4>
      <div className="theme-list">
        {[...themes, ...custom.map((t) => getTheme(t.id, custom))].map((t) => (
          <button
            key={t.id}
            className={`theme-item ${appearance.theme === t.id ? "selected" : ""}`}
            onClick={() => change({ theme: t.id })}
          >
            <span
              className="theme-preview"
              style={{ background: t.theme.background }}
            >
              <i style={{ background: t.theme.foreground }} />
              <i style={{ background: t.theme.green }} />
              <i style={{ background: t.theme.blue }} />
              <i style={{ background: t.theme.magenta }} />
            </span>
            <span>{t.name}</span>
            {appearance.theme === t.id && <Check size={14} />}
          </button>
        ))}
      </div>
    </>
  );
}
