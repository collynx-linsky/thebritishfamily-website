"use client";

import Image from "next/image";
import { useRef, useState, useTransition } from "react";
import {
  addGalleryPhotos,
  deleteGalleryPhoto,
  reorderGallery,
  setGalleryPhotoVisible,
  undoLastChange,
  updateGalleryPhoto,
} from "@/lib/admin/actions/content";
import type { EditorResult } from "@/lib/admin/form-data";
import type { MediaRecord } from "@/lib/media/library";
import { Icon } from "../../Icon";
import { Dropzone } from "../media/Dropzone";
import { MediaPicker } from "../media/MediaPicker";
import { ManagedList, type ManagedItem } from "./ManagedList";

export type GalleryRow = ManagedItem & { width: number; height: number; sectorSlug: string | null; showOnHome: boolean };
export type SectorOption = { slug: string; name: string };

const MAX_ALT = 160;
const MAX_BATCH = 50;
const RECOMMENDED = { width: 1200, height: 900, shape: "landscape (4:3) works best, any shape is fine" };
const WHERE = "On the Gallery page, filtered by sector";

type Pending = { mediaId: number; src: string; width: number; height: number; alt: string };

const fieldClass = (bad = false) =>
  `w-full min-w-0 rounded-sm border bg-white px-3 py-2.5 text-base text-ink focus:border-navy focus:outline-none ${bad ? "border-error" : "border-line"}`;

const firstError = (r: EditorResult) => (r.status === "error" ? (r.fields ? Object.values(r.fields)[0] : r.message) : null);

