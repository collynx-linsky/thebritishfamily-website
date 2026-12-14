"use client";

import { useEffect, useRef } from "react";
import { saveNews, undoLastChange } from "@/lib/admin/actions/content";
import { maxLengthAt } from "@/lib/admin/form-data";
import type { NewsStoryValue } from "@/lib/admin/content-store";
import { newsStorySchema } from "@/lib/content/sections";
import { newsCategoryLabels } from "@/lib/content/types";
import { EditorShell } from "./EditorShell";
import { Group, ImageField, Row, SelectField, TextField } from "./fields";
import { RichTextField } from "./RichTextField";
import { SearchPreview } from "./SearchPreview";
import type { EditorProps } from "./types";

const m = (path: string) => maxLengthAt(newsStorySchema, path);

/** "Our new office in Dodoma!" -> "our-new-office-in-dodoma" */
export const slugify = (title: string) =>
  title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");

/**
 * While a story still has its starting address, the address follows the
 * title as it is typed. Once someone edits the address (or the story was
 * saved with a real one), it is left alone.
 */
function SlugFollowsTitle({ enabled }: { enabled: boolean }) {
  const anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = anchor.current?.closest("form");
    const title = form?.elements.namedItem("title");
    const slug = form?.elements.namedItem("slug");
    if (!enabled || !(title instanceof HTMLInputElement) || !(slug instanceof HTMLInputElement)) return;
    let following = true;
    const onTitle = () => {
      if (!following) return;
      const next = slugify(title.value);
      if (!next || next === slug.value) return;
      slug.value = next;
      slug.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const onSlug = (e: Event) => {
      if (e.isTrusted) following = false;
    };
    title.addEventListener("input", onTitle);
    slug.addEventListener("input", onSlug);
    return () => {
      title.removeEventListener("input", onTitle);
      slug.removeEventListener("input", onSlug);
    };
  }, [enabled]);
  return <span ref={anchor} hidden />;
}

export function NewsForm({
  id,
  siteHost,
  companyName,
  values: [story],
  ...state
}: EditorProps<[NewsStoryValue]> & { id: string; siteHost: string; companyName: string }) {
  const isNew = story.slug.startsWith("new-story-");
  return (
    <EditorShell {...state} save={saveNews.bind(null, id)} undo={() => undoLastChange("news", id)} autosaveKey={`news:${id}`}>
      <Group icon="news" title="Content" description="The words visitors read.">
        <TextField name="title" label="Headline" defaultValue={isNew && story.title === "New story" ? "" : story.title} max={m("title")} />
        <TextField
          name="excerpt"
          label="Summary"
          defaultValue={story.excerpt}
          max={m("excerpt")}
          rows={2}
          hint="One or two sentences. Shown on the news cards, under the headline, and in search results."
        />
        <RichTextField
          name="body"
          label="Story"
          initial={story.body}
          hint="Use the toolbar for headings, lists and links. Pasted text arrives without its formatting."
        />
      </Group>

      <Group icon="image" title="Photo" description="Photos are resized automatically.">
        <ImageField
          name="image"
          label="Photo description"
          image={story.image}
          max={m("image.alt")}
          recommended={{ width: 1600, height: 900, shape: "wide (16:9)" }}
          where="At the top of the story and on its news card"
          pickerTitle="Choose a photo for this story"
        />
      </Group>

      <Group icon="tag" title="Where it appears" description="The news category and the story's web address.">
        <Row>
          <SelectField
            name="category"
            label="Category"
            defaultValue={story.category}
            options={Object.entries(newsCategoryLabels).map(([value, label]) => ({ value, label }))}
          />
          <div className="flex min-w-0 flex-col gap-1.5">
            <TextField
              name="slug"
              label="Web address"
              prefix="/news/"
              defaultValue={story.slug}
              max={m("slug")}
              hint="Used in the page address. Made from the headline; lowercase letters, numbers and hyphens only. Changing it later breaks links people have shared."
            />
            <SlugFollowsTitle enabled={isNew} />
          </div>
        </Row>
        <SearchPreview titleField="title" descriptionField="excerpt" path={`/news/${story.slug}`} siteHost={siteHost} titleSuffix={` | ${companyName}`} image={{ src: story.image.src }} />
      </Group>

      <Group icon="calendar" title="Publishing" description="When it is dated, and whether visitors can see it.">
        <Row>
          <TextField name="publishedAt" label="Date" type="date" defaultValue={story.publishedAt} hint="Stories are listed newest first." />
          <SelectField
            name="visible"
            label="On the website"
            defaultValue={story.visible ? "true" : "false"}
            options={[
              { value: "true", label: "Shown to visitors" },
              { value: "false", label: "Hidden (draft)" },
            ]}
            hint="Hidden stories stay here and in the preview, but visitors can't see them."
          />
        </Row>
      </Group>
    </EditorShell>
  );
}
