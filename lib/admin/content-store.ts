/**
 * Read, write, snapshot and undo admin-editable content.
 *
 * Everything the editors change is an "entity": a content section, one
 * sector, one leader, one news story, or the hero slideshow or gallery as a
 * whole list. Each save runs in one transaction that first copies the current version of every changed
 * entity into `content_history`, then writes the new one. Postgres `now()`
 * is fixed for the whole transaction, so every snapshot of one save shares
 * one `saved_at`: "Undo last change" restores exactly that group.
 */
import "server-only";
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { requireDb, schema } from "../db";
import type { Database } from "../db/client";
import type { HistoryEntity, SectionKey } from "../db/schema";
import type { StoredBlock } from "../content/article-body";
import { TAGS } from "../content/site-content";
import {
  galleryPhotosSchema,
  heroSlidesSchema,
  leaderSchema,
  newsStorySchema,
  parseSection,
  sectionDefaults,
  sectorSchema,
  type GalleryPhotoItem,
  type ImageRef,
  type LeaderItem,
  type NewsStoryItem,
  type SectionData,
  type SectorItem,
  type SlideItem,
} from "../content/sections";
import { galleryPhotos as defaultGallery, heroSlides as defaultHeroSlides, homeGallery } from "../media";
import { leaders as defaultLeaders, sectors as defaultSectors } from "../site";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type EntityRef =
  | { type: "section"; id: SectionKey }
  | { type: "sector"; id: string }
  | { type: "leader"; id: string }
  | { type: "hero_slides"; id: "all" }
  | { type: "gallery_photos"; id: "all" }
  | { type: "news_article"; id: string };

/** A stored story: its text may still be in the older plain blocks */
export type NewsStoryValue = Omit<NewsStoryItem, "body"> & { body: StoredBlock[] };

/**
 * Saved versions are trusted (they passed the editor's checks), but their
 * text may be in either block shape. Built on first use: the content modules
 * import each other, so a module-level value could be read before it exists.
 */
let storedNews: z.ZodType<NewsStoryValue> | null = null;
const storedNewsSchema = () =>
  (storedNews ??= newsStorySchema.extend({ body: z.array(z.looseObject({ type: z.string() })).min(1) }) as unknown as z.ZodType<NewsStoryValue>);

export type EntityValue<R extends EntityRef> = R extends { type: "section"; id: infer K extends SectionKey }
  ? SectionData[K]
  : R extends { type: "sector" }
    ? SectorItem
    : R extends { type: "leader" }
      ? LeaderItem
      : R extends { type: "hero_slides" }
        ? SlideItem[]
        : R extends { type: "news_article" }
          ? NewsStoryValue
          : GalleryPhotoItem[];

/** How many previous versions to keep per entity */
const HISTORY_DEPTH = 20;

const image = (r: { imageUrl: string | null; imageAlt: string | null; imageWidth: number | null; imageHeight: number | null }): ImageRef | null =>
  r.imageUrl && r.imageAlt && r.imageWidth && r.imageHeight
    ? { src: r.imageUrl, alt: r.imageAlt, width: r.imageWidth, height: r.imageHeight }
    : null;

const imageColumns = (img: ImageRef | null) => ({
  imageUrl: img?.src ?? null,
  imageAlt: img?.alt ?? null,
  imageWidth: img?.width ?? null,
  imageHeight: img?.height ?? null,
});

/* ------------------------------------------------------------------
   Per-entity read / write / defaults / cache tags
   ------------------------------------------------------------------ */

export class UnknownItemError extends Error {
  constructor() {
    super("That item no longer exists. Reload the page.");
  }
}

