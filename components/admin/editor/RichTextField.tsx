"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { bodyText, normalizeBody, SAFE_HREF, type BodyBlock, type Inline, type StoredBlock } from "@/lib/content/article-body";
import { useFieldError } from "./EditorShell";

/*
 * Long text with a small formatting toolbar, stored as structured blocks.
 *
 * The editable area is a contentEditable element, but what is saved is never
 * its HTML: after every change the area is read back into blocks
 * (paragraphs with bold, italic and links; two heading levels; lists) and
 * those blocks go, as JSON, into a hidden textarea that the form submits.
 * Anything else that finds its way into the area (pasted styling, images,
 * scripts) is simply not read. Pasting always inserts plain text.
 *
 * The textarea is what the editor frame works with (unsaved-changes check,
 * autosave restore, live preview), so it is a real form field; when the
 * frame puts a restored value into it, the area is rebuilt from it.
 */

type Props = {
  name: string;
  label: string;
  hint?: string;
  initial: readonly StoredBlock[];
};

type Active = { bold: boolean; italic: boolean; block: "p" | "h2" | "h3" | "ul" | "ol" | null; link: boolean };

/* ------------------------------------------------------------------
   Reading the editable area back into blocks
   ------------------------------------------------------------------ */

const BLOCK_TAGS = new Set(["P", "DIV", "BLOCKQUOTE", "PRE", "SECTION", "ARTICLE", "HEADER", "FOOTER", "TABLE", "TR", "TD", "TH", "FIGURE", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI"]);
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "IMG", "SVG", "VIDEO", "AUDIO", "IFRAME", "OBJECT", "TEMPLATE", "NOSCRIPT", "BUTTON", "INPUT", "SELECT", "TEXTAREA"]);

type Marks = { bold?: boolean; italic?: boolean; href?: string };

/** Inline content of a node as lines (a <br> or a nested block starts a new line). */
function lines(node: Node, marks: Marks = {}, out: Inline[][] = [[]]): Inline[][] {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent ?? "";
      if (text) out[out.length - 1].push({ text, ...marks });
      continue;
    }
    if (!(child instanceof HTMLElement) || SKIP_TAGS.has(child.tagName)) continue;
    if (child.tagName === "BR") {
      out.push([]);
      continue;
    }
    const next: Marks = { ...marks };
    const tag = child.tagName;
    const weight = child.style.fontWeight;
    if (tag === "B" || tag === "STRONG" || weight === "bold" || Number(weight) >= 600) next.bold = true;
    if (tag === "I" || tag === "EM" || child.style.fontStyle === "italic") next.italic = true;
    if (tag === "A") {
      const href = child.getAttribute("href")?.trim();
      if (href && SAFE_HREF.test(href)) next.href = href;
    }
    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock && out[out.length - 1].length) out.push([]);
    lines(child, next, out);
    if (isBlock) out.push([]);
  }
  return out;
}

const sameMarks = (a: Inline, b: Inline) => !!a.bold === !!b.bold && !!a.italic === !!b.italic && a.href === b.href;

/** Collapse spaces, trim the ends, drop empty parts and join neighbours with the same formatting. */
function tidy(parts: Inline[]): Inline[] {
  const merged: Inline[] = [];
  for (const p of parts) {
    const text = p.text.replace(/[\s ]+/g, " ");
    const last = merged.at(-1);
    if (last && sameMarks(last, p)) last.text += text;
    else merged.push({ text, ...(p.bold ? { bold: true } : {}), ...(p.italic ? { italic: true } : {}), ...(p.href ? { href: p.href } : {}) });
  }
  for (let i = 1; i < merged.length; i++) if (merged[i - 1].text.endsWith(" ") && merged[i].text.startsWith(" ")) merged[i].text = merged[i].text.slice(1);
  if (merged.length) {
    merged[0].text = merged[0].text.trimStart();
    merged[merged.length - 1].text = merged[merged.length - 1].text.trimEnd();
  }
  return merged.filter((p) => p.text);
}

const plain = (node: Node) => (node.textContent ?? "").replace(/[\s ]+/g, " ").trim();

