import { type ReactElement, type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { Glyph } from "./glyphs.tsx";
import { useTheme } from "./theme-picker.tsx";

interface DialogProps {
  readonly title: string;
  readonly className?: string;
  readonly onClose: () => void;
  /** Shows a back button. In the connect dialog, only on narrow screens. */
  readonly onBack?: (() => void) | undefined;
  /** Buttons before the title, and after it. */
  readonly start?: ReactNode;
  readonly end?: ReactNode;
  readonly children: ReactNode;
}

/** A modal that is open for as long as it is mounted. The browser handles focus and Escape. */
export function Dialog({
  title,
  className = "",
  onClose,
  onBack,
  start,
  end,
  children,
}: DialogProps): ReactElement {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const theme = useTheme();

  // A layout effect closes the dialog while it is still in the page. Only then can the browser
  // give focus back to the button that opened it.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={`jabat-dialog ${className}`}
      data-jabat-theme={theme}
      aria-labelledby={titleId}
      closedby="any"
      onCancel={(event) => {
        // Let React unmount the dialog, instead of the browser hiding it.
        event.preventDefault();
        onClose();
      }}
    >
      <header className="jabat-header">
        {onBack && (
          <button
            type="button"
            className="jabat-icon-button jabat-back"
            aria-label="Back"
            onClick={onBack}
          >
            <Glyph name="back" />
          </button>
        )}
        {start}
        <h2 id={titleId}>{title}</h2>
        {end}
        <button
          type="button"
          className="jabat-icon-button jabat-close"
          aria-label="Close"
          onClick={onClose}
        >
          <Glyph name="close" />
        </button>
      </header>
      {children}
    </dialog>
  );
}
