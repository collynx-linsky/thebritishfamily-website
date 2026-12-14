/**
 * News content access. Pages and components read news only through these
 * functions. Articles come from the database (managed in the admin panel),
 * falling back to lib/defaults/news.ts when there is no database, it was
 * never seeded, or it cannot be reached. The admin's save actions call
 * updateTag(TAGS.news) so every page showing news refreshes.
 */
import "server-only";
import { desc } from "drizzle-orm";
import { cacheTag } from "next/cache";
import { draftMode } from "next/headers";
import { schema } from "../db";
import { readWithFallback } from "./read";
import { defaultNews } from "../defaults/news";
import { isSeeded, mediaFocals, TAGS, withFocals } from "./site-content";
import { bodyText } from "./article-body";
import { readPreviewDrafts } from "./preview";
import { newsStorySchema } from "./sections";
import type { NewsArticle, NewsCategory } from "./types";

const byNewest = (a: { publishedAt: string }, b: { publishedAt: string }) => b.publishedAt.localeCompare(a.publishedAt);

/**
 * All published articles, newest first. Hidden stories are left out, except
 * in the admin's live preview (Draft Mode), which shows a story's unsaved
 * values, hidden or not, at its saved address.
 */
export async function getNewsArticles(): Promise<NewsArticle[]> {
  "use cache";
  cacheTag(TAGS.news, TAGS.media);
  const focals = await mediaFocals();
  const preview = (await draftMode()).isEnabled;
  const defaults = () => [...defaultNews].sort(byNewest);
  const articles = await readWithFallback("news", defaults, async (db) => {
    const rows = await db
      .select()
      .from(schema.newsArticles)
      .orderBy(desc(schema.newsArticles.publishedAt), desc(schema.newsArticles.id));
    if (!rows.length && !(await isSeeded())) return defaults();
    const drafts = preview ? await readPreviewDrafts("news_article:") : new Map<string, unknown>();
    const out: NewsArticle[] = [];
    for (const r of rows) {
      const draft = newsStorySchema.safeParse(drafts.get(`news_article:${r.id}`));
      if (draft.success) {
        const d = draft.data;
        out.push({ slug: r.slug, title: d.title, excerpt: d.excerpt, category: d.category, publishedAt: d.publishedAt, body: d.body, image: d.image });
        continue;
      }
      if (!r.visible) continue;
      out.push({
        slug: r.slug,
        title: r.title,
        excerpt: r.excerpt,
        category: r.category as NewsCategory,
        publishedAt: r.publishedAt,
        body: r.body,
        image: { src: r.imageUrl, alt: r.imageAlt, width: r.imageWidth, height: r.imageHeight },
      });
    }
    return out.sort(byNewest);
  });
  return withFocals(articles, focals);
}
export async function getNewsArticle(slug: string): Promise<NewsArticle | undefined> {
  const articles = await getNewsArticles();
  return articles.find((article) => article.slug === slug);
}

export async function getLatestNews(count = 3): Promise<NewsArticle[]> {
  return (await getNewsArticles()).slice(0, count);
}

export const newsHref = (article: Pick<NewsArticle, "slug">) => `/news/${article.slug}`;

/** Rough reading time at 200 words per minute, at least one minute. */
export function readingMinutes(article: NewsArticle): number {
  const words = bodyText(article.body).split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}
