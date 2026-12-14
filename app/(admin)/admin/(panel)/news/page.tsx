import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { desc } from "drizzle-orm";
import { NewsManager } from "@/components/admin/list/NewsManager";
import { PageSkeleton } from "@/components/admin/PageSkeleton";
import { Icon } from "@/components/Icon";
import { hasDeletedStory } from "@/lib/admin/content-store";
import { verifySession } from "@/lib/auth/dal";
import { bodyText } from "@/lib/content/article-body";
import { newsCategoryLabels, type NewsCategory } from "@/lib/content/types";
import { requireDb, schema } from "@/lib/db";
import { formatDate } from "@/lib/format";

export const metadata: Metadata = { title: "News" };

export default function NewsAdminPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NewsContent />
    </Suspense>
  );
}

async function NewsContent() {
  await verifySession();
  const n = schema.newsArticles;
  const [rows, canUndo] = await Promise.all([
    requireDb().select().from(n).orderBy(desc(n.publishedAt), desc(n.id)),
    hasDeletedStory(),
  ]);
  const stories = rows.map((r) => {
    const unfinished = !r.excerpt.trim() || !bodyText(r.body).trim();
    return {
      id: r.id,
      title: r.title,
      summary: [newsCategoryLabels[r.category as NewsCategory] ?? r.category, formatDate(r.publishedAt), unfinished ? "Not finished yet" : null].filter(Boolean).join(" · "),
      thumb: { src: r.imageUrl, alt: r.imageAlt },
      updatedAt: r.updatedAt.toISOString(),
      visible: r.visible,
    };
  });

  return (
    <main id="main" tabIndex={-1} className="flex flex-col gap-6 outline-none">
      <header className="flex flex-col gap-2">
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
            <li className="flex items-center gap-1.5">
              <Link href="/admin" className="inline-flex min-h-11 items-center hover:text-navy hover:underline">Dashboard</Link>
              <Icon name="chevron" size={13} />
            </li>
            <li aria-current="page" className="font-semibold text-navy">News</li>
          </ol>
        </nav>
        <p className="text-xs font-bold tracking-[0.14em] text-gold-deep uppercase">Media and news</p>
        <h1 className="font-display text-3xl font-extrabold text-navy sm:text-4xl">News</h1>
        <p className="max-w-2xl text-muted">
          Stories on the News page, newest first. Click a headline to edit it with a live preview. New stories start hidden; switch Visible on when they are ready. Hiding never deletes anything.
        </p>
      </header>
      <NewsManager stories={stories} canUndo={canUndo} />
    </main>
  );
}
