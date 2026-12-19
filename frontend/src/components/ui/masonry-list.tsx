import { Children, isValidElement, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import "./masonry-list.css";

type Position = { column: number; row: number; span: number };

/** 按源顺序将下一项放入最短列，保留键盘和屏幕阅读器的阅读顺序。 */
export function MasonryList({ children, className = "" }: { children: ReactNode; className?: string }) {
  const list = useRef<HTMLUListElement>(null);
  const [positions, setPositions] = useState<Position[]>([]);

  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      const style = getComputedStyle(element);
      const columns = Math.max(1, Number(style.getPropertyValue("--masonry-columns")) || 1);
      const gap = Number.parseFloat(style.columnGap) || 0;
      const rowSize = Number.parseFloat(style.gridAutoRows) || 1;
      const heights = Array<number>(columns).fill(0);
      const next = Array.from(element.children, (item) => {
        const content = item.firstElementChild;
        const height = Math.ceil(content?.getBoundingClientRect().height ?? 0);
        const column = heights.indexOf(Math.min(...heights));
        const currentHeight = heights[column] ?? 0;
        const row = currentHeight + 1;
        const span = Math.max(1, Math.ceil((height + gap) / rowSize));
        heights[column] = currentHeight + span;
        return { column: column + 1, row, span };
      });
      setPositions((previous) => previous.length === next.length && previous.every((item, index) => {
        const position = next[index];
        return position && item.column === position.column && item.row === position.row && item.span === position.span;
      }) ? previous : next);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    for (const item of element.children) {
      if (item.firstElementChild) observer.observe(item.firstElementChild);
    }
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [children]);

  return (
    <div className={className}>
      <ul ref={list} className="masonry-list">
        {Children.toArray(children).map((child, index) => (
          <li key={isValidElement(child) ? child.key : index} style={positions[index] ? {
            gridColumn: positions[index].column,
            gridRow: `${positions[index].row} / span ${positions[index].span}`,
          } : undefined}>
            {child}
          </li>
        ))}
      </ul>
    </div>
  );
}
