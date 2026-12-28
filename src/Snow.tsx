import { isStill } from "./settings";
import { useEffect, useRef } from "react";
import { COLUMN, createPile, land } from "./pile";

type Edge = { left: number; top: number; radius: number; pile: number[] };
type Flake = { x: number; y: number; radius: number; speed: number; phase: number };

const AREA_PER_FLAKE = 6_000;
const SNOW = "#f3f5f7";

/**
 * Falling snow behind the start screen, seen blurred through the glass. It settles on elements marked with
 * `data-snow`. When reduced motion is requested it is drawn once, at rest.
 */
export function Snow() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const scene = canvas?.parentElement;
    if (!canvas || !context || !scene) return;

    const still = isStill();
    const piles = new Map<Element, number[]>();
    let flakes: Flake[] = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let previous = performance.now();

    /** Edges snow can lie on, in canvas coordinates. */
    const edges = (): Edge[] => {
      const origin = canvas.getBoundingClientRect();
      const elements = [...scene.querySelectorAll("[data-snow]")];
      for (const element of piles.keys()) {
        if (!elements.includes(element)) piles.delete(element);
      }
      return elements.map((element) => {
        const box = element.getBoundingClientRect();
        let pile = piles.get(element);
        if (!pile || pile.length !== createPile(box.width).length) {
          pile = createPile(box.width);
          if (still) for (let i = 0; i < pile.length * 12; i++) land(pile, i % pile.length, 0.5);
          piles.set(element, pile);
        }
        const radius = parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
        return { left: box.left - origin.left, top: box.top - origin.top, radius, pile };
      });
    };

    const draw = (time: number, settled: Edge[]) => {
      context.clearRect(0, 0, width, height);
      for (const flake of flakes) {
        context.globalAlpha = 0.25 + flake.radius / 5;
        context.beginPath();
        context.arc(sway(flake, time), flake.y, flake.radius, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 0.92;
      for (const edge of settled) {
        const { left, pile } = edge;
        context.beginPath();
        pile.forEach((depth, i) => {
          const y = surface(edge, i) - depth;
          const next = i + 1 < pile.length ? surface(edge, i + 1) - (pile[i + 1] ?? 0) : y;
          const x = left + i * COLUMN;
          if (i === 0) context.moveTo(x, y);
          context.quadraticCurveTo(x, y, x + COLUMN / 2, (y + next) / 2);
        });
        for (let i = pile.length - 1; i >= 0; i--) {
          context.lineTo(left + i * COLUMN, surface(edge, i));
        }
        context.fill();
      }
    };

    const step = (time: number) => {
      // Capped so that a window coming back from the background does not jump.
      const seconds = Math.min(time - previous, 100) / 1000;
      previous = time;
      const settled = edges();
      for (const flake of flakes) {
        const before = flake.y;
        flake.y += flake.speed * seconds;
        const x = sway(flake, time);
        const hit = settled.find((edge) => {
          const column = Math.floor((x - edge.left) / COLUMN);
          const depth = edge.pile[column];
          if (depth === undefined) return false;
          const top = surface(edge, column) - depth;
          return before < top && flake.y >= top;
        });
        if (hit) land(hit.pile, Math.floor((x - hit.left) / COLUMN), flake.radius * 3);
        if (hit || flake.y > height + 4) {
          flake.y = -4;
          flake.x = Math.random() * width;
        }
      }
      draw(time, settled);
      frame = requestAnimationFrame(step);
    };

    const observer = new ResizeObserver(() => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = width * devicePixelRatio;
      canvas.height = height * devicePixelRatio;
      context.scale(devicePixelRatio, devicePixelRatio);
      context.fillStyle = SNOW;
      flakes = Array.from({ length: Math.round((width * height) / AREA_PER_FLAKE) }, () => {
        const radius = 0.8 + Math.random() * 1.8;
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          radius,
          // Larger flakes look closer, so they fall faster.
          speed: 14 + radius * 18,
          phase: Math.random() * Math.PI * 2,
        };
      });
      draw(previous, edges());
    });
    observer.observe(canvas);
    if (!still) frame = requestAnimationFrame(step);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return <canvas className="snow" ref={canvasRef} aria-hidden />;
}

const sway = (flake: Flake, time: number) =>
  flake.x + Math.sin(time / 1800 + flake.phase) * flake.radius * 5;

/** Height of an edge at a column, following its rounded corners. */
function surface({ top, radius, pile }: Edge, column: number): number {
  const fromEnd = Math.min(column, pile.length - 1 - column) * COLUMN;
  if (fromEnd >= radius) return top;
  return top + radius - Math.sqrt(radius ** 2 - (radius - fromEnd) ** 2);
}
