import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { GalleryManager, type GalleryRow } from "@/components/admin/list/GalleryManager";
import { PageSkeleton } from "@/components/admin/PageSkeleton";
import { Icon } from "@/components/Icon";
import { listVersions, readEntity } from "@/lib/admin/content-store";
import { verifySession } from "@/lib/auth/dal";
import { requireDb, schema } from "@/lib/db";

export const metadata: Metadata = { title: "Gallery" };

export default function GalleryAdminPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <GalleryContent />
    </Suspense>
  );
}

async function GalleryContent() {
  await verifySession();
  const db = requireDb();
  const [photos, rows, sectors, versions] = await Promise.all([
    readEntity({ type: "gallery_photos", id: "all" }),
    db.select({ id: schema.galleryPhotos.id, updatedAt: schema.galleryPhotos.updatedAt }).from(schema.galleryPhotos),
    db.select({ slug: schema.sectors.slug, name: schema.sectors.shortName }).from(schema.sectors).orderBy(schema.sectors.sortOrder),
    listVersions([{ type: "gallery_photos", id: "all" }], 1),
  ]);
  const updatedAt = new Map(rows.map((r) => [r.id, r.updatedAt.toISOString()]));
  const sectorName = new Map(sectors.map((s) => [s.slug, s.name]));
  const items: GalleryRow[] = photos
    .filter((p) => p.id !== undefined)
    .map((p) => ({
      id: p.id!,
      title: p.alt,
      summary: [p.sectorSlug ? (sectorName.get(p.sectorSlug) ?? "Company-wide") : "Company-wide", p.showOnHome ? "Also on the home page" : null].filter(Boolean).join(" · "),
      thumb: { src: p.src, alt: p.alt },
      updatedAt: updatedAt.get(p.id!),
      visible: p.visible,
      width: p.width,
      height: p.height,
      sectorSlug: p.sectorSlug,
      showOnHome: p.showOnHome,
    }));

  return (
    <main id="main" tabIndex={-1} className="flex flex-col gap-6 outline-none">
      <header className="flex flex-col gap-2">
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
            <li className="flex items-center gap-1.5">
              <Link href="/admin" className="inline-flex min-h-11 items-center hover:text-navy hover:underline">Dashboard</Link>
              <Icon name="chevron" size={13} />
            </li>
            <li aria-current="page" className="font-semibold text-navy">Gallery</li>
          </ol>
        </nav>
        <p className="text-xs font-bold tracking-[0.14em] text-gold-deep uppercase">Media and news</p>
        <h1 className="font-display text-3xl font-extrabold text-navy sm:text-4xl">Gallery</h1>
        <p className="max-w-2xl text-muted">
          Every photo on the Gallery page, in the order they appear. Select a description to edit it, change its sector or put it on the home page. Use the Visible switch to hide a photo without deleting it.
        </p>
      </header>
      <GalleryManager photos={items} sectors={sectors} canUndo={versions.length > 0} />
    </main>
  );
}
