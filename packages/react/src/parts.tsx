import { type ReactElement, useEffect, useState } from "react";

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
    <span className="jabat-tile jabat-qr-tile">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM14 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1zM4 15a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
        <path d="M14 14h2v2M20 14v2h-2M14 20h2M20 18v2h-2" />
      </svg>
    </span>
  );
}

interface CopyButtonProps {
  readonly value: string | null;
  readonly label: string;
}

export function CopyButton({ value, label }: CopyButtonProps): ReactElement {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);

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

  return (
    <button
      type="button"
      className="jabat-button jabat-secondary"
      disabled={!value}
      onClick={() => void copy()}
    >
      <span aria-live="polite">
        {result === "copied" ? "Copied" : result === "failed" ? "Could not copy" : label}
      </span>
    </button>
  );
}
