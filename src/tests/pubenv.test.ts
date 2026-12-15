import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { generateEnvTypesContent, main, parseEnvContent, runCheck, writeEnvTypesFile } from "../index.js";

const tempDirs: string[] = [];

function makeTempProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pubenv-check-"));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("parseEnvContent", () => {
  it("parses quoted values, optional comments, duplicate keys, and pubenv-ignore", () => {
    const parsed = parseEnvContent(
      [
        'API_URL="https://example.com/api"',
        "# OPTIONAL_TOKEN=demo",
        "NEXT_PUBLIC_JWT_SECRET=abc # pubenv-ignore",
        "API_URL=https://override.example.com",
      ].join("\n"),
      ".env",
    );

    assert.equal(parsed.entries.length, 3);
    assert.equal(parsed.entries[0].value, "https://example.com/api");
    assert.equal(parsed.entries[1].ignored, true);
    assert.equal(parsed.optionalKeys.has("OPTIONAL_TOKEN"), true);
    assert.equal(parsed.duplicates.length, 1);
    assert.equal(parsed.duplicates[0].key, "API_URL");
  });
});

describe("runCheck", () => {
  it("detects client secret leaks, template drift, undeclared refs, and use-client private access", () => {
    const root = makeTempProject({
      ".env.example": [
        "DATABASE_URL=postgres://localhost/app",
        "NEXT_PUBLIC_APP_URL=http://localhost:3000",
        "# OPTIONAL_ANALYTICS_ID=",
      ].join("\n"),
      ".env": [
        "DATABASE_URL=postgres://localhost/app",
        "NEXT_PUBLIC_APP_URL=http://localhost:3000",
        "NEXT_PUBLIC_STRIPE_SECRET_KEY=sk_live_1234567890abcd",
      ].join("\n"),
      "src/app/ClientBanner.tsx": [
        "'use client';",
        "export function ClientBanner() {",
        "  // process.env.COMMENT_SHOULD_NOT_TRIGGER",
        "  return process.env.DATABASE_URL ?? process.env.UNLISTED_FLAG;",
        "}",
      ].join("\n"),
    });

    const report = runCheck({ rootDir: root });
    const rules = new Set(report.findings.map((f) => f.ruleId));

    assert.equal(rules.has("CLIENT_SECRET_LEAK"), true);
    assert.equal(rules.has("CLIENT_SECRET_VALUE"), true);
    assert.equal(rules.has("UNDOCUMENTED_IN_EXAMPLE"), true);
    assert.equal(rules.has("CLIENT_FILE_PRIVATE_ENV"), true);
    assert.equal(rules.has("UNDECLARED_ENV_REF"), true);
    assert.equal(
      report.findings.some((f) => f.key === "COMMENT_SHOULD_NOT_TRIGGER"),
      false,
    );
    assert.equal(report.errorCount, 4);
  });

  it("warns on empty required values with a non-empty example placeholder", () => {
    const root = makeTempProject({
      ".env.example": [
        "DATABASE_URL=postgres://localhost:5432/app",
        "API_KEY=replace-me",
        "EMPTY_PLACEHOLDER=",
        "# OPTIONAL_TOKEN=replace-me",
      ].join("\n"),
      ".env": [
        "DATABASE_URL=",
        "API_KEY=real-value",
        "EMPTY_PLACEHOLDER=",
        "OPTIONAL_TOKEN=",
      ].join("\n"),
    });

    const report = runCheck({ rootDir: root });
    const emptyFindings = report.findings.filter((f) => f.ruleId === "EMPTY_REQUIRED_VALUE");
    assert.equal(emptyFindings.length, 1);
    assert.equal(emptyFindings[0].key, "DATABASE_URL");
    assert.equal(emptyFindings[0].severity, "warning");
    assert.equal(emptyFindings[0].file, ".env");
    assert.equal(emptyFindings[0].line, 1);

    const strictReport = runCheck({ rootDir: root, strict: true });
    assert.equal(
      strictReport.findings.find((f) => f.ruleId === "EMPTY_REQUIRED_VALUE")?.severity,
      "error",
    );
  });

  it("supports .pubenvrc.json ignoreRules and inline pubenv-ignore without false positives", () => {
    const root = makeTempProject({
      ".pubenvrc.json": JSON.stringify({ ignoreKeys: ["NEXT_PUBLIC_DEMO_TOKEN"] }),
      ".env.example": "PORT=3000\nNEXT_PUBLIC_MAPS_API_KEY=demo\n",
      ".env": "PORT=3000\nNEXT_PUBLIC_MAPS_API_KEY=demo\nNEXT_PUBLIC_DEMO_TOKEN=safe\n",
      "src/server.ts": "export const port = process.env.PORT;\n",
    });

    const report = runCheck({ rootDir: root, strict: true });
    assert.equal(report.errorCount, 0);
    assert.equal(report.warningCount, 0);
  });

  it("throws a clear error on malformed .pubenvrc.json", () => {
    const root = makeTempProject({
      ".pubenvrc.json": "{ invalid json",
      ".env.example": "PORT=3000\n",
    });

    assert.throws(() => runCheck({ rootDir: root }), /Invalid \.pubenvrc\.json/);
  });
});

