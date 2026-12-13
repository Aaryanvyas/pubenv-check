import type { EnvEntry, ParsedEnvFile } from "./types.js";

const KEY_LINE_RE = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
const COMMENTED_EXAMPLE_RE = /^#\s*(?:optional\s*:?\s*)?([A-Z][A-Z0-9_]{1,})\s*=\s*(.*)$/i;
const IGNORE_DIRECTIVE = "pubenv-ignore";

function stripInlineCommentAndQuotes(raw: string): { value: string; hasIgnore: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { value: "", hasIgnore: false };
  }

  const first = trimmed[0];
  if (first === '"' || first === "'" || first === "`") {
    let escaped = false;
    for (let i = 1; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\" && first === '"') {
        escaped = true;
        continue;
      }
      if (ch === first) {
        const inner = trimmed.slice(1, i);
        const rest = trimmed.slice(i + 1);
        const value = first === '"' ? inner.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\"/g, '"') : inner;
        return {
          value,
          hasIgnore: rest.includes(IGNORE_DIRECTIVE),
        };
      }
    }
    return {
      value: trimmed.slice(1),
      hasIgnore: trimmed.includes(IGNORE_DIRECTIVE),
    };
  }

  const hashIdx = trimmed.search(/\s+#/);
  if (hashIdx !== -1) {
    const comment = trimmed.slice(hashIdx);
    return {
      value: trimmed.slice(0, hashIdx).trim(),
      hasIgnore: comment.includes(IGNORE_DIRECTIVE),
    };
  }

  return { value: trimmed, hasIgnore: false };
}

export function parseEnvContent(content: string, file: string): ParsedEnvFile {
  const lines = content.split(/\r?\n/);
  const entries: EnvEntry[] = [];
  const duplicates: ParsedEnvFile["duplicates"] = [];
  const optionalKeys = new Set<string>();
  const seen = new Map<string, number>();

  let pendingIgnore = false;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      pendingIgnore = false;
      continue;
    }

    if (trimmed.startsWith("#")) {
      if (trimmed.includes(IGNORE_DIRECTIVE)) {
        pendingIgnore = true;
      } else {
        pendingIgnore = false;
        const commentedMatch = COMMENTED_EXAMPLE_RE.exec(trimmed);
        if (commentedMatch) {
          optionalKeys.add(commentedMatch[1]);
        }
      }
      continue;
    }

    const match = KEY_LINE_RE.exec(trimmed);
    if (!match) {
      pendingIgnore = false;
      continue;
    }

    const key = match[1];
    const rawValue = match[2];
    const parsed = stripInlineCommentAndQuotes(rawValue);
    const ignored = pendingIgnore || parsed.hasIgnore;
    pendingIgnore = false;

    const firstLine = seen.get(key);
    if (firstLine !== undefined) {
      duplicates.push({ key, line: lineNum, firstLine, ignored });
    } else {
      seen.set(key, lineNum);
    }

    entries.push({
      key,
      value: parsed.value,
      rawValue: rawValue.trim(),
      line: lineNum,
      file,
      ignored,
    });
  }

  return { file, entries, duplicates, optionalKeys };
}
