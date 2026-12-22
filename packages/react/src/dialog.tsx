import { type ReactElement, type ReactNode, useId, useLayoutEffect, useRef } from "react";

interface DialogProps {
  readonly title: string;
  readonly className?: string;
  readonly onClose: () => void;
  /** Shows a back button, on narrow screens only. */
  readonly onBack?: (() => void) | undefined;
  readonly children: ReactNode;
}

/** A modal that is open for as long as it is mounted. The browser handles focus and Escape. */
export function Dialog({
  title,
  className = "",
  onClose,
  onBack,
  children,
}: DialogProps): ReactElement {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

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
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M10 3 5 8l5 5" />
            </svg>
          </button>
        )}
        <h2 id={titleId}>{title}</h2>
        <button
          type="button"
          className="jabat-icon-button jabat-close"
          aria-label="Close"
          onClick={onClose}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m4 4 8 8m0-8-8 8" />
          </svg>
        </button>
      </header>
      {children}
    </dialog>
  );
}
