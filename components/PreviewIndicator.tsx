import { cacheLife } from "next/cache";
import { draftMode } from "next/headers";
import { PreviewBanner } from "./PreviewBanner";

/**
 * Shown only in Draft Mode (an admin previewing unsaved changes). Read inside
 * a cached component, as the Next.js docs describe for Cache Components: it
 * renders nothing at build time, so public pages stay static, and re-runs
 * per request only for an admin in Draft Mode. The editor's preview frame
 * hides it (data-preview-indicator). The banner draws after hydration; see
 * PreviewBanner.
 */
export async function PreviewIndicator() {
  "use cache";
  // Without its own lifetime this would get the default 15-minute profile and
  // shorten every public page's cache to match. Its output only changes in
  // Draft Mode, which bypasses the cache anyway.
  cacheLife("max");
  const { isEnabled } = await draftMode();
  if (!isEnabled) return null;
  return <PreviewBanner />;
}