async function read(tx: Tx, ref: EntityRef): Promise<unknown> {
  switch (ref.type) {
    case "section": {
      const [row] = await tx
        .select({ data: schema.contentSections.data })
        .from(schema.contentSections)
        .where(eq(schema.contentSections.key, ref.id));
      return parseSection(ref.id, row?.data);
    }
    case "sector": {
      const [r] = await tx.select().from(schema.sectors).where(eq(schema.sectors.slug, ref.id));
      if (!r) throw new UnknownItemError();
      const value: SectorItem = {
        name: r.name,
        shortName: r.shortName,
        icon: r.icon as SectorItem["icon"],
        summary: r.summary,
        headline: r.headline,
        overview: r.overview,
        focus: r.focus,
        image: image(r),
      };
      return value;
    }
    case "leader": {
      const [r] = await tx.select().from(schema.leaders).where(eq(schema.leaders.slug, ref.id));
      if (!r) throw new UnknownItemError();
      const value: LeaderItem = {
        name: r.name,
        role: r.role,
        summary: r.summary,
        bio: r.bio,
        email: r.email,
        photo: { src: r.imageUrl, alt: r.imageAlt, width: r.imageWidth, height: r.imageHeight },
      };
      return value;
    }
    case "hero_slides": {
      const rows = await tx.select().from(schema.heroSlides).orderBy(asc(schema.heroSlides.sortOrder), asc(schema.heroSlides.id));
      if (!rows.length) return defaultsFor(ref);
      const slides: SlideItem[] = rows.map((r) => ({ id: r.id, src: r.imageUrl, alt: r.imageAlt, width: r.imageWidth, height: r.imageHeight, visible: r.visible }));
      return slides;
    }
    case "gallery_photos": {
      const rows = await tx.select().from(schema.galleryPhotos).orderBy(asc(schema.galleryPhotos.sortOrder), asc(schema.galleryPhotos.id));
      const photos: GalleryPhotoItem[] = rows.map((r) => ({
        id: r.id,
        src: r.imageUrl,
        alt: r.imageAlt,
        width: r.imageWidth,
        height: r.imageHeight,
        visible: r.visible,
        sectorSlug: r.sectorSlug,
        showOnHome: r.showOnHome,
      }));
      return photos;
    }
    case "news_article": {
      const [r] = await tx.select().from(schema.newsArticles).where(eq(schema.newsArticles.id, newsId(ref.id)));
      if (!r) throw new UnknownItemError();
      const value: NewsStoryValue = {
        title: r.title,
        slug: r.slug,
        excerpt: r.excerpt,
        category: r.category as NewsStoryValue["category"],
        publishedAt: r.publishedAt,
        image: { src: r.imageUrl, alt: r.imageAlt, width: r.imageWidth, height: r.imageHeight },
        body: r.body,
        visible: r.visible,
      };
      return value;
    }
  }
}

/** Story entity ids are their database row ids, as text. */
export function newsId(id: string): number {
  if (!/^[1-9][0-9]{0,9}$/.test(id)) throw new UnknownItemError();
  return Number(id);
}

