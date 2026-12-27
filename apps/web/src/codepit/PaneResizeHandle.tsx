import { useRef, type PointerEvent as ReactPointerEvent } from "react";

/** Left-edge drag handle for a pane laid out on the right: dragging left widens it. */
export function PaneResizeHandle(props: {
  readonly label: string;
  readonly readWidth: () => number;
  readonly onWidth: (width: number) => void;
  readonly onReset: () => void;
}) {
  const startRef = useRef<{ x: number; width: number } | null>(null);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    startRef.current = { x: event.clientX, width: props.readWidth() };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (start) props.onWidth(start.width + (start.x - event.clientX));
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={props.label}
      className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize hover:bg-ring/30"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => (startRef.current = null)}
      onDoubleClick={props.onReset}
    />
  );
}
