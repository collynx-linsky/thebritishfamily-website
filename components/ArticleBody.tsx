import Link from "next/link";
import { normalizeBody, SAFE_HREF, type Inline, type StoredBlock } from "@/lib/content/article-body";

/**
 * A news story's text. Every block and every piece of formatting is a
 * component here, so stored content can never become markup on the page.
 */
export function ArticleBody({ blocks }: { blocks: readonly StoredBlock[] }) {
  const body = normalizeBody(blocks);
  return (
    <div className="mt-12 flex flex-col gap-5 text-lg leading-relaxed text-ink">
      {body.map((block, i) => {
        if (block.type === "heading") {
          return block.level === 2 ? (
            <h2 key={i} data-reveal="up" className="mt-6 flex items-center gap-3 text-2xl font-bold text-navy md:text-[1.75rem]">
              <span aria-hidden="true" className="h-7 w-1 shrink-0 rounded-full bg-gold" />
              {block.text}
            </h2>
          ) : (
            <h3 key={i} data-reveal="up" className="mt-3 text-xl font-bold text-navy">
              {block.text}
            </h3>
          );
        }
        if (block.type === "list") {
          const ListTag = block.ordered ? "ol" : "ul";
          return (
            <ListTag key={i} data-reveal="up" className={`flex flex-col gap-2 pl-6 text-muted marker:text-gold-deep ${block.ordered ? "list-decimal" : "list-disc"}`}>
              {block.items.map((item, j) => (
                <li key={j} className="pl-1">
                  <Inlines parts={item} />
                </li>
              ))}
            </ListTag>
          );
        }
        return (
          <p key={i} data-reveal="up" className={i === 0 ? "text-xl text-ink" : "text-muted"}>
            <Inlines parts={block.content} />
          </p>
        );
      })}
    </div>
  );
}

const linkClass = "font-semibold text-navy underline decoration-gold underline-offset-4 hover:decoration-2";

function Inlines({ parts }: { parts: Inline[] }) {
  return parts.map((part, i) => {
    let node: React.ReactNode = part.text;
    if (part.italic) node = <em>{node}</em>;
    if (part.bold) node = <strong className="font-semibold text-ink">{node}</strong>;
    // Checked again here, so a hand-edited database row cannot add a script link
    if (part.href && SAFE_HREF.test(part.href)) {
      node = part.href.startsWith("/") ? (
        <Link href={part.href} className={linkClass}>
          {node}
        </Link>
      ) : (
        <a href={part.href} className={linkClass} {...(/^https?:/i.test(part.href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
          {node}
        </a>
      );
    }
    return <span key={i}>{node}</span>;
  });
}
