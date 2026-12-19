import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface NativeBottomSheetProps {
  onClose: () => void;
  ariaLabelledBy?: string;
  maxHeightClass?: string;
  surfaceClassName?: string;
  hideHandle?: boolean;
  overlayHandle?: boolean;
  children: ReactNode;
}

/**
 * Flutter / Material 3 Modal Bottom Sheet with native pointer drag-to-dismiss,
 * flick velocity detection, backdrop fade damping, Escape key, and body scroll lock.
 */
export function NativeBottomSheet({
  onClose,
  ariaLabelledBy,
  maxHeightClass = "max-h-[92dvh]",
  surfaceClassName = "bg-surface",
  hideHandle = false,
  overlayHandle = false,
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
      // Gentle rubber-band resistance when pulling upward
      setDragY(Math.max(-18, delta * 0.15));
    }
  }

  function finishDrag() {
    if (startYRef.current === null) return;
    const elapsed = Math.max(1, performance.now() - startTimeRef.current);
    const velocity = dragY / elapsed; // px per ms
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

  const sheetNode = (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 backdrop-blur-[2px]"
      style={{ opacity: backdropOpacity }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={ariaLabelledBy}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`animate-sheet-up relative flex w-full max-w-[460px] flex-col overflow-hidden rounded-t-[28px] shadow-[0_-10px_40px_rgba(15,23,42,0.22)] ${maxHeightClass} ${surfaceClassName}`}
        style={{
          transform: dragY !== 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
          transition: isDragging
            ? "none"
            : "transform 220ms cubic-bezier(0.2, 0.9, 0.25, 1)",
        }}
      >
        {/* Native Material 3 Drag Handle Strip */}
        {!hideHandle && !overlayHandle ? (
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            className="flex shrink-0 cursor-grab touch-none justify-center pt-3 pb-2 active:cursor-grabbing"
          >
            <div className="h-1.5 w-10 rounded-full bg-slate-300/90" />
          </div>
        ) : null}

        {/* Overlay Drag Handle (for sheets with full-bleed hero image) */}
        {!hideHandle && overlayHandle ? (
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            className="absolute inset-x-0 top-0 z-20 flex h-10 cursor-grab touch-none items-start justify-center pt-2.5 active:cursor-grabbing"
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
