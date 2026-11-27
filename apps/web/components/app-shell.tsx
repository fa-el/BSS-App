"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { Nav } from "./nav";
import { ThemeToggle } from "./theme-toggle";

const PUBLIC = ["/login", "/register"];
const NO_GROUP_OK = ["/groups", "/account"];

/** Redirects to login / group picker when needed and blocks pages the role may not open. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { me, loading, canOpen } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const isPublic = PUBLIC.some((p) => pathname.startsWith(p));
  const needsGroup = !NO_GROUP_OK.some((p) => pathname.startsWith(p));

  useEffect(() => {
    if (loading || isPublic) return;
    if (!me) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    else if (!me.activeGroup && needsGroup) router.replace("/groups");
  }, [loading, me, isPublic, needsGroup, pathname, router]);

  if (isPublic) {
    return (
      <main className="mx-auto max-w-7xl px-4 py-6">
        <div className="flex justify-end">
          <ThemeToggle />
        </div>
        {children}
      </main>
    );
  }
  if (loading || !me || (!me.activeGroup && needsGroup)) {
    return <p className="p-8 text-center text-sm text-slate-500">Memuat…</p>;
  }
  return (
    <>
      <Nav />
      <main className="mx-auto max-w-7xl px-4 py-6">
        {needsGroup && !canOpen(pathname) ? (
          <div className="mx-auto max-w-md rounded-lg border border-slate-200 bg-white p-6 text-center shadow-sm">
            <p className="font-semibold text-slate-800">Tidak punya akses</p>
            <p className="mt-1 text-sm text-slate-500">Role Anda di group ini tidak dapat membuka halaman ini.</p>
            <Link href="/" className="mt-3 inline-block text-sm text-brand-600 hover:underline">Ke Dashboard</Link>
          </div>
        ) : (
          children
        )}
      </main>
    </>
  );
}
