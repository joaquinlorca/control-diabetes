"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/** Sets data-shown once the element scrolls into view (CSS does the animation). */
function useShown<T extends Element>() {
  const ref = useRef<T>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -12% 0px", threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, shown };
}

export function Reveal({
  children,
  delay = 0,
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const { ref, shown } = useShown<HTMLDivElement>();
  return (
    <div
      ref={ref}
      data-shown={shown}
      className={`reveal ${className}`}
      style={{ "--reveal-delay": `${delay}ms` } as CSSProperties}
    >
      {children}
    </div>
  );
}

/** A heading whose words rise one after another. */
export function RevealWords({
  text,
  className = "",
  accent = [],
}: {
  text: string;
  className?: string;
  /** Words painted with the brand gradient. */
  accent?: string[];
}) {
  const { ref, shown } = useShown<HTMLHeadingElement>();
  const words = text.split(" ");
  return (
    <h2 ref={ref} data-shown={shown} className={`reveal-words ${className}`} aria-label={text}>
      {words.map((w, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={accent.includes(w) ? "text-gradient animate-shimmer" : undefined}
          style={{ "--i": i } as CSSProperties}
        >
          {w}
          {i < words.length - 1 ? " " : ""}
        </span>
      ))}
    </h2>
  );
}
