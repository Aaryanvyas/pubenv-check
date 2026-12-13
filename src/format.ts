import type { CheckReport, Finding } from "./types.js";

export type OutputFormat = "pretty" | "json" | "github";

function formatGitHubAnnotation(finding: Finding): string {
  const level = finding.severity === "error" ? "error" : "warning";
  const escaped = `${finding.ruleId}: ${finding.message} (${finding.hint})`.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  return `::${level} file=${finding.file},line=${finding.line},title=${finding.ruleId}::${escaped}`;
}

export function formatReport(report: CheckReport, format: OutputFormat, useColor = false): string {
  if (format === "json") {
    return JSON.stringify(report, null, 2);
  }

  if (format === "github") {
    if (report.findings.length === 0) {
      return `pubenv-check: 0 issues across ${report.envFilesScanned.length} env file(s) and ${report.sourceFilesScanned} source file(s).`;
    }
    return report.findings.map(formatGitHubAnnotation).join("\n");
  }

  const red = useColor ? "\x1b[31m" : "";
  const yellow = useColor ? "\x1b[33m" : "";
  const green = useColor ? "\x1b[32m" : "";
  const dim = useColor ? "\x1b[2m" : "";
  const bold = useColor ? "\x1b[1m" : "";
  const reset = useColor ? "\x1b[0m" : "";

  const lines: string[] = [
    `${bold}pubenv-check${reset} ${dim}(${report.envFilesScanned.length} env file(s), ${report.sourceFilesScanned} source file(s))${reset}`,
  ];

  if (report.findings.length === 0) {
    lines.push(`${green}✓ No issues found.${reset}`);
    return lines.join("\n");
  }

  lines.push("");
  for (const f of report.findings) {
    const tag = f.severity === "error" ? `${red}ERROR${reset}` : `${yellow}WARN ${reset}`;
    lines.push(`${tag} ${bold}${f.ruleId}${reset} ${dim}${f.file}:${f.line}${reset}`);
    lines.push(`      ${f.message}`);
    lines.push(`      ${dim}Hint: ${f.hint}${reset}`);
  }

  lines.push("");
  lines.push(
    `Summary: ${report.errorCount} error(s), ${report.warningCount} warning(s)`,
  );
  return lines.join("\n");
}
