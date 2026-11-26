import Link from "next/link";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Job feed" },
  { href: "/cv-customizer", label: "CV customizer" },
  { href: "/applications", label: "Applications" },
  { href: "/profile", label: "Profile" },
];

export function SideRail() {
  return (
    <aside className="hidden w-56 shrink-0 flex-col border-r border-ink/10 bg-white/50 px-6 py-8 backdrop-blur-sm md:flex">
      <Link href="/dashboard" className="mb-10 font-display text-xl text-ink">
        FlowFRU
      </Link>
      <nav className="flex flex-col gap-1">
        {NAV_ITEMS.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="rounded-full px-3 py-2 text-sm text-slate transition-colors hover:bg-white hover:text-ink"
          >
            {item.label}
          </Link>
        ))}
      </nav>
    </aside>
  );
}