async function write(tx: Tx, ref: EntityRef, value: unknown): Promise<void> {
  const now = new Date();
  switch (ref.type) {
    case "section": {
      const data = value as Record<string, unknown>;
      await tx
        .insert(schema.contentSections)
        .values({ key: ref.id, data })
        .onConflictDoUpdate({ target: schema.contentSections.key, set: { data, updatedAt: now } });
      return;
    }
    case "sector": {
      const v = sectorSchema.parse(value);
      const { image: img, ...fields } = v;
      await tx.update(schema.sectors).set({ ...fields, ...imageColumns(img), updatedAt: now }).where(eq(schema.sectors.slug, ref.id));
      return;
    }
    case "leader": {
      const v = leaderSchema.parse(value);
      const { photo, ...fields } = v;
      await tx
        .update(schema.leaders)
        .set({ ...fields, imageUrl: photo.src, imageAlt: photo.alt, imageWidth: photo.width, imageHeight: photo.height, updatedAt: now })
        .where(eq(schema.leaders.slug, ref.id));
      return;
    }
    case "hero_slides": {
      // Update rows in place so each slide keeps its id (the admin list and
      // its Visible switches rely on it). Slides without a known id (built-in
      // defaults, older saved versions, a deleted slide being restored) are
      // inserted; rows no longer in the list are removed.
      const slides = heroSlidesSchema.parse(value);
      const t = schema.heroSlides;
      const existing = new Set((await tx.select({ id: t.id }).from(t)).map((r) => r.id));
      const keep: number[] = [];
      for (const [i, s] of slides.entries()) {
        const fields = { sortOrder: i, imageUrl: s.src, imageAlt: s.alt, imageWidth: s.width, imageHeight: s.height, visible: s.visible, updatedAt: now };
        if (s.id && existing.has(s.id)) {
          await tx.update(t).set(fields).where(eq(t.id, s.id));
          keep.push(s.id);
        } else {
          const [row] = await tx.insert(t).values(s.id ? { id: s.id, ...fields } : fields).returning({ id: t.id });
          keep.push(row.id);
        }
      }
      await tx.delete(t).where(keep.length ? sql`${t.id} not in (${sql.join(keep.map((id) => sql`${id}`), sql`, `)})` : sql`true`);
      return;
    }
    case "gallery_photos": {
      // Same in-place approach as the slideshow
      const photos = galleryPhotosSchema.parse(value);
      const t = schema.galleryPhotos;
      const sectorSlugs = new Set((await tx.select({ slug: schema.sectors.slug }).from(schema.sectors)).map((r) => r.slug));
      const existing = new Map((await tx.select().from(t)).map((r) => [r.id, r]));
      const keep: number[] = [];
      for (const [i, p] of photos.entries()) {
        const fields = {
          sortOrder: i,
          imageUrl: p.src,
          imageAlt: p.alt,
          imageWidth: p.width,
          imageHeight: p.height,
          visible: p.visible,
          // A sector removed since this version was saved: company-wide
          sectorSlug: p.sectorSlug && sectorSlugs.has(p.sectorSlug) ? p.sectorSlug : null,
          showOnHome: p.showOnHome,
        };
        const old = p.id ? existing.get(p.id) : undefined;
        if (old) {
          // "Last updated" moves only when the photo itself changed, not its position
          const { sortOrder, ...content } = fields;
          const edited = (Object.keys(content) as (keyof typeof content)[]).some((k) => old[k] !== content[k]);
          if (edited) await tx.update(t).set({ ...fields, updatedAt: now }).where(eq(t.id, old.id));
          else if (old.sortOrder !== sortOrder) await tx.update(t).set({ sortOrder }).where(eq(t.id, old.id));
          keep.push(old.id);
        } else {
          const values = { ...fields, updatedAt: now };
          const [row] = await tx.insert(t).values(p.id ? { id: p.id, ...values } : values).returning({ id: t.id });
          keep.push(row.id);
        }
      }
      await tx.delete(t).where(keep.length ? sql`${t.id} not in (${sql.join(keep.map((id) => sql`${id}`), sql`, `)})` : sql`true`);
      return;
    }
    case "news_article": {
      const { image: img, body, ...fields } = storedNewsSchema().parse(value);
      const row = {
        ...fields,
        body: body as StoredBlock[],
        imageUrl: img.src,
        imageAlt: img.alt,
        imageWidth: img.width,
        imageHeight: img.height,
        updatedAt: now,
      };
      const id = newsId(ref.id);
      const updated = await tx.update(schema.newsArticles).set(row).where(eq(schema.newsArticles.id, id)).returning({ id: schema.newsArticles.id });
      // A deleted story being brought back keeps its id
      if (!updated.length) await tx.insert(schema.newsArticles).values({ id, ...row });
      return;
    }
  }
}

