import Link from "next/link";

/** Brand mark: a drop whose inside is a glucose trace. */
export function LogoMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="cd-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c4b5fd" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
      </defs>
      <path
        d="M16 2.5c5.2 6.4 10 11.9 10 17.3A10 10 0 0 1 6 19.8C6 14.4 10.8 8.9 16 2.5Z"
        fill="url(#cd-logo)"
      />
      <path
        d="M9.5 20.5h3.2l1.8-3.6 2.6 6.4 2-4.1h3.4"
        fill="none"
        stroke="#0e0c15"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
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