describe("types codegen and CLI", () => {
  it("generates NodeJS.ProcessEnv and ImportMetaEnv declarations from .env.example", () => {
    const content = generateEnvTypesContent(["DATABASE_URL", "VITE_API_URL", "OPT_KEY"], new Set(["OPT_KEY"]), false);
    assert.match(content, /DATABASE_URL: string;/);
    assert.match(content, /OPT_KEY\?: string;/);
    assert.match(content, /interface ImportMetaEnv/);
    assert.match(content, /readonly VITE_API_URL: string;/);
  });

  it("runs CLI commands check, types, and init cleanly", () => {
    const root = makeTempProject({
      ".env.example": "NEXT_PUBLIC_SITE_URL=https://example.com\nSERVER_SECRET=change-me\n",
      ".env": "NEXT_PUBLIC_SITE_URL=https://example.com\nSERVER_SECRET=ok\n",
      "src/lib/env.ts": "export const url = process.env.NEXT_PUBLIC_SITE_URL;\n",
    });

    assert.equal(main(["check", "--dir", root, "--strict"]), 0);
    assert.equal(main(["types", "--dir", root, "--out", "src/env.d.ts"]), 0);
    assert.equal(fs.existsSync(path.join(root, "src/env.d.ts")), true);
    assert.equal(main(["init", "--dir", root, "--with-workflow"]), 0);
    assert.equal(fs.existsSync(path.join(root, ".pubenvrc.json")), true);
    assert.equal(fs.existsSync(path.join(root, ".github/workflows/pubenv-check.yml")), true);

    const written = writeEnvTypesFile({ rootDir: root, outPath: "src/env.d.ts" });
    assert.equal(written.keyCount, 2);
  });

  it("writes GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, and honors --no-fail", () => {
    const root = makeTempProject({
      ".env": "NEXT_PUBLIC_JWT_SECRET=supersecret\n",
    });
    const ghOutput = path.join(root, "gh_output.txt");
    const ghSummary = path.join(root, "gh_summary.md");
    const prevOut = process.env.GITHUB_OUTPUT;
    const prevSum = process.env.GITHUB_STEP_SUMMARY;
    process.env.GITHUB_OUTPUT = ghOutput;
    process.env.GITHUB_STEP_SUMMARY = ghSummary;

    try {
      const code = main(["check", "--dir", root, "--format", "github", "--no-fail"]);
      assert.equal(code, 0);
      assert.match(fs.readFileSync(ghOutput, "utf8"), /errors=1\nwarnings=0\npassed=false/);
      assert.match(fs.readFileSync(ghSummary, "utf8"), /CLIENT_SECRET_LEAK/);
    } finally {
      if (prevOut === undefined) delete process.env.GITHUB_OUTPUT;
      else process.env.GITHUB_OUTPUT = prevOut;
      if (prevSum === undefined) delete process.env.GITHUB_STEP_SUMMARY;
      else process.env.GITHUB_STEP_SUMMARY = prevSum;
    }
  });
});
