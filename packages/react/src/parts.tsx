import { type ReactElement, type ReactNode, useEffect, useState } from "react";
import { Glyph, type GlyphName } from "./glyphs.tsx";

interface TileProps {
  readonly name: string;
  readonly icon?: string | null | undefined;
}

/** The icon of an app or a wallet, or its first letter when it has none. */
export function Tile({ name, icon }: TileProps): ReactElement {
  // Only ever an <img>: the icon comes from someone else, and could be an SVG with scripts.
  return icon ? (
    <img className="jabat-tile" src={icon} alt="" />
  ) : (
    <span className="jabat-tile jabat-letter" aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function QrTile(): ReactElement {
  return (
    <span className="jabat-tile jabat-symbol-tile">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM14 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1zM4 15a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
        <path d="M14 14h2v2M20 14v2h-2M14 20h2M20 18v2h-2" />
      </svg>
    </span>
  );
}

export function FingerprintTile(): ReactElement {
  return (
    <span className="jabat-tile jabat-symbol-tile">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 11.5v1.6c0 2.7-.6 5.2-1.7 7.4" />
        <path d="M8.4 18.6c.7-1.7 1.1-3.6 1.1-5.5v-1.6a2.5 2.5 0 0 1 5 0v1.6c0 2.3-.4 4.5-1.1 6.5" />
        <path d="M5.7 16.5c.5-1.2.7-2.5.7-3.9v-1.1a5.6 5.6 0 0 1 11.200 0v1.600c0 1.500-.1 3-.4 4.400" />
        <path d="M3.7 12.8v-1.3a8.3 8.3 0 0 1 12.9-6.9M19 7a8.3 8.3 0 0 1 1.3 4.5v1.6" />
      </svg>
    </span>
  );
}

type CopyResult = "copied" | "failed" | null;

/** Copies a text, and says for a moment whether that worked. */
export function useCopy(value: string | null): { result: CopyResult; copy: () => void } {
  const [result, setResult] = useState<CopyResult>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 2_000);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value ?? "");
      setResult("copied");
    } catch {
      setResult("failed");
    }
  };
  return { result, copy: () => void copy() };
}

interface CopyButtonProps {
  readonly value: string | null;
  readonly label: string;
}

export function CopyButton({ value, label }: CopyButtonProps): ReactElement {
  const { result, copy } = useCopy(value);
  return (
    <button type="button" className="jabat-button jabat-secondary" disabled={!value} onClick={copy}>
      <span aria-live="polite">
        {result === "copied" ? "Copied" : result === "failed" ? "Could not copy" : label}
      </span>
    </button>
  );
}

interface SettingsButtonProps {
  /** Leave it out if the button leads to another page, instead of showing something here. */
  readonly isOpen?: boolean;
  readonly onClick: () => void;
}

export function SettingsButton({ isOpen, onClick }: SettingsButtonProps): ReactElement {
  return (
    <button
      type="button"
      className="jabat-icon-button"
      aria-label="Settings"
      aria-expanded={isOpen}
      onClick={onClick}
    >
      <Glyph name="settings" />
    </button>
  );
}

export function shorten(address: string): string {
  // The first four are the same for everyone on Kisinode, like the first two on Ethereum.
  const start = /^kisi.{33}$/.test(address) ? 8 : 6;
  return address.length > 13 ? `${address.slice(0, start)}…${address.slice(-4)}` : address;
}

interface RowProps {
  readonly tile?: ReactElement;
  readonly name: string;
  readonly note?: string;
  /** What the row leads to, or what is chosen there now. */
  readonly action?: string;
  /** Something about the action, below it. */
  readonly detail?: string;
  readonly glyph?: GlyphName;
  /** Whether the row leads to another page. */
  readonly hasMore?: boolean;
  /** Leave it out for a row that does something, instead of being chosen. */
  readonly isSelected?: boolean;
  readonly isDisabled?: boolean;
  /** Whether it is waiting for the wallet. */
  readonly isBusy?: boolean;
  /** Leave it out for a row that only shows something. */
  readonly onClick?: (() => void) | undefined;
}

export function Row(props: RowProps): ReactElement {
  const { tile, name, note, action, detail, hasMore, isSelected, isDisabled, isBusy, onClick } =
    props;
  const glyph = props.glyph ?? (hasMore ? "next" : null);
  const content = (
    <>
      {tile}
      <span className="jabat-name">
        {name}
        {note && <small>{note}</small>}
      </span>
      {action && (
        <span className="jabat-action">
          {action}
          {detail && <small>{detail}</small>}
        </span>
      )}
      {glyph && <Glyph name={glyph} />}
    </>
  );
  if (!onClick) return <div className="jabat-row">{content}</div>;
  return (
    <button
      type="button"
      className="jabat-row"
      aria-pressed={isSelected}
      aria-busy={isBusy}
      disabled={isDisabled}
      onClick={onClick}
    >
      {content}
    </button>
  );
}

interface PaneProps {
  readonly title: string;
  readonly text: string;
  readonly picture: ReactElement;
  readonly isAlert?: boolean;
  readonly children?: ReactNode;
}

export function Pane({ title, text, picture, isAlert, children }: PaneProps): ReactElement {
  return (
    <div className="jabat-pane" role={isAlert ? "alert" : undefined}>
      {picture}
      <div className="jabat-text">
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
      {children && <div className="jabat-buttons">{children}</div>}
    </div>
  );
}
