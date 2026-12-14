/**
 * News story text as structured blocks, never HTML.
 *
 * The admin's formatting toolbar produces these blocks; the public pages
 * render them through components (components/ArticleBody.tsx), so nothing an
 * editor types can add markup or scripts to the site. Links are limited to
 * web, email and phone addresses and pages on this site.
 *
 * Stories saved before the toolbar existed use the older, plain blocks
 * ({ type: "paragraph" | "heading", text }). They stay valid and are read
 * through `normalizeBody`; a story moves to the new shape only when it is
 * saved again from the editor.
 */
import { z } from "zod";

export type Inline = { text: string; bold?: boolean; italic?: boolean; href?: string };

export type BodyBlock =
  | { type: "paragraph"; content: Inline[] }
  | { type: "heading"; level: 2 | 3; text: string }
  | { type: "list"; ordered: boolean; items: Inline[][] };

/** The older plain-text blocks, still found in stories saved before the toolbar */
export type LegacyBlock = { type: "paragraph"; text: string } | { type: "heading"; text: string };

export type StoredBlock = BodyBlock | LegacyBlock;

/** Safe link targets: https/http, email, phone, or a page on this site (/news, /contact#enquiry). */
export const SAFE_HREF = /^(https?:\/\/[^\s<>"']+|mailto:[^\s<>"']+|tel:\+?[0-9 ()-]{3,30}|\/(?!\/)[^\s<>"']*)$/i;

const MAX_TEXT = 4000;

const inlineSchema = z
  .object({
    text: z.string().max(MAX_TEXT),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    href: z
      .string()
      .trim()
      .max(500, "Keep link addresses under 500 characters.")
      .regex(SAFE_HREF, "Links must start with https://, mailto: or tel:, or be a page on this site such as /contact.")
      .optional(),
  })
  .strict();

const inlinesSchema = z
  .array(inlineSchema)
  .max(200)
  .refine((parts) => parts.some((p) => p.text.trim()), "This paragraph is empty.");

const blockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("paragraph"), content: inlinesSchema }).strict(),
  z
    .object({
      type: z.literal("heading"),
      level: z.union([z.literal(2), z.literal(3)]),
      text: z.string().trim().min(1, "This heading is empty.").max(160, "Keep headings under 160 characters."),
    })
    .strict(),
  z.object({ type: z.literal("list"), ordered: z.boolean(), items: z.array(inlinesSchema).min(1).max(100) }).strict(),
]);

export const MAX_BODY_CHARACTERS = 30000;

/** The story text as the editor submits it (new blocks only). */
export const articleBodySchema = z
  .array(blockSchema)
  .min(1, "Write the story.")
  .max(300, "The story has too many paragraphs; split it into two stories.")
  .refine((blocks) => bodyText(blocks).length <= MAX_BODY_CHARACTERS, `Keep the story under ${MAX_BODY_CHARACTERS.toLocaleString("en-GB")} characters.`);

/** Any stored story text: new blocks or the older plain ones. */
export function normalizeBody(blocks: readonly StoredBlock[]): BodyBlock[] {
  return blocks.map((b) => {
    if (b.type === "paragraph" && "text" in b) return { type: "paragraph", content: [{ text: b.text }] };
    if (b.type === "heading" && !("level" in b)) return { type: "heading", level: 2, text: b.text };
    return b as BodyBlock;
  });
}

const inlineText = (parts: Inline[]) => parts.map((p) => p.text).join("");

/** All words of a story as plain text (reading time, search, structured data). */
export function bodyText(blocks: readonly StoredBlock[]): string {
  return normalizeBody(blocks)
    .map((b) => (b.type === "paragraph" ? inlineText(b.content) : b.type === "heading" ? b.text : b.items.map(inlineText).join("\n")))
    .join("\n\n");
}
