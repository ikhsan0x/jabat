import { type ReactElement, useSyncExternalStore } from "react";
import { Glyph } from "./glyphs.tsx";
import { useJabatStore } from "./provider.tsx";
import { THEME_NAMES, type Theme } from "./theme.ts";

/** Returns the theme in use, which changes as soon as the user chooses another. */
export function useTheme(): Theme {
  const { theme } = useJabatStore();
  return useSyncExternalStore(theme.subscribe, theme.getSnapshot, theme.getInitial);
}

/** Lets the user choose a theme, which applies at once. */
export function ThemePicker(): ReactElement {
  const { choices, choose } = useJabatStore().theme;
  const current = useTheme();
  return (
    <div className="jabat-themes">
      {choices.map((theme) => (
        <button
          key={theme}
          type="button"
          className="jabat-theme"
          aria-pressed={theme === current}
          onClick={() => choose(theme)}
        >
          <Preview theme={theme} />
          {THEME_NAMES[theme]}
          {theme === current && <Glyph name="check" />}
        </button>
      ))}
    </div>
  );
}

/** A tiny window in the colours of the theme. Nobody can tell what an app looks like, so `auto` is half and half. */
function Preview({ theme }: { readonly theme: Theme }): ReactElement {
  const halves: readonly Theme[] = theme === "auto" ? ["light", "dark"] : [theme];
  return (
    <span className="jabat-preview" aria-hidden="true">
      {halves.map((half) => (
        <span key={half} data-jabat-theme={half}>
          <i />
          <i />
          <b />
        </span>
      ))}
    </span>
  );
}