/** The original (built-in) version of an entity, for "Restore original". */
export function defaultsFor(ref: EntityRef): unknown {
  switch (ref.type) {
    case "section":
      return sectionDefaults[ref.id];
    case "sector": {
      const s = defaultSectors.find((x) => x.slug === ref.id);
      if (!s) throw new UnknownItemError();
      const value: SectorItem = {
        name: s.name,
        shortName: s.shortName,
        icon: s.icon as SectorItem["icon"],
        summary: s.summary,
        headline: s.headline,
        overview: [...s.overview],
        focus: [...s.focus],
        image: null,
      };
      return value;
    }
    case "leader": {
      const l = defaultLeaders.find((x) => x.slug === ref.id);
      if (!l) throw new UnknownItemError();
      const value: LeaderItem = {
        name: l.name,
        role: l.role,
        summary: l.summary,
        bio: l.bio,
        email: l.email,
        photo: { src: l.photo.src, alt: l.photo.alt, width: l.photo.width, height: l.photo.height },
      };
      return value;
    }
    case "hero_slides": {
      const slides: SlideItem[] = defaultHeroSlides.map((s) => ({ src: s.src, alt: s.alt, width: s.width, height: s.height, visible: true }));
      return slides;
    }
    case "gallery_photos": {
      const onHome = new Set(homeGallery.map((g) => g.image.src));
      const photos: GalleryPhotoItem[] = defaultGallery.map((g) => ({
        src: g.image.src,
        alt: g.image.alt,
        width: g.image.width,
        height: g.image.height,
        visible: true,
        sectorSlug: g.sector?.slug ?? null,
        showOnHome: onHome.has(g.image.src),
      }));
      return photos;
    }
    case "news_article":
      // Stories have no built-in original to go back to
      return null;
  }
}

/** Public-site cache tags to expire when an entity changes. */
export function tagsFor(ref: EntityRef): string[] {
  switch (ref.type) {
    case "section":
      return [TAGS.section(ref.id)];
    case "sector":
      return [TAGS.sectors];
    case "leader":
      return [TAGS.leaders];
    case "hero_slides":
      return [TAGS.heroSlides];
    case "gallery_photos":
      return [TAGS.gallery];
    case "news_article":
      return [TAGS.news];
  }
}

/** Current value of one entity (outside an editor page load). */
export function readEntity<R extends EntityRef>(ref: R): Promise<EntityValue<R>> {
  return requireDb().transaction((tx) => read(tx, ref)) as Promise<EntityValue<R>>;
}

/* ------------------------------------------------------------------
   Loading for an editor page
   ------------------------------------------------------------------ */

/** Key-order-independent JSON, for comparing versions. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, (v as Record<string, unknown>)[k]]))
      : v,
  );
}

/**
 * History rows of any of these entities. Wrapped in parentheses: it is an
 * OR chain, and and() does not parenthesise its arguments, so without them
 * `a or b and newest` would match every row of `a`.
 */
const refFilter = (refs: EntityRef[]) =>
  sql`(${sql.join(
    refs.map((r) => sql`(${schema.contentHistory.entityType} = ${r.type} and ${schema.contentHistory.entityId} = ${r.id})`),
    sql` or `,
  )})`;

export type EditorState<V extends unknown[]> = {
  values: V;
  /** Changes whenever the stored content changes; the form remounts on it */
  version: string;
  canUndo: boolean;
  lastSavedAt: string | null;
  /** True when every entity matches its original (built-in) version */
  isOriginal: boolean;
};

/** Current values of the given entities, plus undo and "last saved" info. */
export async function loadEditor<const R extends EntityRef[]>(
  refs: R,
): Promise<EditorState<{ [I in keyof R]: EntityValue<R[I]> }>> {
  return requireDb().transaction(async (tx) => {
    const values = await Promise.all(refs.map((r) => read(tx, r)));
    const [info] = await tx
      .select({ count: sql<number>`count(*)::int`, last: sql<Date | null>`max(${schema.contentHistory.savedAt})` })
      .from(schema.contentHistory)
      .where(refFilter(refs));
    const serialized = values.map(stable);
    return {
      values: values as { [I in keyof R]: EntityValue<R[I]> },
      version: createHash("sha256").update(serialized.join("\n")).digest("base64url").slice(0, 16),
      canUndo: info.count > 0,
      lastSavedAt: info.last ? new Date(info.last).toISOString() : null,
      isOriginal: refs.every((r, i) => serialized[i] === stable(defaultsFor(r))),
    };
  });
}

/* ------------------------------------------------------------------
   Saving and undoing
   ------------------------------------------------------------------ */

/**
 * Save new versions in one transaction, snapshotting each changed entity
 * first. Unchanged entities are skipped. Returns the refs that changed.
 */
