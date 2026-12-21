"use client";

import { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import ChevronLeft from "lucide-react/icons/chevron-left";
import ChevronRight from "lucide-react/icons/chevron-right";
import { Button } from "./button";
import { cn } from "./cn";

/**
 * A single line of controls. Native touch scrolling and tabbing still work.
 * Watch the contents as well as the available space so plug-ins, late font
 * loads and contextual tools can change the overflow without a window resize.
 */
export function ScrollStrip({
  label, className, rowClassName, children, resetKey, ...props
}: ComponentPropsWithoutRef<"div"> & {
  label: string;
  rowClassName?: string;
  /** Return to the start when the set of tools changes. */
  resetKey?: string;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ back: false, forward: false });

  useLayoutEffect(() => {
    const view = viewport.current;
    const box = view?.parentElement;
    const row = view?.firstElementChild;
    if (!view || !box || !row) return;
    if (resetKey !== undefined) view.scrollLeft = 0;
    const update = () => {
      // Compare with the full strip to avoid the arrows keeping themselves visible.
      const overflow = row.scrollWidth > box.clientWidth + 1;
      const back = overflow && view.scrollLeft > 1;
      const forward = overflow && view.scrollLeft + view.clientWidth < row.scrollWidth - 1;
      setEdges(old => old.back === back && old.forward === forward ? old : { back, forward });
    };
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(box);
    observer?.observe(row);
    view.addEventListener("scroll", update, { passive: true });
    return () => {
      observer?.disconnect();
      view.removeEventListener("scroll", update);
    };
  }, [resetKey]);

  const step = (direction: number) => {
    const view = viewport.current;
    if (view) view.scrollBy({ left: direction * Math.max(64, view.clientWidth * 0.8) });
  };
  const arrows = edges.back || edges.forward;
  return (
    <div className={cn("flex min-w-0 flex-1 items-center", className)}>
      {arrows && <Button type="button" variant="ghost" size="icon-sm" className="w-6 aria-disabled:opacity-50" aria-label={`Previous ${label}`} aria-disabled={!edges.back} onClick={() => edges.back && step(-1)}><ChevronLeft /></Button>}
      <div {...props} ref={viewport} className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none]">
        <div className={cn("flex w-max min-w-full items-center", rowClassName)}>{children}</div>
      </div>
      {arrows && <Button type="button" variant="ghost" size="icon-sm" className="w-6 aria-disabled:opacity-50" aria-label={`Next ${label}`} aria-disabled={!edges.forward} onClick={() => edges.forward && step(1)}><ChevronRight /></Button>}
    </div>
  );
}
