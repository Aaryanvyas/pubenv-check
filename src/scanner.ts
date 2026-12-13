import fs from "node:fs";
import path from "node:path";
import type { CodeEnvRef } from "./types.js";

const DEFAULT_IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  "coverage",
  ".vercel",
]);

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);

const ENV_ACCESS_RE =
  /\b(?:(process)\.env|(import)\.meta\.env)\s*(?:\.\s*([A-Za-z_][A-Za-z0-9_]*)|\[\s*["']([A-Za-z_][A-Za-z0-9_]*)["']\s*\])/g;

const CLIENT_DIRECTIVE_RE = /^\s*(?:\/\/[^\r\n]*\r?\n|\s*\/\*[\s\S]*?\*\/\s*)*(["'])use client\1\s*;?/;

/**
 * Replaces JS/TS comments and string literals with whitespace of the same length
 * (preserving newlines) so line numbers remain exact without parsing AST dependencies.
 */
function maskCommentsAndStrings(code: string): string {
  const out = code.split("");
  let i = 0;

  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];

    if (ch === "/" && next === "/") {
      out[i] = " ";
      out[i + 1] = " ";
      i += 2;
      while (i < code.length && code[i] !== "\n") {
        if (code[i] !== "\r") out[i] = " ";
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      out[i] = " ";
      out[i + 1] = " ";
      i += 2;
      while (i < code.length && !(code[i] === "*" && code[i + 1] === "/")) {
        if (code[i] !== "\n" && code[i] !== "\r") out[i] = " ";
        i += 1;
      }
      if (i + 1 < code.length) {
        out[i] = " ";
        out[i + 1] = " ";
        i += 2;
      }
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      // Preserve single/double quoted bracket keys inside process.env['KEY'] / ["KEY"]
      const lookbehind = code.slice(Math.max(0, i - 16), i);
      const isBracketEnvKey = /(?:process\.env|meta\.env)\s*\[\s*$/.test(lookbehind);
      if (isBracketEnvKey && (quote === '"' || quote === "'")) {
        i += 1;
        while (i < code.length && code[i] !== quote && code[i] !== "\n") {
          i += 1;
        }
        if (i < code.length) i += 1;
        continue;
      }

      out[i] = " ";
      i += 1;
      let escaped = false;
      while (i < code.length) {
        const curr = code[i];
        if (escaped) {
          if (curr !== "\n" && curr !== "\r") out[i] = " ";
          escaped = false;
          i += 1;
          continue;
        }
        if (curr === "\\") {
          out[i] = " ";
          escaped = true;
          i += 1;
          continue;
        }
        if (quote === "`" && curr === "$" && code[i + 1] === "{") {
          // Leave interpolation expressions unmasked until matching brace
          i += 2;
          let depth = 1;
          while (i < code.length && depth > 0) {
            if (code[i] === "{") depth += 1;
            else if (code[i] === "}") depth -= 1;
            i += 1;
          }
          continue;
        }
        if (curr === quote) {
          out[i] = " ";
          i += 1;
          break;
        }
        if (curr !== "\n" && curr !== "\r") out[i] = " ";
        i += 1;
      }
      continue;
    }

    i += 1;
  }

  return out.join("");
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

export function extractEnvRefsFromSource(code: string, relPath: string): CodeEnvRef[] {
  const isClientModule = CLIENT_DIRECTIVE_RE.test(code);
  const sanitized = maskCommentsAndStrings(code);
  const refs: CodeEnvRef[] = [];

  ENV_ACCESS_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ENV_ACCESS_RE.exec(sanitized)) !== null) {
    const source = match[1] ? "process.env" : "import.meta.env";
    const key = match[3] ?? match[4];
    if (!key) continue;
    refs.push({
      key,
      file: relPath,
      line: lineNumberAt(sanitized, match.index),
      source,
      isClientModule,
    });
  }

  return refs;
}

export function scanDirectoryEnvRefs(
  rootDir: string,
  srcDirs?: string[],
): { refs: CodeEnvRef[]; filesScanned: number } {
  const refs: CodeEnvRef[] = [];
  let filesScanned = 0;

  const visit = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (DEFAULT_IGNORE_DIRS.has(entry.name)) continue;
        visit(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!SOURCE_EXTENSIONS.has(ext)) continue;
        const fullPath = path.join(dir, entry.name);
        const relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");
        filesScanned += 1;
        const content = fs.readFileSync(fullPath, "utf8");
        refs.push(...extractEnvRefsFromSource(content, relPath));
      }
    }
  };

  if (srcDirs && srcDirs.length > 0) {
    for (const rel of srcDirs) {
      const target = path.resolve(rootDir, rel);
      if (fs.existsSync(target)) {
        visit(target);
      }
    }
  } else {
    visit(rootDir);
  }

  return { refs, filesScanned };
}
