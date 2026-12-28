import { isStill } from "./settings";
import { useLayoutEffect, useRef } from "react";

const DURATION_MS = 200;

/** Slides the children of a list to their new places when `order` changes. */
export function useSlide<T extends HTMLElement>(order: string) {
  const list = useRef<T>(null);
  const before = useRef({ order, tops: new Map<string, number>() });

  // Every render, because opening a project also moves those below it.
  useLayoutEffect(() => {
    const moved = before.current.order !== order;
    const still = isStill();
    const tops = new Map<string, number>();
    for (const element of list.current?.querySelectorAll<HTMLElement>("[data-slide]") ?? []) {
      const key = element.dataset.slide ?? "";
      const top = element.offsetTop;
      tops.set(key, top);
      const shift = (before.current.tops.get(key) ?? top) - top;
      if (moved && !still && shift !== 0) {
        element.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], {
          duration: DURATION_MS,
          easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
        });
      }
    }
    before.current = { order, tops };
  });
  return list;
}
