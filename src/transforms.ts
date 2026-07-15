/** Paste-time text transforms (applied after loading full clipboard content). */

export type TransformId =
  | "none"
  | "plain"
  | "trim"
  | "lower"
  | "upper"
  | "collapse"
  | "json"
  | "oneline";

export const TRANSFORMS: { id: TransformId; label: string; hint?: string }[] = [
  { id: "none", label: "As copied" },
  { id: "plain", label: "Plain text", hint: "Strip tags / formatting" },
  { id: "trim", label: "Trim whitespace" },
  { id: "collapse", label: "Collapse spaces" },
  { id: "oneline", label: "Single line" },
  { id: "lower", label: "lowercase" },
  { id: "upper", label: "UPPERCASE" },
  { id: "json", label: "Pretty JSON" },
];

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'");
}

/** Paste without formatting: strip HTML-ish markup and normalize whitespace characters. */
export function toPlainText(input: string): string {
  let s = input.replace(/\u00a0/g, " ").replace(/[\u200B-\u200D\uFEFF]/g, "");
  // Drop simple tags if it looks like HTML
  if (/<\/?[a-z][\s\S]*>/i.test(s)) {
    s = s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, "");
  }
  s = decodeBasicEntities(s);
  // Soft line-break leftovers from rich paste
  s = s.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  return s;
}

export function applyTransform(input: string, id: TransformId): string {
  switch (id) {
    case "none":
      return input;
    case "plain":
      return toPlainText(input);
    case "trim":
      return input.trim();
    case "lower":
      return input.toLowerCase();
    case "upper":
      return input.toUpperCase();
    case "collapse":
      return input.replace(/[ \t\u00a0]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    case "oneline":
      return toPlainText(input).replace(/\s+/g, " ").trim();
    case "json": {
      try {
        return JSON.stringify(JSON.parse(input.trim()), null, 2);
      } catch {
        return input;
      }
    }
    default:
      return input;
  }
}
