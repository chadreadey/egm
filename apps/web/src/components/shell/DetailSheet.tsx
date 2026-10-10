import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";

export interface DetailSheetProps {
  open: boolean;
  onClose: () => void;
  /** Element (the originating matrix cell) to focus when the sheet closes. */
  returnFocusTo: HTMLElement | null;
  children: ReactNode;
}

/** Non-modal right-hand sheet that hosts the cell detail below 1280px. */
export function DetailSheet({ open, onClose, returnFocusTo, children }: DetailSheetProps) {
  return (
    <Dialog.Root
      open={open}
      modal={false}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          onInteractOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            returnFocusTo?.focus();
          }}
          style={{ width: "min(420px, 92vw)" }}
          className="fixed inset-y-0 right-0 z-30 overflow-auto border-l border-line bg-paper shadow-xl motion-safe:animate-[sheet-in_120ms_ease-out]"
        >
          <Dialog.Title className="sr-only">Cell detail</Dialog.Title>
          <Dialog.Close
            aria-label="Close detail"
            className="absolute right-3 top-3 z-10 rounded px-2 py-1 font-sans text-sm text-muted hover:text-ink"
          >
            ✕
          </Dialog.Close>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