export async function saveEntities(
  changes: { ref: EntityRef; value: unknown }[],
  /** Who made the change, and a plain-language description, kept with the previous version */
  meta: { userId: number | null; summary: string } = { userId: null, summary: "" },
): Promise<EntityRef[]> {
  const changed: EntityRef[] = [];
  await requireDb().transaction(async (tx) => {
    for (const { ref, value } of changes) {
      const current = await read(tx, ref);
      if (stable(current) === stable(value)) continue;
      await tx.insert(schema.contentHistory).values({
        entityType: ref.type,
        entityId: ref.id,
        snapshot: current,
        savedBy: meta.userId,
        summary: meta.summary || null,
      });
      await write(tx, ref, value);
      changed.push(ref);
    }
    for (const ref of changed) await pruneHistory(tx, ref.type, ref.id);
  });
  return changed;
}

async function pruneHistory(tx: Tx, type: HistoryEntity, id: string) {
  const h = schema.contentHistory;
  await tx.execute(sql`
    delete from ${h}
    where ${h.entityType} = ${type} and ${h.entityId} = ${id}
      and ${h.id} not in (
        select ${h.id} from ${h}
        where ${h.entityType} = ${type} and ${h.entityId} = ${id}
        order by ${h.savedAt} desc, ${h.id} desc
        limit ${HISTORY_DEPTH}
      )`);
}

/**
 * Undo the most recent save that touched any of these entities: restore
 * every snapshot written by that save, then drop those snapshots, so the
 * next undo goes one save further back. Returns the refs restored.
 */
export async function undoLastSave(refs: EntityRef[]): Promise<EntityRef[]> {
  return requireDb().transaction(async (tx) => {
    const h = schema.contentHistory;
    // Compare timestamps inside Postgres: they have microsecond precision,
    // which a JavaScript Date would round away
    const rows = await tx
      .select({ id: h.id, entityType: h.entityType, entityId: h.entityId, snapshot: h.snapshot })
      .from(h)
      .where(and(refFilter(refs), eq(h.savedAt, sql`(select max(${h.savedAt}) from ${h} where ${refFilter(refs)})`)))
      .for("update");
    const restored: EntityRef[] = [];
    for (const row of rows) {
      const ref = refs.find((r) => r.type === row.entityType && r.id === row.entityId);
      if (!ref || row.snapshot === null) continue;
      await write(tx, ref, row.snapshot);
      restored.push(ref);
    }
    if (rows.length) await tx.delete(h).where(inArray(h.id, rows.map((r) => r.id)));
    return restored;
  });
}

/* ------------------------------------------------------------------
   Live preview drafts
   ------------------------------------------------------------------ */

export const entityKey = (ref: EntityRef) => `${ref.type}:${ref.id}`;

/** Store unsaved values for the live preview (read only in Draft Mode). */
export async function writePreviewDrafts(changes: { ref: EntityRef; value: unknown }[]): Promise<void> {
  const db = requireDb();
  for (const { ref, value } of changes) {
    await db
      .insert(schema.previewDrafts)
      .values({ key: entityKey(ref), data: value })
      .onConflictDoUpdate({ target: schema.previewDrafts.key, set: { data: value, updatedAt: new Date() } });
  }
}

/** Remove the preview drafts of these entities (after a save, or on leaving the editor). */
export async function clearPreviewDrafts(refs: EntityRef[]): Promise<void> {
  if (!refs.length) return;
  await requireDb().delete(schema.previewDrafts).where(inArray(schema.previewDrafts.key, refs.map(entityKey)));
}

/** Drafts left behind by closed tabs are removed after a day. */
export async function clearStalePreviewDrafts(): Promise<void> {
  await requireDb().delete(schema.previewDrafts).where(sql`${schema.previewDrafts.updatedAt} < now() - interval '1 day'`);
}

/* ------------------------------------------------------------------
   Version history
   ------------------------------------------------------------------ */

export type VersionEntry = {
  /** Any history row of the version (identifies its group) */
  id: number;
  /** When this version was replaced */
  replacedAt: string;
  /** The change that replaced it, e.g. "Saved the Home page" */
  replacedBy: string | null;
  who: string | null;
};

