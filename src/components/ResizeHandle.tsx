import React, { useRef, useState } from "react";

interface ResizeHandleProps {
  orientation: "vertical" | "horizontal";
  ariaLabel: string;
  value: number;
  min: number;
  max: number;
  /** Drag delta multiplier: +1 when dragging right/down grows the target panel, -1 when it shrinks it */
  direction?: 1 | -1;
  onResize: (nextSize: number) => void;
  onReset: () => void;
}

export const ResizeHandle: React.FC<ResizeHandleProps> = ({
  orientation,
  ariaLabel,
  value,
  min,
  max,
  direction = 1,
  onResize,
  onReset,
}) => {
  const [active, setActive] = useState(false);
  const startPosRef = useRef(0);
  const startValueRef = useRef(value);

  const isVertical = orientation === "vertical";

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    startPosRef.current = isVertical ? e.clientX : e.clientY;
    startValueRef.current = value;
    setActive(true);
    document.body.style.cursor = isVertical ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!active) return;
    const currentPos = isVertical ? e.clientX : e.clientY;
    const delta = (currentPos - startPosRef.current) * direction;
    const next = Math.max(min, Math.min(max, Math.round(startValueRef.current + delta)));
    onResize(next);
  };

  const endDrag = () => {
    if (!active) return;
    setActive(false);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 32 : 16;
    if (isVertical) {
      if (e.key === "ArrowRight") {
        e.preventDefault();
        onResize(Math.max(min, Math.min(max, value + step * direction)));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        onResize(Math.max(min, Math.min(max, value - step * direction)));
      }
    } else {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        onResize(Math.max(min, Math.min(max, value + step * direction)));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        onResize(Math.max(min, Math.min(max, value - step * direction)));
      }
    }
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-orientation={orientation}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      title={`${ariaLabel} (double-click to reset)`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={onReset}
      onKeyDown={handleKeyDown}
      className={`group relative shrink-0 z-30 focus-visible:outline-none ${
        isVertical
          ? "w-1.5 -mx-[3px] h-full cursor-col-resize"
          : "h-1.5 -my-[3px] w-full cursor-row-resize"
      }`}
    >
      <div
        className={`absolute transition-colors ${
          isVertical
            ? "inset-y-0 left-1/2 -translate-x-1/2 w-[2px]"
            : "inset-x-0 top-1/2 -translate-y-1/2 h-[2px]"
        } ${
          active
            ? "bg-[#F97316]"
            : "bg-transparent group-hover:bg-[#F97316]/75 group-focus-visible:bg-[#F97316]"
        }`}
      />
    </div>
  );
};
