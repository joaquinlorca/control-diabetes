"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Home link: on the landing itself, scrolls back to the top instead of navigating. */
export function LogoLink({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <Link
      href="/"
      className="group inline-flex items-center gap-2.5"
      aria-label="Inicio"
      onClick={(e) => {
        if (pathname !== "/") return;
        e.preventDefault();
        window.history.replaceState(null, "", "/");
        window.scrollTo({ top: 0, behavior: "smooth" });
      }}
    >
      {children}
    </Link>
  );
}
