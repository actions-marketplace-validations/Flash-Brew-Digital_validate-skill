import rules from "./rules.json" with { type: "json" };

// ============================================================================
// Types
// ============================================================================

export type RuleId = keyof typeof rules.SKILL_RULES;

export interface ValidationIssue {
  ruleId: RuleId | null;
  message: string;
  suggestion?: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface ValidateOptions {
  ignoreRules?: string[];
  enforcedDirs?: string[];
  validateRefs?: boolean;
}

export interface FrontmatterData {
  name?: unknown;
  description?: unknown;
  license?: unknown;
  compatibility?: unknown;
  metadata?: unknown;
  "allowed-tools"?: unknown;
  [key: string]: unknown;
}

export interface PathResolutionResult {
  success: true;
  skillDir: string;
  skillMdPath: string;
}

export interface PathResolutionError {
  success: false;
  error: ValidationIssue;
}

export interface ParseResult {
  success: true;
  data: FrontmatterData;
  body: string;
}

export interface ParseError {
  success: false;
  error: ValidationIssue;
}

export interface ActionInputs {
  skillPath: string;
  failOnWarning: boolean;
  validateRefs: boolean;
  ignoreRules: string[];
  enforcedDirs: string[];
}