function AlbumFields({
  idPrefix,
  sectors,
  sectorSlug,
  showOnHome,
  onChange,
}: {
  idPrefix: string;
  sectors: SectorOption[];
  sectorSlug: string | null;
  showOnHome: boolean;
  onChange: (v: { sectorSlug: string | null; showOnHome: boolean }) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${idPrefix}-album`} className="text-sm font-semibold text-navy">
          Sector (album)
        </label>
        <select
          id={`${idPrefix}-album`}
          value={sectorSlug ?? ""}
          onChange={(e) => onChange({ sectorSlug: e.target.value || null, showOnHome })}
          className={`${fieldClass()} min-h-11`}
        >
          <option value="">Company-wide (no sector)</option>
          {sectors.map((s) => (
            <option key={s.slug} value={s.slug}>
              {s.name}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted">Visitors can filter the gallery by sector.</p>
      </div>
      <label className="flex min-h-11 items-start gap-3 self-center rounded-md border border-line px-3 py-2.5 text-sm text-ink">
        <input
          type="checkbox"
          checked={showOnHome}
          onChange={(e) => onChange({ sectorSlug, showOnHome: e.target.checked })}
          className="mt-0.5 size-4 accent-navy"
        />
        <span>
          <span className="font-semibold text-navy">Also show on the home page</span>
          <span className="block text-xs text-muted">In the &quot;Our work in pictures&quot; carousel.</span>
        </span>
      </label>
    </div>
  );
}

/**
 * The gallery on the shared list pattern. "Add photos" takes many photos at
 * once into one sector (album), each with its description; a row opens a
 * dialog to edit the description, album, home-page setting or photo.
 */
export function GalleryManager({ photos, sectors, canUndo }: { photos: GalleryRow[]; sectors: SectorOption[]; canUndo: boolean }) {
  const addRef = useRef<HTMLDialogElement>(null);
  const editRef = useRef<HTMLDialogElement>(null);
  const [pending, startTransition] = useTransition();

  // Adding
  const [batch, setBatch] = useState<Pending[]>([]);
  const [album, setAlbum] = useState<{ sectorSlug: string | null; showOnHome: boolean }>({ sectorSlug: null, showOnHome: false });
  const [addError, setAddError] = useState<string | null>(null);
  const [dropKey, setDropKey] = useState(0);

  // Editing
  const [editing, setEditing] = useState<{ row: GalleryRow; photo: { src: string; width: number; height: number; mediaId?: number } } | null>(null);
  const [edit, setEdit] = useState({ alt: "", sectorSlug: null as string | null, showOnHome: false });
  const [editError, setEditError] = useState<string | null>(null);

  const [picker, setPicker] = useState<"add" | "replace" | null>(null);

  const addToBatch = (media: MediaRecord) =>
    setBatch((prev) =>
      prev.some((p) => p.mediaId === media.id) || prev.length >= MAX_BATCH
        ? prev
        : [...prev, { mediaId: media.id, src: media.url, width: media.width ?? 0, height: media.height ?? 0, alt: media.alt }],
    );

  const openAdd = () => {
    setBatch([]);
    setAddError(null);
    setDropKey((k) => k + 1);
    addRef.current?.showModal();
  };

  const saveBatch = () => {
    if (batch.some((p) => !p.alt.trim())) {
      setAddError("Describe every photo before adding them.");
      return;
    }
    startTransition(async () => {
      const r = await addGalleryPhotos(
        batch.map((p) => ({ mediaId: p.mediaId, alt: p.alt })),
        album,
      );
      const err = firstError(r);
      if (err) setAddError(err);
      else addRef.current?.close();
    });
  };

  const openEdit = (item: ManagedItem) => {
    const row = photos.find((p) => p.id === item.id);
    if (!row) return;
    setEditing({ row, photo: { src: row.thumb!.src, width: row.width, height: row.height } });
    setEdit({ alt: row.title, sectorSlug: row.sectorSlug, showOnHome: row.showOnHome });
    setEditError(null);
    editRef.current?.showModal();
  };

  const onPicked = (media: MediaRecord) => {
    if (picker === "add") addToBatch(media);
    else if (editing) {
      setEditing({ ...editing, photo: { src: media.url, width: media.width ?? 0, height: media.height ?? 0, mediaId: media.id } });
      if (media.alt) setEdit((e) => ({ ...e, alt: media.alt }));
    }
  };

  const saveEdit = () => {
    if (!editing) return;
    startTransition(async () => {
      const r = await updateGalleryPhoto(editing.row.id, edit, editing.photo.mediaId);
      const err = firstError(r);
      if (err) setEditError(err);
      else editRef.current?.close();
    });
  };

  const missing = batch.filter((p) => !p.alt.trim()).length;
  const smallEdit = editing && editing.photo.width < RECOMMENDED.width;

  return (
    <>
      <ManagedList
        items={photos}
        noun={["photo", "photos"]}
        setVisible={setGalleryPhotoVisible}
        reorder={reorderGallery}
        remove={deleteGalleryPhoto}
        onEdit={openEdit}
        undo={() => undoLastChange("gallery")}
        canUndo={canUndo}
        newButton={
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex min-h-11 items-center gap-2 rounded-md bg-navy px-4 text-sm font-bold text-white hover:bg-navy-deep"
          >
            + Add photos
          </button>
        }
      />

      <MediaPicker
        open={picker !== null}
        onClose={() => setPicker(null)}
        onSelect={onPicked}
        title={picker === "add" ? "Add a photo from the library" : "Replace the gallery photo"}
        recommended={RECOMMENDED}
        where={WHERE}
      />

      {/* Add photos (bulk) */}
      <dialog
        ref={addRef}
        aria-labelledby="gallery-add-title"
        className="m-auto max-h-[92dvh] w-[min(46rem,calc(100vw-1.5rem))] max-w-none overflow-hidden rounded-xl bg-white p-0 backdrop:bg-navy-deep/55"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveBatch();
          }}
          className="flex max-h-[92dvh] flex-col"
        >
          <div className="flex items-start justify-between gap-3 border-b border-line p-5">
            <div className="min-w-0">
              <h2 id="gallery-add-title" className="font-display text-xl font-extrabold text-navy">
                Add photos to the gallery
              </h2>
              <p className="mt-1 text-sm text-muted">
                Choose the sector, drop up to {MAX_BATCH} photos, then describe each one. Best: {RECOMMENDED.shape}, at least {RECOMMENDED.width} pixels wide.
              </p>
            </div>
            <button type="button" onClick={() => addRef.current?.close()} aria-label="Close" className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-navy hover:bg-paper">
              <Icon name="close" size={18} />
            </button>
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">
            <AlbumFields idPrefix="gallery-add" sectors={sectors} sectorSlug={album.sectorSlug} showOnHome={album.showOnHome} onChange={setAlbum} />

            <div className="flex flex-col gap-2">
              <Dropzone key={dropKey} multiple status="pending" hint="Location data is removed from every photo." onUploaded={addToBatch} />
              <button type="button" onClick={() => setPicker("add")} className="inline-flex min-h-11 items-center gap-2 self-start rounded-md px-2 text-sm font-semibold text-navy underline-offset-4 hover:underline">
                <Icon name="image" size={15} />
                Or choose a photo already in the library
              </button>
            </div>

            {batch.length ? (
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-2 text-sm font-semibold text-navy">
                  Describe each photo ({batch.length} ready)
                </legend>
                <ul className="flex flex-col gap-3">
                  {batch.map((p, i) => {
                    const id = `gallery-add-alt-${p.mediaId}`;
                    const bad = !!addError && !p.alt.trim();
                    return (
                      <li key={p.mediaId} className="flex gap-3 rounded-lg border border-line p-3">
                        <div className="relative size-20 shrink-0 overflow-hidden rounded-md bg-paper sm:size-24">
                          <Image src={p.src} alt="" fill sizes="96px" className="object-cover" />
                        </div>
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <label htmlFor={id} className="text-sm font-semibold text-navy">
                            Photo {i + 1} description
                          </label>
                          <textarea
                            id={id}
                            rows={2}
                            value={p.alt}
                            maxLength={MAX_ALT + 20}
                            onChange={(e) => setBatch((prev) => prev.map((x) => (x.mediaId === p.mediaId ? { ...x, alt: e.target.value } : x)))}
                            aria-invalid={bad ? true : undefined}
                            className={fieldClass(bad || p.alt.length > MAX_ALT)}
                          />
                          <div className="flex items-center justify-between gap-2 text-xs text-muted">
                            <span>{p.width < RECOMMENDED.width ? "Smaller than recommended; may look soft." : `${p.width} × ${p.height} pixels`}</span>
                            <span className="flex items-center gap-3">
                              <span className={`tabular-nums ${p.alt.length > MAX_ALT ? "font-semibold text-error" : ""}`}>
                                {p.alt.length}/{MAX_ALT}
                              </span>
                              <button
                                type="button"
                                onClick={() => setBatch((prev) => prev.filter((x) => x.mediaId !== p.mediaId))}
                                className="inline-flex min-h-11 items-center px-1 font-semibold text-error hover:underline"
                              >
                                Remove
                              </button>
                            </span>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4 sm:px-5">
            <p role="status" className={`text-sm ${addError ? "font-medium text-error" : "text-muted"}`}>
              {addError ?? (batch.length ? (missing ? `${missing} still need${missing === 1 ? "s" : ""} a description.` : "All described. Ready to add.") : "No photos yet.")}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => addRef.current?.close()} className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-semibold text-navy hover:border-navy">
                Cancel
              </button>
              <button type="submit" disabled={pending || !batch.length} className="inline-flex min-h-11 items-center rounded-md bg-navy px-5 font-bold text-white hover:bg-navy-deep disabled:cursor-not-allowed disabled:opacity-60">
                {pending ? "Adding…" : batch.length > 1 ? `Add ${batch.length} photos` : "Add to the gallery"}
              </button>
            </div>
          </div>
        </form>
      </dialog>

      {/* Edit one photo */}
      <dialog
        ref={editRef}
        aria-labelledby="gallery-edit-title"
        onClose={() => setEditing(null)}
        className="m-auto max-h-[92dvh] w-[min(36rem,calc(100vw-1.5rem))] max-w-none overflow-y-auto rounded-xl bg-white p-0 backdrop:bg-navy-deep/55"
      >
        {editing ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveEdit();
            }}
            className="flex flex-col gap-4 p-5 sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <h2 id="gallery-edit-title" className="font-display text-xl font-extrabold text-navy">
                Edit gallery photo
              </h2>
              <button type="button" onClick={() => editRef.current?.close()} aria-label="Close" className="inline-flex size-11 items-center justify-center rounded-md text-navy hover:bg-paper">
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="relative aspect-[4/3] max-h-[40vh] overflow-hidden rounded-lg bg-navy">
              <Image src={editing.photo.src} alt="" fill sizes="(min-width: 640px) 34rem, 100vw" className="object-contain" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>{editing.photo.width} × {editing.photo.height} pixels</span>
              <button type="button" onClick={() => setPicker("replace")} className="inline-flex min-h-11 items-center gap-2 rounded-md border border-navy/25 px-3 text-sm font-semibold text-navy hover:border-navy">
                <Icon name="image" size={15} />
                Replace photo
              </button>
            </div>
            {smallEdit ? <p className="rounded-md bg-gold/10 px-3 py-2 text-xs font-medium text-amber-ink">This photo is smaller than recommended, so it may look soft when opened full size.</p> : null}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="gallery-edit-alt" className="text-sm font-semibold text-navy">
                Photo description
              </label>
              <textarea
                id="gallery-edit-alt"
                rows={2}
                value={edit.alt}
                onChange={(e) => setEdit({ ...edit, alt: e.target.value })}
                aria-invalid={editError ? true : undefined}
                aria-describedby="gallery-edit-hint"
                className={fieldClass(!!editError)}
              />
              <div className="flex items-start justify-between gap-3">
                <p id="gallery-edit-hint" className="text-xs text-muted">
                  Describe what the photo shows, for visitors who can&apos;t see it and for search engines.
                </p>
                <p className={`shrink-0 text-xs tabular-nums ${edit.alt.length > MAX_ALT ? "font-semibold text-error" : "text-muted"}`}>
                  {edit.alt.length}/{MAX_ALT}
                </p>
              </div>
            </div>
            <AlbumFields idPrefix="gallery-edit" sectors={sectors} sectorSlug={edit.sectorSlug} showOnHome={edit.showOnHome} onChange={(v) => setEdit({ ...edit, ...v })} />
            {editError ? <p role="alert" className="text-sm font-medium text-error">{editError}</p> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => editRef.current?.close()} className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-semibold text-navy hover:border-navy">
                Cancel
              </button>
              <button type="submit" disabled={pending} className="inline-flex min-h-11 items-center rounded-md bg-navy px-5 font-bold text-white hover:bg-navy-deep disabled:opacity-70">
                {pending ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        ) : null}
      </dialog>
    </>
  );
}
