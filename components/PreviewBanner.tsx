"use client";

import { useSyncExternalStore } from "react";
import { exitPreview } from "@/lib/actions/exit-preview";

const subscribe = () => () => {};
// true in the browser outside a frame; false on the server and in the frame
const shouldShow = () => window.self === window.top;

/**
 * The Draft Mode banner itself. It draws nothing during server rendering and
 * hydration, then appears once the page is running in the browser. A page
 * that was first built without Draft Mode (for example a story created after
 * the server started) can send HTML without the banner while its data has
 * it; drawing it only after hydration keeps the two in step either way.
 * Inside the editor's preview frame it stays hidden: the editor already says
 * it is a preview.
 */
export function PreviewBanner() {
  const show = useSyncExternalStore(subscribe, shouldShow, () => false);
  if (!show) return null;
  return (
    <aside
      data-preview-indicator
      role="status"
      className="fixed inset-x-3 bottom-3 z-90 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-lg bg-ink px-4 py-3 text-sm text-white shadow-lift sm:inset-x-auto sm:right-4 sm:left-auto"
    >
      <span>
        <strong className="text-gold">Preview.</strong> You are seeing unsaved changes from the admin.
      </span>
      <form action={exitPreview}>
        <button type="submit" className="inline-flex min-h-11 items-center rounded-md bg-white/10 px-4 font-semibold hover:bg-white/20">
          Exit preview
        </button>
      </form>
    </aside>
  );
}
