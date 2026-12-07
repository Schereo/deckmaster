import { defaultTreeAdapter, html as parse5Html, parseFragment, serialize } from "parse5";
import type { DefaultTreeAdapterMap } from "parse5";
import type { FullDeckPayload, SlideWithHtml } from "./schema.js";

/**
 * Share version of a deck: the same deck without content marked as private,
 * for links and files that leave the room. The live deck stays unchanged.
 *
 * Slide HTML marks content with three attributes:
 * - `data-private`: the element and everything inside it is removed. A slide
 *   whose content is removed entirely is left out.
 * - `data-share-only`: the element is hidden in the normal deck and shown in
 *   the share version, e.g. a neutral caption in place of a name.
 * - `data-share-src="assets/x.png"`: replaces `src` in the share version,
 *   e.g. a screenshot with faces and names blurred.
 *
 * The share version also drops the author, speaker notes, review comments
 * and HTML comments, and serves only the assets it uses.
 *
 * Slides are parsed with parse5, which follows the HTML standard, exactly as
 * the client builds them: as a fragment inside a <section>, without scripts.
 * Private elements are removed from that tree and the tree is serialized, so
 * the output contains nothing the browser would have put inside them.
 */

export type DeckVariant = "full" | "share";

type Node = DefaultTreeAdapterMap["node"];
type ParentNode = DefaultTreeAdapterMap["parentNode"];
type Element = DefaultTreeAdapterMap["element"];
type Template = DefaultTreeAdapterMap["template"];

const MARKERS = ["data-private", "data-share-only", "data-share-src"];

/** Parses slide HTML the way the client renders it (see buildSlideMarkup). */
function parseSlide(html: string): DefaultTreeAdapterMap["documentFragment"] {
  const context = defaultTreeAdapter.createElement("section", parse5Html.NS.HTML, []);
  return parseFragment(context, html, { scriptingEnabled: false });
}

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

function attr(element: Element, name: string): string | undefined {
  return element.attrs.find((a) => a.name === name)?.value;
}

function removeAttr(element: Element, name: string): void {
  element.attrs = element.attrs.filter((a) => a.name !== name);
}

function childrenOf(parent: ParentNode): Node[] {
  const nodes = [...parent.childNodes];
  if (isElement(parent as Node) && (parent as Element).tagName === "template") {
    nodes.push(...defaultTreeAdapter.getTemplateContent(parent as Template).childNodes);
  }
  return nodes;
}

function hasMarker(parent: ParentNode): boolean {
  for (const node of childrenOf(parent)) {
    if (!isElement(node)) continue;
    if (node.attrs.some((a) => MARKERS.includes(a.name))) return true;
    const srcdoc = attr(node, "srcdoc");
    if (srcdoc !== undefined && hasShareMarkers(srcdoc)) return true;
    if (hasMarker(node)) return true;
  }
  return false;
}

function redactTree(parent: ParentNode): void {
  for (const node of childrenOf(parent)) {
    // HTML comments can hold drafts or notes; they never reach the share version.
    if (node.nodeName === "#comment") {
      defaultTreeAdapter.detachNode(node);
      continue;
    }
    if (!isElement(node)) continue;
    const srcdoc = attr(node, "srcdoc");
    if (attr(node, "data-private") !== undefined || (srcdoc !== undefined && hasShareMarkers(srcdoc))) {
      defaultTreeAdapter.detachNode(node);
      continue;
    }
    removeAttr(node, "data-share-only");
    const shareSrc = attr(node, "data-share-src");
    if (shareSrc !== undefined) {
      removeAttr(node, "data-share-src");
      const src = node.attrs.find((a) => a.name === "src");
      if (src) src.value = shareSrc;
      else node.attrs.push({ name: "src", value: shareSrc });
    }
    redactTree(node);
  }
}

// How <noscript> parses depends on whether scripts run: as text in the
// standalone export, as markup in the app. Content after it could sit inside
// a private element in one and outside it in the other, so it is cut off.
const NOSCRIPT = /<noscript/i;

/** Returns slide HTML for the share version. */
export function redactSlideHtml(html: string): string {
  const cut = html.search(NOSCRIPT);
  const fragment = parseSlide(cut >= 0 ? html.slice(0, cut) : html);
  redactTree(fragment);
  return serialize(fragment);
}

/** True when nothing but whitespace is left, so the slide is dropped from the share version. */
export function isBlankSlideHtml(html: string): boolean {
  return html.replace(/<!--[\s\S]*?-->/g, "").trim() === "";
}

/** True when slide HTML uses any share marker, judged on the parsed slide. */
export function hasShareMarkers(html: string): boolean {
  return hasMarker(parseSlide(html));
}

/** Slides of the share version: redacted, without notes, blank slides left out. */
export function shareVariantSlides<T extends Pick<SlideWithHtml, "html" | "notes">>(slides: T[]): T[] {
  const kept: T[] = [];
  for (const slide of slides) {
    const html = redactSlideHtml(slide.html);
    if (isBlankSlideHtml(html)) continue;
    kept.push({ ...slide, html, notes: "" });
  }
  return kept;
}

/** The share version of a full deck payload. */
export function toShareVariant(deck: FullDeckPayload): FullDeckPayload {
  const slides = shareVariantSlides(deck.slides);
  const keptIds = new Set(slides.map((slide) => slide.id));
  return {
    ...deck,
    manifest: {
      ...deck.manifest,
      author: "",
      shareToken: undefined,
      slides: deck.manifest.slides
        .filter((slide) => keptIds.has(slide.id))
        .map((slide) => ({ ...slide, notes: "" })),
    },
    slides,
    comments: [],
  };
}

const ASSET_REFERENCE_PATTERN = /(?:^|[^a-zA-Z0-9._-])assets\/([a-zA-Z0-9][a-zA-Z0-9._-]*)/g;

/** Asset filenames referenced as `assets/<file>` in the given HTML or CSS. */
export function collectAssetReferences(texts: string[]): Set<string> {
  const refs = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(ASSET_REFERENCE_PATTERN)) refs.add(match[1]);
  }
  return refs;
}

/**
 * Assets the share version uses. Viewers get only these: anything else, such
 * as an original screenshot behind a blurred copy or an asset no slide uses
 * any more, could otherwise be fetched by anyone who guesses its name.
 */
export function shareVariantAssets(
  deck: Pick<FullDeckPayload, "slides" | "deckCss"> & { manifest: Pick<FullDeckPayload["manifest"], "tokens"> },
): Set<string> {
  return collectAssetReferences([
    deck.deckCss,
    ...Object.values(deck.manifest.tokens),
    ...shareVariantSlides(deck.slides).map((slide) => slide.html),
  ]);
}
