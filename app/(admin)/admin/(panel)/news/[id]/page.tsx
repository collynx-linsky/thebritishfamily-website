import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { EditorWorkspace } from "@/components/admin/editor/EditorWorkspace";
import { NewsForm } from "@/components/admin/editor/NewsForm";
import { PageSkeleton } from "@/components/admin/PageSkeleton";
import { listVersions, loadEditor, UnknownItemError, type EntityRef } from "@/lib/admin/content-store";
import { verifySession } from "@/lib/auth/dal";
import { getCompany } from "@/lib/content/site-content";
import { siteUrl } from "@/lib/seo";

export const metadata: Metadata = { title: "Edit story" };

export default function NewsEditorPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NewsEditorContent params={params} />
    </Suspense>
  );
}

async function NewsEditorContent({ params }: { params: Promise<{ id: string }> }) {
  await verifySession();
  const { id } = await params;
  const refs: EntityRef[] = [{ type: "news_article", id }];
  const loaded = await Promise.all([loadEditor([{ type: "news_article", id }]), listVersions(refs), getCompany()]).catch((e) => {
    if (e instanceof UnknownItemError) notFound();
    throw e;
  });
  const [editor, versions, company] = loaded;
  const story = editor.values[0];
  return (
    <main id="main" tabIndex={-1} className="outline-none">
      <EditorWorkspace
        form="news"
        slug={id}
        crumbs={[
          { label: "Dashboard", href: "/admin" },
          { label: "News", href: "/admin/news" },
        ]}
        title={story.title}
        help={
          story.visible
            ? "Type on the left and watch the story change on the right; nothing goes live until you save."
            : "This story is hidden from visitors. Write it, check the preview, then set it to “Shown to visitors” and save."
        }
        viewHref={`/news/${story.slug}`}
        previewPath={`/news/${story.slug}`}
        versions={versions}
      >
        <NewsForm id={id} values={editor.values} version={editor.version} canUndo={editor.canUndo} isOriginal siteHost={siteUrl} companyName={company.name} />
      </EditorWorkspace>
    </main>
  );
}
