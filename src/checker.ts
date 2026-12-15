import fs from "node:fs";
import path from "node:path";
import { parseEnvContent } from "./parser.js";
import { scanDirectoryEnvRefs } from "./scanner.js";
import type { CheckOptions, CheckReport, Finding, ParsedEnvFile, PubenvConfig, RuleId } from "./types.js";

export const DEFAULT_PUBLIC_PREFIXES = [
  "NEXT_PUBLIC_",
  "VITE_",
  "REACT_APP_",
  "EXPO_PUBLIC_",
  "NUXT_PUBLIC_",
  "PUBLIC_",
];

const SENSITIVE_NAME_PATTERNS = [
  /(?:^|_)(?:SECRET|PRIVATE|PASSWORD|PASSWD|MASTER_KEY|SIGNING_KEY|WEBHOOK_SECRET|SERVICE_ROLE|CLIENT_SECRET|API_SECRET|JWT_SECRET|AUTH_SECRET|SESSION_SECRET)(?:$|_)/i,
  /(?:^|_)(?:AUTH_TOKEN|ACCESS_TOKEN|REFRESH_TOKEN|API_TOKEN|PRIVATE_KEY|RSA_KEY)(?:$|_)/i,
  /(?:^|_)(?:DATABASE_URL|DB_URL|DB_PASSWORD|MONGO_URI|MONGODB_URI|REDIS_URL|POSTGRES_URL|MYSQL_URL|CONNECTION_STRING)(?:$|_)/i,
  /(?:^|_)(?:AWS_SECRET_ACCESS_KEY|STRIPE_SECRET_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|SUPABASE_SERVICE_ROLE_KEY)(?:$|_)/i,
];

const SENSITIVE_VALUE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "Stripe secret key", regex: /^sk_(?:live|test)_[A-Za-z0-9]{10,}/ },
  { label: "OpenAI / Anthropic key", regex: /^sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}/ },
  { label: "GitHub token", regex: /^(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{16,}|^github_pat_[A-Za-z0-9_]{20,}/ },
  { label: "Slack token", regex: /^xox[baprs]-[A-Za-z0-9-]{10,}/ },
  { label: "AWS access key ID", regex: /^AKIA[0-9A-Z]{16}/ },
  { label: "Private PEM key", regex: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/ },
  { label: "Database URI with credentials", regex: /^(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql|redis):\/\/[^:\s]+:[^@\s]+@/i },
];

const BUILTIN_ENV_VARS = new Set([
  "NODE_ENV",
  "CI",
  "PORT",
  "HOST",
  "HOSTNAME",
  "PWD",
  "HOME",
  "PATH",
  "TZ",
  "DEBUG",
  "VERCEL",
  "VERCEL_ENV",
  "VERCEL_URL",
  "NEXT_RUNTIME",
  "DEV",
  "PROD",
  "SSR",
  "MODE",
  "BASE_URL",
  "vitest",
]);

export function loadConfig(rootDir: string): PubenvConfig {
  const rcPath = path.join(rootDir, ".pubenvrc.json");
  if (!fs.existsSync(rcPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(rcPath, "utf8")) as PubenvConfig;
  } catch (err) {
    throw new Error(`Invalid .pubenvrc.json: ${(err as Error).message}`);
  }
}

export function discoverEnvFiles(rootDir: string, config: PubenvConfig): {
  exampleFile: string | null;
  envFiles: string[];
} {
  if (config.envFiles || config.exampleFile) {
    const exampleFile = config.exampleFile && fs.existsSync(path.join(rootDir, config.exampleFile))
      ? config.exampleFile
      : null;
    const envFiles = (config.envFiles ?? []).filter((f) => fs.existsSync(path.join(rootDir, f)));
    return { exampleFile, envFiles };
  }

  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  const envFiles: string[] = [];
  let exampleFile: string | null = null;

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name === ".env.example" || entry.name === ".env.template" || entry.name === ".env.sample") {
      if (exampleFile === null || entry.name === ".env.example") {
        exampleFile = entry.name;
      }
      continue;
    }
    if (entry.name === ".env" || /^\.env\.[A-Za-z0-9_.-]+$/.test(entry.name)) {
      envFiles.push(entry.name);
    }
  }

  return { exampleFile, envFiles: envFiles.sort() };
}

function isPublicVarName(key: string, publicPrefixes: string[]): boolean {
  return publicPrefixes.some((prefix) => key.startsWith(prefix));
}

