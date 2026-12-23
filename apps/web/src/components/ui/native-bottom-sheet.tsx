import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface NativeBottomSheetProps {
  onClose: () => void;
  ariaLabelledBy?: string;
  maxHeightClass?: string;
  surfaceClassName?: string;
  hideHandle?: boolean;
  overlayHandle?: boolean;
  /**
   * Adaptive presentation on Tablet & Desktop (>= 640px):
   * - "modal": centered elevated Hospitality dialog
   * - "drawer": right-hand Material 3 Side Sheet drawer (ideal for Cart & Bill)
   */
  desktopVariant?: "modal" | "drawer";
  children: ReactNode;
}

/**
 * Adaptive Material 3 Modal Sheet:
 * - Compact (< 640px Phone): draggable swipe-to-dismiss Bottom Sheet with flick velocity
 * - Medium / Expanded (>= 640px Tablet & Desktop): centered Modal Dialog or Right Side Drawer
 */
export function NativeBottomSheet({
  onClose,
  ariaLabelledBy,
  maxHeightClass = "max-h-[92dvh]",
  surfaceClassName = "bg-surface",
  hideHandle = false,
  overlayHandle = false,
  desktopVariant = "modal",
  children,
}: NativeBottomSheetProps) {
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const startYRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    startYRef.current = e.clientY;
    startTimeRef.current = performance.now();
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (startYRef.current === null) return;
    const delta = e.clientY - startYRef.current;
    if (delta > 0) {
      setDragY(delta);
    } else {
      setDragY(Math.max(-18, delta * 0.15));
    }
  }

  function finishDrag() {
    if (startYRef.current === null) return;
    const elapsed = Math.max(1, performance.now() - startTimeRef.current);
    const velocity = dragY / elapsed;
    const shouldDismiss = dragY > 105 || (dragY > 36 && velocity > 0.55);
    startYRef.current = null;
    setIsDragging(false);
    if (shouldDismiss) {
      onClose();
    } else {
      setDragY(0);
    }
  }

  const backdropOpacity = Math.max(0.18, 1 - Math.max(0, dragY) / 360);

  const backdropAlignClass =
    desktopVariant === "drawer"
      ? "items-end justify-center sm:items-stretch sm:justify-end"
      : "items-end justify-center sm:items-center sm:p-5";

  const panelResponsiveClass =
    desktopVariant === "drawer"
      ? `animate-sheet-up sm:animate-sheet-right w-full rounded-t-[28px] ${maxHeightClass} sm:h-dvh sm:max-h-dvh sm:max-w-[460px] sm:rounded-none sm:rounded-l-[28px]`
      : `animate-sheet-up w-full rounded-t-[28px] ${maxHeightClass} sm:max-h-[88dvh] sm:max-w-[520px] sm:rounded-[28px]`;

  const sheetNode = (
    <div
      className={`animate-backdrop-in fixed inset-0 z-50 flex bg-stone-950/48 backdrop-blur-[2px] ${backdropAlignClass}`}
      style={{ opacity: backdropOpacity }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={ariaLabelledBy}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`relative flex flex-col overflow-hidden shadow-[0_-10px_44px_rgba(28,25,23,0.22)] sm:shadow-2xl ${panelResponsiveClass} ${surfaceClassName}`}
        style={{
          transform: dragY !== 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
          transition: isDragging
            ? "none"
            : "transform 220ms cubic-bezier(0.2, 0.9, 0.25, 1)",
        }}
      >
        {/* Mobile Drag Handle Strip (hidden on Tablet/Desktop where modal/drawer has close button) */}
        {!hideHandle && !overlayHandle ? (
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            className="flex shrink-0 cursor-grab touch-none justify-center pt-3 pb-1.5 active:cursor-grabbing sm:hidden"
          >
            <div className="h-1.5 w-10 rounded-full bg-stone-300" />
          </div>
        ) : null}

        {/* Overlay Drag Handle for full-bleed hero image sheets (mobile only) */}
        {!hideHandle && overlayHandle ? (
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            className="absolute inset-x-0 top-0 z-20 flex h-10 cursor-grab touch-none items-start justify-center pt-2.5 active:cursor-grabbing sm:hidden"
          >
            <div className="h-1.5 w-11 rounded-full bg-white/90 shadow-sm" />
          </div>
        ) : null}

        {children}
      </div>
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(sheetNode, document.body);
  }
  return sheetNode;
}
