export type Severity = "error" | "warning";

export type RuleId =
  | "CLIENT_SECRET_LEAK"
  | "CLIENT_SECRET_VALUE"
  | "CLIENT_FILE_PRIVATE_ENV"
  | "DUPLICATE_KEY"
  | "MISSING_IN_ENV"
  | "EMPTY_REQUIRED_VALUE"
  | "UNDOCUMENTED_IN_EXAMPLE"
  | "UNDECLARED_ENV_REF";

export interface EnvEntry {
  key: string;
  value: string;
  rawValue: string;
  line: number;
  file: string;
  ignored: boolean;
  optional?: boolean;
}

export interface ParsedEnvFile {
  file: string;
  entries: EnvEntry[];
  duplicates: Array<{ key: string; line: number; firstLine: number; ignored: boolean }>;
  optionalKeys: Set<string>;
}

export interface CodeEnvRef {
  key: string;
  file: string;
  line: number;
  source: "process.env" | "import.meta.env";
  isClientModule: boolean;
}

export interface Finding {
  ruleId: RuleId;
  severity: Severity;
  file: string;
  line: number;
  key: string;
  message: string;
  hint: string;
}

export interface PubenvConfig {
  publicPrefixes?: string[];
  ignoreKeys?: string[];
  ignoreRules?: RuleId[];
  srcDirs?: string[];
  exampleFile?: string;
  envFiles?: string[];
}

export interface CheckOptions {
  rootDir: string;
  strict?: boolean;
  requireEnv?: boolean;
}

export interface CheckReport {
  rootDir: string;
  envFilesScanned: string[];
  sourceFilesScanned: number;
  findings: Finding[];
  errorCount: number;
  warningCount: number;
}
