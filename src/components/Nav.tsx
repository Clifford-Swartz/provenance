"use client";

import clsx from "clsx";
import { Activity, Bell, Building2, Network, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertBell } from "./AlertBell";
import { SearchBar } from "./SearchBar";

const LINKS = [
  { href: "/feed", label: "Live Feed", icon: Activity },
  { href: "/visualizer", label: "Visualizer", icon: Network },
  { href: "/entities", label: "Entities", icon: Building2 },
  { href: "/alerts", label: "Alerts", icon: Bell },
  { href: "/ask", label: "Ask AI", icon: Sparkles },
];

export function Nav() {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-4 px-4">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <Logo />
          <span className="hidden text-sm font-bold tracking-[0.18em] sm:inline">PROVENANCE</span>
        </Link>
        <nav className="hidden items-center gap-0.5 md:flex">
          {LINKS.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={clsx(
                "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition-colors",
                pathname.startsWith(href) ? "bg-panel-2 text-fg" : "text-muted hover:text-fg",
              )}
            >
              <Icon size={15} />
              {label}
            </Link>
          ))}
        </nav>
        {pathname !== "/" ? (
          <div className="ml-auto w-full max-w-md">
            <SearchBar />
          </div>
        ) : (
          <div className="ml-auto" />
        )}
        <AlertBell />
      </div>
      <nav className="flex items-center gap-1 overflow-x-auto border-t border-line px-2 py-1 md:hidden">
        {LINKS.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className={clsx(
              "flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs",
              pathname.startsWith(href) ? "bg-panel-2 text-fg" : "text-muted",
            )}
          >
            <Icon size={13} />
            {label}
          </Link>
        ))}
      </nav>
    </header>
  );
}

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6aa2ff" />
          <stop offset="1" stopColor="#2f6fe8" />
        </linearGradient>
      </defs>
      <path d="M16 2 29 9.5v13L16 30 3 22.5v-13z" fill="url(#lg)" opacity="0.18" />
      <path d="M16 2 29 9.5v13L16 30 3 22.5v-13z" fill="none" stroke="url(#lg)" strokeWidth="1.6" />
      <circle cx="16" cy="16" r="3.2" fill="#6aa2ff" />
      <path d="M16 16 8.5 11.5M16 16l7.5-4.5M16 16v8.5" stroke="#6aa2ff" strokeWidth="1.4" />
      <circle cx="8.5" cy="11.5" r="1.8" fill="#e6e9ef" />
      <circle cx="23.5" cy="11.5" r="1.8" fill="#e6e9ef" />
      <circle cx="16" cy="24.5" r="1.8" fill="#e6e9ef" />
    </svg>
  );
}
