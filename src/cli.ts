#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { runCheck } from "./checker.js";
import { writeEnvTypesFile } from "./codegen.js";
import { formatReport, type OutputFormat } from "./format.js";

const VERSION = "0.1.0";

const HELP_TEXT = `pubenv-check v${VERSION} — Catch client-exposed .env secrets, template drift, and undeclared env refs.

Usage:
  pubenv-check [check] [options]
  pubenv-check types [--dir <path>] [--out src/env.d.ts] [--vite]
  pubenv-check init [--dir <path>] [--with-workflow]

Options:
  --dir <path>            Target project directory (default: current working directory)
  --format <fmt>          Output format: pretty | json | github (default: pretty)
  --strict                Treat warnings as errors (non-zero exit code on warnings too)
  --require-env           Fail if .env.example exists without a local .env or .env.local
  --no-fail               Print findings and exit 0 (useful for informational CI annotations)
  --out <file>            Output path for generated .d.ts (default: src/env.d.ts)
  --vite                  Include ImportMetaEnv interface in generated types
  --with-workflow         Also create .github/workflows/pubenv-check.yml on init
  -h, --help              Show this help message
  -v, --version           Show version number
`;

function getArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  const eq = args.find((a) => a.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : undefined;
}

function runInit(rootDir: string, withWorkflow: boolean): void {
  const rcPath = path.join(rootDir, ".pubenvrc.json");
  if (!fs.existsSync(rcPath)) {
    const defaultConfig = {
      publicPrefixes: ["NEXT_PUBLIC_", "VITE_", "REACT_APP_", "EXPO_PUBLIC_", "NUXT_PUBLIC_", "PUBLIC_"],
      ignoreKeys: [],
      ignoreRules: [],
    };
    fs.writeFileSync(rcPath, JSON.stringify(defaultConfig, null, 2) + "\n", "utf8");
    console.log(`Created ${rcPath}`);
  } else {
    console.log(`.pubenvrc.json already exists.`);
  }

  if (withWorkflow) {
    const wfDir = path.join(rootDir, ".github", "workflows");
    const wfPath = path.join(wfDir, "pubenv-check.yml");
    fs.mkdirSync(wfDir, { recursive: true });
    if (!fs.existsSync(wfPath)) {
      fs.writeFileSync(
        wfPath,
        [
          "name: Env Check",
          "on: [push, pull_request]",
          "jobs:",
          "  pubenv:",
          "    runs-on: ubuntu-latest",
          "    steps:",
          "      - uses: actions/checkout@v4",
          "      - uses: Aaryanvyas/pubenv-check@v1",
          "        with:",
          "          strict: \"true\"",
          "",
        ].join("\n"),
        "utf8",
      );
      console.log(`Created ${wfPath}`);
    } else {
      console.log(`${wfPath} already exists.`);
    }
  }
}

export function main(argv: string[] = process.argv.slice(2)): number {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log(HELP_TEXT);
    return 0;
  }
  if (argv.includes("-v") || argv.includes("--version")) {
    console.log(VERSION);
    return 0;
  }

  const command = argv[0] && !argv[0].startsWith("-") ? argv[0] : "check";
  const rootDir = path.resolve(getArgValue(argv, "--dir") ?? process.cwd());

  if (command === "types") {
    const outPath = getArgValue(argv, "--out") ?? "src/env.d.ts";
    const includeVite = argv.includes("--vite");
    try {
      const result = writeEnvTypesFile({ rootDir, outPath, includeVite });
      console.log(`Generated ${result.outputFile} (${result.keyCount} env key(s)).`);
      return 0;
    } catch (err) {
      console.error(`pubenv-check types error: ${(err as Error).message}`);
      return 1;
    }
  }

  if (command === "init") {
    runInit(rootDir, argv.includes("--with-workflow"));
    return 0;
  }

  if (command !== "check") {
    console.error(`Unknown command '${command}'. Run 'pubenv-check --help' for usage.`);
    return 2;
  }

  const formatArg = (getArgValue(argv, "--format") ?? "pretty") as OutputFormat;
  if (!["pretty", "json", "github"].includes(formatArg)) {
    console.error(`Unsupported format '${formatArg}'. Expected pretty, json, or github.`);
    return 2;
  }

  const strict = argv.includes("--strict");
  const requireEnv = argv.includes("--require-env");
  const noFail = argv.includes("--no-fail");

  try {
    const report = runCheck({ rootDir, strict, requireEnv });
    const useColor = formatArg === "pretty" && Boolean(process.stdout.isTTY);
    console.log(formatReport(report, formatArg, useColor));
    const failed = report.errorCount > 0 || (strict && report.warningCount > 0);

    const ghOutput = process.env.GITHUB_OUTPUT;
    if (ghOutput) {
      fs.appendFileSync(
        ghOutput,
        `errors=${report.errorCount}\nwarnings=${report.warningCount}\npassed=${failed ? "false" : "true"}\n`,
        "utf8",
      );
    }

    const ghSummary = process.env.GITHUB_STEP_SUMMARY;
    if (ghSummary) {
      const statusBadge = failed ? "Failed" : "Passed";
      const rows = report.findings
        .slice(0, 20)
        .map(
          (f) =>
            `| \`${f.severity.toUpperCase()}\` | \`${f.ruleId}\` | \`${f.file}:${f.line}\` | ${f.message.replace(/\|/g, "\\|")} |`,
        )
        .join("\n");
      const table =
        report.findings.length > 0
          ? `\n| Severity | Rule | Location | Message |\n|---|---|---|---|\n${rows}\n`
          : "\nNo issues detected.\n";
      fs.appendFileSync(
        ghSummary,
        `### pubenv-check (${statusBadge})\n\nScanned **${report.envFilesScanned.length}** env file(s) and **${report.sourceFilesScanned}** source file(s): **${report.errorCount}** error(s), **${report.warningCount}** warning(s).\n${table}\n`,
        "utf8",
      );
    }

    if (failed && !noFail) {
      return 1;
    }
    return 0;
  } catch (err) {
    console.error(`pubenv-check failed: ${(err as Error).message}`);
    return 1;
  }
}

const isMainModule =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

if (isMainModule) {
  process.exitCode = main();
}
