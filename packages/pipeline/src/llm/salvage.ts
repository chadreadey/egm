import type { ZodTypeAny } from "zod";

// Reliability rule 4: "Salvage before failing." Truncated array -> recover complete records.
// See docs/03-engineering/reliability.md and ADR-003 (FM-5: structured-output truncation).
//
// salvageJsonArray recovers every COMPLETE top-level object from a truncated JSON array such as:
//   {"decisions":[{"id":"a","include":true},{"id":"b","include":fal
// -> returns [{"id":"a","include":true}] and drops the trailing fragment.
//
// Limits (document these — do not silently over-promise):
//  - Only recovers objects that are members of the named array (`arrayKey`). Scalars, nested
//    arrays-of-arrays, or non-object array members are not handled — this pipeline's batch
//    schemas (screen/classify/synthesize) are always arrays of objects, so that's sufficient.
//  - Finds `arrayKey` via a literal `"<arrayKey>":[` pattern (whitespace-tolerant) using the
//    FIRST match in the text. If the key name recurs nested inside an object's own field names
//    or string values, only the first (outermost, expected) occurrence is used.
//  - Each candidate object is re-parsed with `JSON.parse`, so braces/quotes embedded in string
//    values are handled correctly via string/escape tracking. A candidate that is brace-balanced
//    yet otherwise invalid JSON ends recovery there: only the contiguous prefix is returned, so a
//    caller pairing items with inputs by position (synthesize) never sees indices shift.
//  - Never attempts to complete or guess values for the truncated trailing object; it is always
//    dropped in full.

export function salvageJsonArray(text: string, arrayKey: string): unknown[] {
  const keyPattern = new RegExp(`"${escapeRegExp(arrayKey)}"\\s*:\\s*\\[`);
  const match = keyPattern.exec(text);
  if (!match) return [];

  const results: unknown[] = [];
  let depth = 0;
  let objectStart = -1;
  let inString = false;
  let escaped = false;

  for (let i = match.index + match[0].length; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === "{") {
      if (depth === 0) objectStart = i;
      depth++;
      continue;
    }

    if (ch === "}") {
      depth--;
      if (depth === 0 && objectStart !== -1) {
        const candidate = text.slice(objectStart, i + 1);
        try {
          results.push(JSON.parse(candidate));
        } catch {
          // Brace-balanced but not valid JSON on its own (e.g. corrupted mid-object). Stop rather
          // than skip: everything after it is out of position.
          break;
        }
        objectStart = -1;
      }
      continue;
    }

    if (ch === "]" && depth === 0) {
      // Clean end of the array — nothing more to salvage (this wasn't actually truncated here).
      break;
    }
  }

  return results;
}

export interface ValidatedSalvage {
  /** The contiguous prefix of recovered items that each pass `item` validation. */
  items: unknown[];
  /** Why recovery stopped before the end of the recovered items, when it did. */
  stoppedAt?: { index: number; error: string };
}

/** Salvage that validates (prompt-contracts-v2.md, Phase 1): every recovered item is checked
 * against the per-item schema, and recovery stops at the first one that fails. A salvaged
 * partial is therefore always a prefix of schema-valid records — never an unchecked object
 * reported as success. */
export function salvageValidatedPrefix(text: string, arrayKey: string, item: ZodTypeAny): ValidatedSalvage {
  const recovered = salvageJsonArray(text, arrayKey);
  const items: unknown[] = [];
  for (let i = 0; i < recovered.length; i++) {
    const parsed = item.safeParse(recovered[i]);
    if (!parsed.success) return { items, stoppedAt: { index: i, error: parsed.error.message } };
    items.push(parsed.data);
  }
  return { items };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
