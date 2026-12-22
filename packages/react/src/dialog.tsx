import { type ReactElement, type ReactNode, useId, useLayoutEffect, useRef } from "react";

interface DialogProps {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** A modal that is open for as long as it is mounted. The browser handles focus and Escape. */
export function Dialog({ title, onClose, children }: DialogProps): ReactElement {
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
      className="jabat-dialog"
      aria-labelledby={titleId}
      closedby="any"
      onCancel={(event) => {
        // Let React unmount the dialog, instead of the browser hiding it.
        event.preventDefault();
        onClose();
      }}
    >
      <header className="jabat-header">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="jabat-close" aria-label="Close" onClick={onClose}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3.5 3.5l9 9m0-9l-9 9" />
          </svg>
        </button>
      </header>
      {children}
    </dialog>
  );
}
