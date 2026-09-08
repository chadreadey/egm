// Minimal, dependency-free XML text helpers for parsing NCBI efetch (abstract) responses.
//
// LIMITS (documented per task instructions — regex over the known efetch structure):
//  - Not a general XML parser. Assumes well-formed PubMed efetch XML and does not handle
//    arbitrary nesting, CDATA sections, processing instructions, or namespaces.
//  - `extractTag` returns the FIRST match of a tag at any depth within the given fragment;
//    it cannot distinguish two sibling tags with the same name at different nesting levels.
//    Callers must pre-slice to the relevant sub-fragment (e.g. isolate <Article> before
//    pulling <ArticleTitle>) to avoid cross-matching.
//  - Only handles the small set of XML entities PubMed actually emits (&amp; &lt; &gt; &quot; &apos;
//    and numeric &#NN; / &#xHH; references) — not a full entity table.
//  - Self-closing tags and attributes-only tags are not specially handled beyond attribute
//    extraction via `extractAttr`.

export function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

/** Returns the inner text of the first `<tagName ...>...</tagName>` found, or undefined. */
export function extractTag(xml: string, tagName: string): string | undefined {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, "i");
  const match = re.exec(xml);
  return match?.[1] !== undefined ? decodeXmlEntities(stripInnerTags(match[1])).trim() : undefined;
}

/** Returns ALL top-level occurrences (non-overlapping) of `<tagName ...>...</tagName>` including their attributes. */
export function extractAllTagBlocks(xml: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>[\\s\\S]*?</${tagName}>`, "gi");
  return xml.match(re) ?? [];
}

/** Returns the value of an attribute on the opening tag of the first `<tagName ...>` found. */
export function extractAttr(xmlBlock: string, tagName: string, attrName: string): string | undefined {
  const openTagRe = new RegExp(`<${tagName}\\s[^>]*>`, "i");
  const openTag = openTagRe.exec(xmlBlock)?.[0];
  if (!openTag) return undefined;
  const attrRe = new RegExp(`${attrName}="([^"]*)"`, "i");
  return attrRe.exec(openTag)?.[1];
}

/** Strips any nested tags out of an inner-text fragment, leaving concatenated text content. */
function stripInnerTags(fragment: string): string {
  return fragment.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}
