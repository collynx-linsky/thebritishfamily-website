"use client";

import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { createNewsStory, deleteNews, setNewsVisible, undoNewsDelete } from "@/lib/admin/actions/content";
import { ManagedList, type ManagedItem } from "./ManagedList";

function NewStoryButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="inline-flex min-h-11 items-center gap-2 rounded-md bg-navy px-4 text-sm font-bold text-white hover:bg-navy-deep disabled:opacity-70">
      {pending ? "Starting…" : "+ New story"}
    </button>
  );
}

/** News stories on the shared list pattern, newest first (no reordering: the date sets the order). */
export function NewsManager({ stories, canUndo }: { stories: ManagedItem[]; canUndo: boolean }) {
  const router = useRouter();
  return (
    <ManagedList
      items={stories}
      noun={["story", "stories"]}
      columns={{ thumb: "Photo", title: "Headline" }}
      setVisible={setNewsVisible}
      remove={deleteNews}
      onEdit={(item) => router.push(`/admin/news/${item.id}`)}
      undo={undoNewsDelete}
      canUndo={canUndo}
      newButton={
        <form action={createNewsStory}>
          <NewStoryButton />
        </form>
      }
    />
  );
}