function matchesSensitiveName(key: string): boolean {
  return SENSITIVE_NAME_PATTERNS.some((pattern) => pattern.test(key));
}

function matchesSensitiveValue(value: string): string | null {
  for (const item of SENSITIVE_VALUE_PATTERNS) {
    if (item.regex.test(value)) {
      return item.label;
    }
  }
  return null;
}

export function runCheck(options: CheckOptions): CheckReport {
  const rootDir = path.resolve(options.rootDir);
  const config = loadConfig(rootDir);
  const publicPrefixes = config.publicPrefixes?.length ? config.publicPrefixes : DEFAULT_PUBLIC_PREFIXES;
  const ignoredKeys = new Set(config.ignoreKeys ?? []);
  const ignoredRules = new Set<RuleId>(config.ignoreRules ?? []);

  const { exampleFile, envFiles } = discoverEnvFiles(rootDir, config);
  const parsedExample: ParsedEnvFile | null = exampleFile
    ? parseEnvContent(fs.readFileSync(path.join(rootDir, exampleFile), "utf8"), exampleFile)
    : null;

  const parsedEnvFiles: ParsedEnvFile[] = envFiles.map((file) =>
    parseEnvContent(fs.readFileSync(path.join(rootDir, file), "utf8"), file),
  );

  const findings: Finding[] = [];
  const pushFinding = (f: Finding) => {
    if (ignoredKeys.has(f.key) || ignoredRules.has(f.ruleId)) return;
    findings.push(f);
  };

  const allParsedEnv = parsedExample ? [parsedExample, ...parsedEnvFiles] : parsedEnvFiles;

  for (const parsed of allParsedEnv) {
    for (const dup of parsed.duplicates) {
      if (dup.ignored) continue;
      pushFinding({
        ruleId: "DUPLICATE_KEY",
        severity: options.strict ? "error" : "warning",
        file: parsed.file,
        line: dup.line,
        key: dup.key,
        message: `Duplicate key '${dup.key}' (first defined on line ${dup.firstLine}).`,
        hint: "Remove or rename one of the duplicate definitions to avoid silent overrides.",
      });
    }

    for (const entry of parsed.entries) {
      if (entry.ignored) continue;
      if (!isPublicVarName(entry.key, publicPrefixes)) continue;

      if (matchesSensitiveName(entry.key)) {
        pushFinding({
          ruleId: "CLIENT_SECRET_LEAK",
          severity: "error",
          file: entry.file,
          line: entry.line,
          key: entry.key,
          message: `Public-prefixed variable '${entry.key}' appears to hold a secret or private credential.`,
          hint: "Remove the public prefix so bundlers do not inline this value into client-side JavaScript.",
        });
      }

      const secretMatch = entry.value ? matchesSensitiveValue(entry.value) : null;
      if (secretMatch) {
        pushFinding({
          ruleId: "CLIENT_SECRET_VALUE",
          severity: "error",
          file: entry.file,
          line: entry.line,
          key: entry.key,
          message: `Public variable '${entry.key}' contains a value matching a ${secretMatch}.`,
          hint: "Move sensitive credentials to server-only env vars and rotate the exposed token if committed.",
        });
      }
    }
  }

  // Parity checks between .env.example and .env / .env.local
  if (parsedExample) {
    const exampleKeys = new Set(parsedExample.entries.map((e) => e.key));
    const optionalKeys = parsedExample.optionalKeys;

    const primaryEnvCandidates = parsedEnvFiles.filter((p) => p.file === ".env" || p.file === ".env.local");
    const hasPrimaryEnv = primaryEnvCandidates.length > 0;

    if (options.requireEnv && !hasPrimaryEnv) {
      for (const entry of parsedExample.entries) {
        pushFinding({
          ruleId: "MISSING_IN_ENV",
          severity: "error",
          file: parsedExample.file,
          line: entry.line,
          key: entry.key,
          message: `Required key '${entry.key}' has no .env or .env.local file present (--require-env).`,
          hint: `Copy ${parsedExample.file} to .env and populate required values.`,
        });
      }
    }

    if (hasPrimaryEnv) {
      const combinedKeys = new Set<string>();
      for (const p of primaryEnvCandidates) {
        for (const e of p.entries) combinedKeys.add(e.key);
      }

      for (const entry of parsedExample.entries) {
        if (entry.ignored || optionalKeys.has(entry.key)) continue;
        if (!combinedKeys.has(entry.key)) {
          pushFinding({
            ruleId: "MISSING_IN_ENV",
            severity: options.strict ? "error" : "warning",
            file: parsedExample.file,
            line: entry.line,
            key: entry.key,
            message: `Key '${entry.key}' in ${parsedExample.file} is missing from .env / .env.local.`,
            hint: `Add '${entry.key}' to .env or mark it commented (# ${entry.key}=) in ${parsedExample.file} if optional.`,
          });
        }
      }

      const exampleEntries = new Map(parsedExample.entries.map((e) => [e.key, e]));
      for (const parsed of primaryEnvCandidates) {
        const lastEntries = new Map<string, (typeof parsed.entries)[number]>();
        for (const entry of parsed.entries) lastEntries.set(entry.key, entry);
        for (const entry of lastEntries.values()) {
          if (entry.ignored) continue;
          const exampleEntry = exampleEntries.get(entry.key);
          if (
            exampleEntry &&
            !exampleEntry.ignored &&
            !optionalKeys.has(entry.key) &&
            entry.value.trim() === "" &&
            exampleEntry.value.trim() !== ""
          ) {
            pushFinding({
              ruleId: "EMPTY_REQUIRED_VALUE",
              severity: options.strict ? "error" : "warning",
              file: entry.file,
              line: entry.line,
              key: entry.key,
              message: `Required key '${entry.key}' is empty in ${entry.file} but has a non-empty placeholder in ${parsedExample.file}.`,
              hint: `Set a value for '${entry.key}' in ${entry.file} or mark it optional by commenting it out in ${parsedExample.file}.`,
            });
          }
        }

        for (const entry of parsed.entries) {
          if (entry.ignored) continue;
          if (!exampleKeys.has(entry.key) && !optionalKeys.has(entry.key)) {
            pushFinding({
              ruleId: "UNDOCUMENTED_IN_EXAMPLE",
              severity: options.strict ? "error" : "warning",
              file: entry.file,
              line: entry.line,
              key: entry.key,
              message: `Key '${entry.key}' in ${entry.file} is not documented in ${parsedExample.file}.`,
              hint: `Document '${entry.key}=' (without secret values) in ${parsedExample.file}.`,
            });
          }
        }
      }
    }
  }

  // Source code scan for undeclared env refs and 'use client' private env access
  const { refs, filesScanned } = scanDirectoryEnvRefs(rootDir, config.srcDirs);
  const declaredKeys = new Set<string>([
    ...(parsedExample ? parsedExample.entries.map((e) => e.key) : []),
    ...(parsedExample ? [...parsedExample.optionalKeys] : []),
    ...parsedEnvFiles.flatMap((p) => p.entries.map((e) => e.key)),
  ]);

  const seenCodeFindings = new Set<string>();
  for (const ref of refs) {
    if (BUILTIN_ENV_VARS.has(ref.key)) continue;

    if (ref.isClientModule && ref.source === "process.env" && !isPublicVarName(ref.key, publicPrefixes)) {
      const dedupKey = `CLIENT_FILE_PRIVATE_ENV:${ref.file}:${ref.line}:${ref.key}`;
      if (!seenCodeFindings.has(dedupKey)) {
        seenCodeFindings.add(dedupKey);
        pushFinding({
          ruleId: "CLIENT_FILE_PRIVATE_ENV",
          severity: "error",
          file: ref.file,
          line: ref.line,
          key: ref.key,
          message: `Client module reads non-public 'process.env.${ref.key}'.`,
          hint: "Move this access to a Server Component, API route, or server utility, or use a public prefix if intentionally public.",
        });
      }
    }

    if (parsedExample && !declaredKeys.has(ref.key)) {
      const dedupKey = `UNDECLARED_ENV_REF:${ref.file}:${ref.line}:${ref.key}`;
      if (!seenCodeFindings.has(dedupKey)) {
        seenCodeFindings.add(dedupKey);
        pushFinding({
          ruleId: "UNDECLARED_ENV_REF",
          severity: options.strict ? "error" : "warning",
          file: ref.file,
          line: ref.line,
          key: ref.key,
          message: `Code references '${ref.source}.${ref.key}', which is not listed in ${parsedExample.file}.`,
          hint: `Add '${ref.key}=' to ${parsedExample.file} so teammates and CI know about it.`,
        });
      }
    }
  }

  const errorCount = findings.filter((f) => f.severity === "error").length;
  const warningCount = findings.filter((f) => f.severity === "warning").length;

  return {
    rootDir,
    envFilesScanned: allParsedEnv.map((p) => p.file),
    sourceFilesScanned: filesScanned,
    findings,
    errorCount,
    warningCount,
  };
}
