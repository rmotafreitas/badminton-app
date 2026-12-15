import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";

/**
 * A button that only fires after being held down (pointer, or Enter / Space) for `ms`: for what can't be undone. A
 * bar fills while it's held; letting go early cancels. No dialog-in-a-dialog, no typing.
 */
export function HoldButton({
  onHold,
  ms = 1500,
  disabled,
  className,
  children,
}: {
  onHold: () => void;
  ms?: number;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  const start = () => {
    if (disabled || timer.current) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHolding(false);
      onHold();
    }, ms);
  };
  useEffect(() => stop, []);
  return (
    <Button
      type="button"
      variant="destructive"
      disabled={disabled}
      className={cn("relative h-12 touch-none overflow-hidden text-base select-none", className)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        start();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === "Enter" || e.key === " ") stop();
      }}
      onBlur={stop}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 bg-black/25"
        style={{ width: holding ? "100%" : "0%", transition: holding ? `width ${ms}ms linear` : "none" }}
      />
      <span className="relative flex items-center gap-2">{children}</span>
    </Button>
  );
}
