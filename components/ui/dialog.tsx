"use client";

import { X } from "lucide-react";
import { Dialog as D } from "radix-ui";
import { type ReactNode, useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Button } from "./button";

/**
 * The part of a phone screen the on-screen keyboard covers, and the height left above it; null
 * while no keyboard is open. Browsers leave fixed elements where they were when the keyboard opens
 * (iOS always, Android by default), so a bottom sheet would end up behind it.
 */
function useKeyboard(active: boolean): { inset: number; height: number } | null {
  const [keyboard, setKeyboard] = useState<{ inset: number; height: number } | null>(null);
  useEffect(() => {
    const vv = typeof window === "undefined" ? null : window.visualViewport;
    if (!active || !vv) {
      setKeyboard(null);
      return;
    }
    const phone = window.matchMedia("(max-width: 639px)");
    const update = () => {
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      // Under 80 px is the browser toolbar moving, not a keyboard.
      setKeyboard(phone.matches && inset > 80 ? { inset, height: Math.round(vv.height) } : null);
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [active]);
  return keyboard;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = "md",
  side = "center",
  fill = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
  /** "sheet" slides up from the bottom on phones (passenger app). */
  side?: "center" | "sheet";
  /**
   * A sheet as tall as the screen allows, whatever its content: a list filtered while typing then
   * stays right under the search box instead of shrinking down behind the keyboard.
   */
  fill?: boolean;
}) {
  const t = useT();
  const keyboard = useKeyboard(open && side === "sheet");
  const width = { sm: "sm:max-w-sm", md: "sm:max-w-lg", lg: "sm:max-w-2xl" }[size];
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/40 data-[state=open]:animate-in" />
        <D.Content
          className={cn(
            "fixed z-50 flex max-h-[92dvh] w-full flex-col bg-paper shadow-pop focus:outline-none",
            side === "sheet"
              ? "inset-x-0 bottom-0 rounded-t-2xl sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card"
              : "left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-card max-sm:max-w-[calc(100%-2rem)]",
            side === "sheet" && fill && "max-sm:h-[92dvh]",
            width,
          )}
          // With the keyboard open, the sheet sits on top of it and fits in what is left of the screen.
          style={
            keyboard
              ? {
                  bottom: keyboard.inset,
                  maxHeight: keyboard.height - 8,
                  height: fill ? keyboard.height - 8 : undefined,
                }
              : undefined
          }
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <D.Title className="text-lg font-semibold">{title}</D.Title>
              {description ? (
                <D.Description className="mt-0.5 text-sm text-muted">{description}</D.Description>
              ) : (
                <D.Description className="sr-only">{typeof title === "string" ? title : ""}</D.Description>
              )}
            </div>
            <D.Close asChild>
              <Button variant="ghost" size="iconSm" aria-label={t("common.close")}>
                <X aria-hidden />
              </Button>
            </D.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
          {footer ? (
            <div className="flex justify-end gap-2 border-t border-line px-5 py-3 safe-bottom">{footer}</div>
          ) : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  onConfirm,
  loading,
  danger,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  body?: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  loading?: boolean;
  danger?: boolean;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={body}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button variant={danger ? "danger" : "primary"} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
