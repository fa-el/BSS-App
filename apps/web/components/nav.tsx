"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { ROLE_LABEL, useAuth } from "@/lib/auth";
import { SearchSelect } from "./search-select";
import { ThemeToggle } from "./theme-toggle";
import { cx } from "./ui";

const links = [
  { href: "/", label: "Dashboard" },
  { href: "/transactions", label: "Transaksi" },
  { href: "/stores", label: "Toko" },
  { href: "/applications", label: "Aplikasi" },
  { href: "/participants", label: "Peserta" },
  { href: "/users", label: "User" },
];

export function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const { me, role, canOpen, setMe, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenuOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  if (!me) return null;

  async function switchGroup(id: string) {
    if (!id || Number(id) === me!.activeGroup?.id) return;
    setMe(await api.selectGroup(Number(id)));
    // data on every page belongs to the group: start fresh from the dashboard
    router.push("/");
    router.refresh();
  }

  return (
    <nav className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4">
        <Link href="/" className="text-lg font-bold tracking-tight text-brand-700">
          BSS
        </Link>
        <div className="flex flex-1 gap-1 overflow-x-auto">
          {links
            .filter((l) => canOpen(l.href))
            .map((l) => {
              const active = l.href === "/" ? pathname === "/" : pathname.startsWith(l.href);
              return (
                <Link
                  key={l.href}
                  href={l.href}
                  className={cx("whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium", active ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100")}
                >
                  {l.label}
                </Link>
              );
            })}
        </div>
        {me.activeGroup && (
          <SearchSelect
            aria-label="Group aktif"
            className="w-48"
            value={String(me.activeGroup.id)}
            onChange={(v) => void switchGroup(v)}
            searchPlaceholder="Cari group…"
            options={me.groups.map((g) => ({ value: String(g.id), label: g.name, hint: ROLE_LABEL[g.role] }))}
          />
        )}
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen(!menuOpen)}
            className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-100"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold uppercase text-brand-700">
              {me.user.username.slice(0, 2)}
            </span>
            <span className="hidden text-left sm:block">
              <span className="block leading-tight font-medium">{me.user.username}</span>
              {role && <span className="block text-[11px] leading-tight text-slate-500">{ROLE_LABEL[role]}</span>}
            </span>
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 z-40 mt-1 w-56 rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg">
              <div className="border-b border-slate-100 px-3 pt-1 pb-2">
                <p className="mb-1 text-[11px] font-medium text-slate-500">Tema</p>
                <ThemeToggle compact className="w-full justify-between" />
              </div>
              <Link href="/groups" onClick={() => setMenuOpen(false)} className="block px-3 py-1.5 hover:bg-slate-50">Group</Link>
              <Link href="/account" onClick={() => setMenuOpen(false)} className="block px-3 py-1.5 hover:bg-slate-50">Ganti password</Link>
              <button type="button" onClick={() => void logout()} className="block w-full px-3 py-1.5 text-left text-red-600 hover:bg-red-50">
                Keluar
              </button>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