export function readBlocks(root: HTMLElement): BodyBlock[] {
  const blocks: BodyBlock[] = [];
  let loose: Node[] = [];
  const paragraphs = (nodes: Node[]) => {
    const holder = document.createElement("div");
    // Read through a detached copy so nothing in the live area moves
    for (const n of nodes) holder.appendChild(n.cloneNode(true));
    for (const line of lines(holder)) {
      const content = tidy(line);
      if (content.length) blocks.push({ type: "paragraph", content });
    }
  };
  const flush = () => {
    if (loose.length) paragraphs(loose);
    loose = [];
  };
  const walk = (container: Node) => {
    for (const child of Array.from(container.childNodes)) {
      const el = child instanceof HTMLElement ? child : null;
      const tag = el?.tagName ?? "";
      if (el && SKIP_TAGS.has(tag)) continue;
      if (!el || !BLOCK_TAGS.has(tag)) {
        loose.push(child);
        continue;
      }
      flush();
      if (/^H[1-6]$/.test(tag)) {
        const text = plain(el);
        if (text) blocks.push({ type: "heading", level: tag === "H1" || tag === "H2" ? 2 : 3, text });
      } else if (tag === "UL" || tag === "OL") {
        const items: Inline[][] = [];
        for (const li of Array.from(el.querySelectorAll("li"))) {
          const copy = li.cloneNode(true) as HTMLElement;
          copy.querySelectorAll("ul, ol").forEach((nested) => nested.remove());
          const content = tidy(lines(copy).flatMap((line, i) => (i ? [{ text: " " }, ...line] : line)));
          if (content.length) items.push(content);
        }
        if (items.length) blocks.push({ type: "list", ordered: tag === "OL", items });
      } else if (el.querySelector(":scope > ul, :scope > ol, :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6, :scope > p, :scope > div")) {
        // Browsers sometimes put a list or heading inside a paragraph: read its parts in order
        walk(el);
        flush();
      } else {
        paragraphs([el]);
      }
    }
  };
  walk(root);
  flush();
  return blocks;
}

/* ------------------------------------------------------------------
   Building the editable area from blocks (never through innerHTML)
   ------------------------------------------------------------------ */

function appendInlines(parent: HTMLElement, parts: Inline[]) {
  for (const part of parts) {
    let node: Node = document.createTextNode(part.text);
    if (part.italic) {
      const i = document.createElement("i");
      i.appendChild(node);
      node = i;
    }
    if (part.bold) {
      const b = document.createElement("b");
      b.appendChild(node);
      node = b;
    }
    if (part.href) {
      const a = document.createElement("a");
      a.setAttribute("href", part.href);
      a.appendChild(node);
      node = a;
    }
    parent.appendChild(node);
  }
}

function buildArea(root: HTMLElement, blocks: BodyBlock[]) {
  root.replaceChildren();
  for (const block of blocks) {
    if (block.type === "heading") {
      const h = document.createElement(block.level === 2 ? "h2" : "h3");
      h.textContent = block.text;
      root.appendChild(h);
    } else if (block.type === "list") {
      const list = document.createElement(block.ordered ? "ol" : "ul");
      for (const item of block.items) {
        const li = document.createElement("li");
        appendInlines(li, item);
        list.appendChild(li);
      }
      root.appendChild(list);
    } else {
      const p = document.createElement("p");
      appendInlines(p, block.content);
      root.appendChild(p);
    }
  }
  // Always somewhere to type
  if (!root.childNodes.length) {
    const p = document.createElement("p");
    p.appendChild(document.createElement("br"));
    root.appendChild(p);
  }
}

/** What an editor typed into the link box, as a safe address (or null). */
export function toHref(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  let href = v;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v)) href = `mailto:${v}`;
  else if (/^\+?[0-9][0-9 ()-]{5,}$/.test(v)) href = `tel:${v.replace(/[^\d+]/g, "")}`;
  else if (/^www\./i.test(v) || /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(v)) href = `https://${v}`;
  return SAFE_HREF.test(href) ? href : null;
}

/* ------------------------------------------------------------------
   The field
   ------------------------------------------------------------------ */

const NO_ACTIVE: Active = { bold: false, italic: false, block: null, link: false };

