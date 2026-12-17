import Link from "next/link";
import { useId } from "react";

/**
 * Brand mark: a generic insulin pump (violet body, tubing out of the top,
 * screen with a glucose trace, one button) with a blood drop over its
 * lower-right corner.
 */
export function LogoMark({ className = "h-7 w-7" }: { className?: string }) {
  // Several marks render on the same page: keep gradient ids unique.
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const body = `cd-logo-body-${id}`;
  const drop = `cd-logo-drop-${id}`;
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={body} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c4b5fd" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
        <linearGradient id={drop} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fb7185" />
          <stop offset="1" stopColor="#e11d48" />
        </linearGradient>
      </defs>
      <path
        d="M17 3.5V3a2 2 0 0 1 2-2h4.5a3 3 0 0 1 3 3v6"
        fill="none"
        stroke={`url(#${body})`}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <rect x="3" y="3.5" width="19.5" height="25" rx="5" fill={`url(#${body})`} />
      <rect x="6.3" y="7" width="13" height="8.5" rx="1.8" fill="#0e0c15" />
      <path
        d="M8 12.6h2.2l1.3-2.6 1.9 4 1.4-2.4h2.4"
        fill="none"
        stroke="#c4b5fd"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12.8" cy="21.6" r="2.6" fill="#0e0c15" />
      <path
        d="M24 16.5c2.6 3.1 4.6 5.6 4.6 8.4a4.6 4.6 0 0 1-9.2 0c0-2.8 2-5.3 4.6-8.4Z"
        fill={`url(#${drop})`}
        stroke="#07060b"
        strokeWidth="2"
        paintOrder="stroke"
      />
    </svg>
  );
}

export function Logo() {
  return (
    <Link href="/" className="group inline-flex items-center gap-2.5" aria-label="Inicio">
      <LogoMark className="h-7 w-7 transition-transform duration-500 group-hover:rotate-[-8deg]" />
      <span className="font-mono text-[15px] font-medium tracking-tight">
        control<span className="text-accent">-</span>diabetes
      </span>
    </Link>
  );
}