/**
 * Earlier versions of these entities, newest first. Each save writes one
 * group of snapshots (one per entity it changed) sharing a timestamp; a
 * group is one version.
 */
export async function listVersions(refs: EntityRef[], limit = 10): Promise<VersionEntry[]> {
  const h = schema.contentHistory;
  const rows = await requireDb()
    .select({
      id: sql<number>`min(${h.id})::int`,
      savedAt: h.savedAt,
      summary: sql<string | null>`max(${h.summary})`,
      who: sql<string | null>`max(${schema.adminUsers.displayName})`,
    })
    .from(h)
    .leftJoin(schema.adminUsers, eq(schema.adminUsers.id, h.savedBy))
    .where(refFilter(refs))
    .groupBy(h.savedAt)
    .orderBy(sql`${h.savedAt} desc`)
    .limit(limit);
  return rows.map((r) => ({ id: r.id, replacedAt: new Date(r.savedAt).toISOString(), replacedBy: r.summary, who: r.who }));
}

/** The snapshots making up one version (the group the history row belongs to). */
export async function versionSnapshots(refs: EntityRef[], historyId: number): Promise<{ ref: EntityRef; value: unknown }[]> {
  const h = schema.contentHistory;
  const rows = await requireDb()
    .select({ entityType: h.entityType, entityId: h.entityId, snapshot: h.snapshot })
    .from(h)
    .where(and(refFilter(refs), eq(h.savedAt, sql`(select ${h.savedAt} from ${h} where ${h.id} = ${historyId})`)));
  return rows.flatMap((row) => {
    const ref = refs.find((r) => r.type === row.entityType && r.id === row.entityId);
    return ref && row.snapshot !== null ? [{ ref, value: row.snapshot }] : [];
  });
}

/* ------------------------------------------------------------------
   Deleting and bringing back news stories
   ------------------------------------------------------------------ */

const DELETED_PREFIX = "Deleted the story";

/**
 * Delete a story, first keeping its current version in the history, so the
 * news list's "Undo last change" can bring it back. Returns its title.
 */
export async function deleteNewsStory(id: string, userId: number | null): Promise<string> {
  const ref: EntityRef = { type: "news_article", id };
  return requireDb().transaction(async (tx) => {
    const current = (await read(tx, ref)) as NewsStoryValue;
    await tx.insert(schema.contentHistory).values({
      entityType: ref.type,
      entityId: ref.id,
      snapshot: current,
      savedBy: userId,
      summary: `${DELETED_PREFIX} “${current.title}”`,
    });
    await tx.delete(schema.newsArticles).where(eq(schema.newsArticles.id, newsId(id)));
    return current.title;
  });
}

/** History rows of stories that were deleted and are still gone, newest first. */
const deletedStories = (tx: Pick<Tx, "select">) => {
  const h = schema.contentHistory;
  return tx
    .select({ id: h.id, entityId: h.entityId, snapshot: h.snapshot })
    .from(h)
    .where(
      sql`${h.entityType} = 'news_article' and ${h.summary} like ${`${DELETED_PREFIX}%`}
        and not exists (select 1 from ${schema.newsArticles} where ${schema.newsArticles.id}::text = ${h.entityId})`,
    )
    .orderBy(sql`${h.savedAt} desc`, sql`${h.id} desc`)
    .limit(1);
};

export async function hasDeletedStory(): Promise<boolean> {
  return (await deletedStories(requireDb())).length > 0;
}

/** Bring back the most recently deleted story (at its old id). Returns its title, or null. */
export async function restoreLastDeletedStory(): Promise<string | null> {
  return requireDb().transaction(async (tx) => {
    const [row] = await deletedStories(tx);
    if (!row || row.snapshot === null) return null;
    await write(tx, { type: "news_article", id: row.entityId }, row.snapshot);
    await tx.delete(schema.contentHistory).where(eq(schema.contentHistory.id, row.id));
    return (row.snapshot as NewsStoryValue).title;
  });
}
