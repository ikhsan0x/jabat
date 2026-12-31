import { type SessionStorage, watchStorage } from "./storage.ts";

/** What the windows of Jabat look like. With `auto`, they look like the app. */
export type Theme = "auto" | "light" | "dark" | "midnight" | "sogan" | "rimba" | "senja";

export interface ThemeConfig {
  /** What users see until they choose. Defaults to `auto`. */
  readonly default?: Theme;
  /**
   * What users can choose from, in this order. Defaults to all themes. The default one is always
   * among them. An empty list takes the choice away.
   */
  readonly choices?: readonly Theme[];
}

/** What people call the themes. The colours are in `styles.css`. */
export const THEME_NAMES: Readonly<Record<Theme, string>> = {
  auto: "Automatic",
  light: "Light",
  dark: "Dark",
  midnight: "Midnight",
  sogan: "Sogan",
  rimba: "Rimba",
  senja: "Senja",
};

const KEY = "jabat.theme";
const ALL = Object.keys(THEME_NAMES) as readonly Theme[];

/** Holds the theme in use, and remembers what the user chose, also after disconnecting. */
export class ThemeSetting {
  /** What the user has before choosing, which is also what a server draws. */
  readonly initial: Theme;
  /** What to offer. Empty if there is nothing to choose. */
  readonly choices: readonly Theme[];
  readonly #storage: SessionStorage | null;
  readonly #listeners = new Set<() => void>();
  #theme: Theme;

  constructor(storage: SessionStorage | null, config: ThemeConfig = {}) {
    const { default: initial = "auto", choices = ALL } = config;
    const all = choices.includes(initial) ? choices : [initial, ...choices];
    this.initial = initial;
    this.choices = choices.length > 0 && all.length > 1 ? all : [];
    this.#storage = storage;
    this.#theme = this.#read();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getSnapshot = (): Theme => this.#theme;

  readonly getInitial = (): Theme => this.initial;

  readonly choose = (theme: Theme): void => {
    try {
      this.#storage?.setItem(KEY, theme);
    } catch {
      // It still applies, but only until the page is gone.
    }
    this.#update(theme);
  };

  /** Follows what the user chooses in another tab. Returns a function to stop. */
  start(): () => void {
    return watchStorage(this.#storage, KEY, () => this.#update(this.#read()));
  }

  #read(): Theme {
    try {
      const saved = this.#storage?.getItem(KEY);
      // The app may offer less than it did when the user chose.
      return this.choices.find((theme) => theme === saved) ?? this.initial;
    } catch {
      // Reading can throw when the browser blocks storage.
      return this.initial;
    }
  }

  #update(theme: Theme): void {
    this.#theme = theme;
    for (const listener of this.#listeners) listener();
  }
}
