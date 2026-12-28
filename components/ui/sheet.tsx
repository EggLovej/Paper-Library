"use client";

import { useEffect, useRef, type ReactNode } from "react";

// A panel over the page for one small task: a question to confirm, a short
// form. It rises from the bottom on a phone and sits in the middle on a
// wider screen. Escape, the Close button and a click beside it close it.
export function Sheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) {
      return;
    }

    if (open && !dialog.open) {
      dialog.showModal();
      // A sheet with a field to fill in starts in that field. Otherwise the
      // browser picks the first control, which is Close.
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-label={title}
      onClose={onClose}
      onClick={(event) => {
        // The panel's content fills it, so a click on the dialog itself is a
        // click beside the panel.
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      className="mt-auto mb-0 w-full max-w-none rounded-t-[18px] border border-ink bg-surface p-0 text-ink backdrop:bg-ink/40 sm:m-auto sm:max-w-md sm:rounded-[18px]"
    >
      <div className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-lg leading-snug font-medium">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="-mt-1 -mr-2 inline-flex h-9 shrink-0 items-center rounded-full px-3 text-sm text-muted hover:bg-line hover:text-ink"
          >
            Close
          </button>
        </div>
        <div className="mt-3">{children}</div>
      </div>
    </dialog>
  );
}