export function RichTextField({ name, label, hint, initial }: Props) {
  const id = `f-${name.replace(/[^a-z0-9]+/gi, "-")}`;
  const labelId = useId();
  const areaRef = useRef<HTMLDivElement>(null);
  const dataRef = useRef<HTMLTextAreaElement>(null);
  const savedRange = useRef<Range | null>(null);
  const emitting = useRef(false);
  const linkInputRef = useRef<HTMLInputElement>(null);
  const error = useFieldError(name);
  const [initialJson] = useState(() => JSON.stringify(normalizeBody(initial)));
  const [words, setWords] = useState(() => bodyText(initial).split(/\s+/).filter(Boolean).length);
  const [active, setActive] = useState<Active>(NO_ACTIVE);
  const [linkBox, setLinkBox] = useState<{ value: string; error: string | null } | null>(null);

  // Fill the area once; afterwards it is the browser's (and the toolbar's)
  useEffect(() => {
    if (areaRef.current) buildArea(areaRef.current, JSON.parse(initialJson) as BodyBlock[]);
  }, [initialJson]);

  /** Read the area into blocks and hand them to the form (one input event). */
  const emit = useCallback(() => {
    const area = areaRef.current;
    const data = dataRef.current;
    if (!area || !data) return;
    const blocks = readBlocks(area);
    const json = JSON.stringify(blocks);
    setWords(bodyText(blocks).split(/\s+/).filter(Boolean).length);
    if (data.value === json) return;
    data.value = json;
    emitting.current = true;
    data.dispatchEvent(new Event("input", { bubbles: true }));
    emitting.current = false;
  }, []);

  // A value put into the textarea from outside (restored unsaved changes): rebuild the area
  useEffect(() => {
    const data = dataRef.current;
    if (!data) return;
    const onInput = () => {
      if (emitting.current || !areaRef.current) return;
      try {
        const blocks = normalizeBody(JSON.parse(data.value) as StoredBlock[]);
        buildArea(areaRef.current, blocks);
        setWords(bodyText(blocks).split(/\s+/).filter(Boolean).length);
      } catch {
        // Not readable: keep what is on screen
      }
    };
    data.addEventListener("input", onInput);
    return () => data.removeEventListener("input", onInput);
  }, []);

  // Toolbar state follows the cursor
  useEffect(() => {
    const update = () => {
      const area = areaRef.current;
      const sel = document.getSelection();
      if (!area || !sel?.rangeCount || !area.contains(sel.anchorNode)) return;
      let el: Node | null = sel.anchorNode;
      let block: Active["block"] = null;
      let link = false;
      while (el && el !== area) {
        if (el instanceof HTMLElement) {
          const t = el.tagName;
          if (t === "A") link = true;
          if (!block && (t === "H1" || t === "H2")) block = "h2";
          else if (!block && /^H[3-6]$/.test(t)) block = "h3";
          else if (t === "UL") block = "ul";
          else if (t === "OL") block = "ol";
          else if (!block && (t === "P" || t === "DIV")) block = "p";
        }
        el = el.parentNode;
      }
      setActive({ bold: document.queryCommandState("bold"), italic: document.queryCommandState("italic"), block: block ?? "p", link });
    };
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, []);

  const run = (command: string, value?: string) => {
    areaRef.current?.focus();
    document.execCommand(command, false, value);
    emit();
  };

  /** The top-level block holding the cursor (a loose line of text is first wrapped in a paragraph). */
  const currentBlock = (): HTMLElement | null => {
    const area = areaRef.current;
    const sel = document.getSelection();
    if (!area || !sel?.rangeCount || !sel.anchorNode || !area.contains(sel.anchorNode) || sel.anchorNode === area) return null;
    let node: Node = sel.anchorNode;
    while (node.parentNode && node.parentNode !== area) node = node.parentNode;
    if (node instanceof HTMLElement) return node;
    const p = document.createElement("p");
    node.parentNode?.insertBefore(p, node);
    p.appendChild(node);
    return p;
  };

  const caretAtEnd = (el: Node) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = document.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  };

  const moveChildren = (from: Node, to: HTMLElement) => {
    while (from.firstChild) to.appendChild(from.firstChild);
    if (!to.textContent?.trim() && !to.querySelector("br")) to.appendChild(document.createElement("br"));
    return to;
  };

  /**
   * Lists are changed directly rather than with the browser's list command,
   * which in Chrome can lose the current line or nest the list inside a
   * paragraph. Same list type again turns the list back into paragraphs.
   */
  const toggleList = (ordered: boolean) => {
    areaRef.current?.focus();
    const block = currentBlock();
    if (!block) return;
    const tag = ordered ? "OL" : "UL";
    const sel = document.getSelection();
    const li = (sel?.anchorNode instanceof HTMLElement ? sel.anchorNode : sel?.anchorNode?.parentElement)?.closest("li");
    if (block.tagName === "UL" || block.tagName === "OL") {
      if (block.tagName === tag) {
        const paragraphs = Array.from(block.children).map((item) => moveChildren(item, document.createElement("p")));
        const target = paragraphs[Array.from(block.children).indexOf(li as Element)] ?? paragraphs.at(-1);
        block.replaceWith(...paragraphs);
        if (target) caretAtEnd(target);
      } else {
        const list = moveChildren(block, document.createElement(tag.toLowerCase()));
        block.replaceWith(list);
        caretAtEnd(li ?? list);
      }
    } else {
      const item = moveChildren(block, document.createElement("li"));
      const prev = block.previousElementSibling;
      if (prev?.tagName === tag) {
        prev.appendChild(item);
        block.remove();
      } else {
        const list = document.createElement(tag.toLowerCase());
        list.appendChild(item);
        block.replaceWith(list);
      }
      caretAtEnd(item);
    }
    emit();
  };

  /** Leave a list before turning the line into a heading or paragraph. */
  const leaveList = () => {
    if (active.block === "ul" || active.block === "ol") toggleList(active.block === "ol");
  };

  const setBlock = (tag: "p" | "h2" | "h3") => {
    const wasSame = active.block === tag;
    leaveList();
    run("formatBlock", wasSame && tag !== "p" ? "<p>" : `<${tag}>`);
  };

  const openLink = () => {
    const sel = document.getSelection();
    if (!sel?.rangeCount || !areaRef.current?.contains(sel.anchorNode)) {
      areaRef.current?.focus();
      return;
    }
    savedRange.current = sel.getRangeAt(0).cloneRange();
    const anchor = (sel.anchorNode instanceof HTMLElement ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest("a");
    setLinkBox({ value: anchor?.getAttribute("href") ?? "", error: null });
    setTimeout(() => linkInputRef.current?.focus(), 0);
  };

  const restoreSelection = () => {
    const sel = document.getSelection();
    areaRef.current?.focus();
    if (sel && savedRange.current) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
  };

  const applyLink = () => {
    if (!linkBox) return;
    const href = toHref(linkBox.value);
    if (!href) {
      setLinkBox({ ...linkBox, error: "Enter a web address (https://…), an email address, a phone number, or a page on this site such as /contact." });
      return;
    }
    restoreSelection();
    const sel = document.getSelection();
    if (sel?.isCollapsed) {
      // Nothing selected: insert the address itself as the link text
      document.execCommand("insertText", false, linkBox.value.trim());
      const range = sel.getRangeAt(0);
      range.setStart(range.endContainer, Math.max(0, range.endOffset - linkBox.value.trim().length));
      sel.removeAllRanges();
      sel.addRange(range);
    }
    run("createLink", href);
    document.getSelection()?.collapseToEnd();
    setLinkBox(null);
  };

  const removeLink = () => {
    restoreSelection();
    run("unlink");
    setLinkBox(null);
  };

  const clearFormatting = () => {
    leaveList();
    run("removeFormat");
    run("unlink");
    run("formatBlock", "<p>");
  };

  const button = (key: string, text: React.ReactNode, title: string, onClick: () => void, pressed?: boolean, extra = "") => (
    <button
      key={key}
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2.5 text-sm font-semibold transition-colors ${
        pressed ? "bg-navy text-white" : "text-navy hover:bg-paper"
      } ${extra}`}
    >
      {text}
    </button>
  );

  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span id={labelId} className="text-sm font-semibold text-navy">
        {label}
      </span>
      <div className={`overflow-hidden rounded-sm border bg-white focus-within:border-navy ${error ? "border-error" : "border-line"}`}>
        <div role="toolbar" aria-label="Text formatting" aria-controls={id} className="flex flex-wrap items-center gap-0.5 border-b border-line bg-paper/50 p-1">
          {button("bold", <b>B</b>, "Bold (Ctrl B)", () => run("bold"), active.bold)}
          {button("italic", <i className="font-serif">I</i>, "Italic (Ctrl I)", () => run("italic"), active.italic)}
          <span aria-hidden="true" className="mx-1 h-6 w-px bg-line" />
          {button("h2", "H2", "Heading", () => setBlock("h2"), active.block === "h2")}
          {button("h3", "H3", "Smaller heading", () => setBlock("h3"), active.block === "h3")}
          {button("p", "¶", "Normal paragraph", () => setBlock("p"), active.block === "p")}
          <span aria-hidden="true" className="mx-1 h-6 w-px bg-line" />
          {button("ul", "• List", "Bulleted list", () => toggleList(false), active.block === "ul")}
          {button("ol", "1. List", "Numbered list", () => toggleList(true), active.block === "ol")}
          <span aria-hidden="true" className="mx-1 h-6 w-px bg-line" />
          {button("link", "Link", active.link ? "Edit link" : "Add a link", openLink, active.link)}
          {button("clear", "Clear", "Clear formatting", clearFormatting)}
        </div>

        {linkBox ? (
          <div className="flex flex-col gap-2 border-b border-line bg-mist/60 p-3">
            <label htmlFor={`${id}-link`} className="text-sm font-semibold text-navy">
              Link address
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                ref={linkInputRef}
                id={`${id}-link`}
                type="text"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={linkBox.value}
                placeholder="https://… , name@example.com, +255… or /contact"
                aria-invalid={linkBox.error ? true : undefined}
                aria-describedby={linkBox.error ? `${id}-link-error` : undefined}
                onChange={(e) => setLinkBox({ value: e.target.value, error: null })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    applyLink();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setLinkBox(null);
                    restoreSelection();
                  }
                }}
                className={`min-h-11 min-w-0 flex-1 basis-56 rounded-sm border bg-white px-3 text-base focus:border-navy focus:outline-none ${linkBox.error ? "border-error" : "border-line"}`}
              />
              <button type="button" onClick={applyLink} className="inline-flex min-h-11 items-center rounded-md bg-navy px-4 text-sm font-bold text-white hover:bg-navy-deep">
                Apply
              </button>
              {active.link ? (
                <button type="button" onClick={removeLink} className="inline-flex min-h-11 items-center rounded-md border border-line bg-white px-4 text-sm font-semibold text-navy hover:border-navy">
                  Remove link
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setLinkBox(null);
                  restoreSelection();
                }}
                className="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-semibold text-muted hover:text-navy"
              >
                Cancel
              </button>
            </div>
            {linkBox.error ? (
              <p id={`${id}-link-error`} className="text-sm font-medium text-error">
                {linkBox.error}
              </p>
            ) : null}
          </div>
        ) : null}

        <div
          ref={areaRef}
          id={id}
          role="textbox"
          aria-multiline="true"
          aria-labelledby={labelId}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          contentEditable
          suppressContentEditableWarning
          spellCheck
          onFocus={() => document.execCommand("defaultParagraphSeparator", false, "p")}
          onInput={emit}
          onBlur={emit}
          onPaste={(e) => {
            // Plain text only: formatting from Word or web pages never comes in
            e.preventDefault();
            const text = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
            document.execCommand("insertText", false, text);
            emit();
          }}
          onDrop={(e) => e.preventDefault()}
          className="min-h-72 max-w-none px-4 py-3 text-base leading-relaxed text-ink focus:outline-none [&_a]:font-semibold [&_a]:text-navy [&_a]:underline [&_h2]:mt-5 [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-navy [&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:text-lg [&_h3]:font-bold [&_h3]:text-navy [&_li]:my-1 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-3 [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6"
        />
      </div>
      <textarea ref={dataRef} name={name} defaultValue={initialJson} hidden aria-hidden="true" tabIndex={-1} />
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          {error ? (
            <p id={`${id}-error`} className="text-sm font-medium [overflow-wrap:anywhere] text-error">
              {error}
            </p>
          ) : null}
          {hint ? (
            <p id={`${id}-hint`} className="text-xs [overflow-wrap:anywhere] text-muted">
              {hint}
            </p>
          ) : null}
        </div>
        <p className="shrink-0 text-xs text-muted tabular-nums">
          {words} {words === 1 ? "word" : "words"} · about {Math.max(1, Math.round(words / 200))} min read
        </p>
      </div>
    </div>
  );
}
