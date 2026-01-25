import fs from "node:fs";
import path from "node:path";
import {
  error,
  getInput,
  info,
  setFailed,
  setOutput,
  warning,
} from "@actions/core";
import { load } from "js-yaml";

import rules from "@/rules.json" with { type: "json" };
import type {
  ActionInputs,
  FrontmatterData,
  ParseError,
  ParseResult,
  PathResolutionError,
  PathResolutionResult,
  RuleId,
  ValidateOptions,
  ValidationIssue,
  ValidationResult,
} from "@/types.js";

/**
 * Validates a SKILL.md file against the Agent Skills specification.
 * Spec: https://agentskills.io/specification
 */

// ============================================================================
// Constants
// ============================================================================

const NAME_MAX_LENGTH = 64;
const DESCRIPTION_MAX_LENGTH = 1024;
const DESCRIPTION_MIN_QUALITY = 50;
const COMPATIBILITY_MAX_LENGTH = 500;
const BODY_MAX_LINES = 500;
const BODY_PROGRESSIVE_DISCLOSURE_THRESHOLD = 200;
const FILE_MAX_SIZE = 1024 * 1024;
const NAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const BOM_PATTERN = /^\uFEFF/;
const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const FRAGMENT_QUERY_PATTERN = /[#?]/;
const KNOWN_FIELDS = new Set([
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "allowed-tools",
]);
const OPTIONAL_DIRS = ["scripts", "references", "assets"];

// ============================================================================
// Type guards
// ============================================================================

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isFrontmatterData: (value: unknown) => value is FrontmatterData =
  isRecord;

// ============================================================================
// Helper: Add error/warning based on rule
// ============================================================================

const addIssue = (
  ruleId: RuleId,
  context: string | null,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  if (ignoreRules.includes(ruleId)) {
    return;
  }

  const rule:
    | { description: string; suggestion?: string; type: string }
    | undefined = rules.SKILL_RULES[ruleId];
  if (rule === undefined) {
    return;
  }

  let message = rule.description;
  if (context !== null && context !== "") {
    message += `: ${context}`;
  }

  if (rule.type === "error") {
    errors.push({ message, ruleId });
  } else {
    const warning: ValidationIssue = { message, ruleId };
    if (rule.suggestion !== undefined && rule.suggestion !== "") {
      warning.suggestion = rule.suggestion;
    }
    warnings.push(warning);
  }
};

// ============================================================================
// Frontmatter extraction
// ============================================================================

const extractFrontmatter = (
  content: string
): {
  frontmatter: string | null;
  body: string;
} => {
  const normalized = content.replace(BOM_PATTERN, "");
  const match = normalized.match(FRONTMATTER_PATTERN);
  if (!match) {
    return { body: normalized, frontmatter: null };
  }
  const [fullMatch, frontmatter] = match;
  return {
    body: normalized.slice(fullMatch.length).trim(),
    frontmatter,
  };
};

// ============================================================================
// Path resolution helpers
// ============================================================================

const resolveSkillPaths = (
  skillPath: string
): PathResolutionResult | PathResolutionError => {
  if (!fs.existsSync(skillPath)) {
    return {
      error: { message: `Path does not exist: ${skillPath}`, ruleId: null },
      success: false,
    };
  }

  const stats = fs.statSync(skillPath);
  if (stats.isDirectory()) {
    const skillMdPath = path.join(skillPath, "SKILL.md");
    if (!fs.existsSync(skillMdPath)) {
      return {
        error: { message: `SKILL.md not found in ${skillPath}`, ruleId: null },
        success: false,
      };
    }
    return { skillDir: skillPath, skillMdPath, success: true };
  }

  if (stats.isFile() && path.basename(skillPath) === "SKILL.md") {
    return {
      skillDir: path.dirname(skillPath),
      skillMdPath: skillPath,
      success: true,
    };
  }

  return {
    error: {
      message:
        "Path must be a directory containing SKILL.md or a SKILL.md file",
      ruleId: null,
    },
    success: false,
  };
};

const parseSkillFile = (skillMdPath: string): ParseResult | ParseError => {
  let content: string;
  try {
    const stats = fs.statSync(skillMdPath);
    if (stats.size > FILE_MAX_SIZE) {
      return {
        error: {
          message: `SKILL.md exceeds maximum size of 1MB (got ${Math.round(stats.size / 1024)}KB)`,
          ruleId: null,
        },
        success: false,
      };
    }
    content = fs.readFileSync(skillMdPath, "utf8");
  } catch (error) {
    return {
      error: {
        message: `Failed to read SKILL.md: ${getErrorMessage(error)}`,
        ruleId: null,
      },
      success: false,
    };
  }

  const { frontmatter, body } = extractFrontmatter(content);

  if (frontmatter === null) {
    return {
      error: {
        message:
          "SKILL.md must contain YAML frontmatter (content between --- markers)",
        ruleId: null,
      },
      success: false,
    };
  }

  try {
    const parsed: unknown = load(frontmatter);
    if (!isFrontmatterData(parsed)) {
      return {
        error: {
          message:
            "Frontmatter must contain valid YAML with at least name and description fields",
          ruleId: null,
        },
        success: false,
      };
    }
    return { body, data: parsed, success: true };
  } catch (error) {
    return {
      error: {
        message: `Invalid YAML frontmatter: ${getErrorMessage(error)}`,
        ruleId: null,
      },
      success: false,
    };
  }
};

// ============================================================================
// Validation functions
// ============================================================================

const validateName = (
  name: unknown,
  dirName: string,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  if (name === undefined || name === null) {
    addIssue("name-required", null, errors, warnings, ignoreRules);
    return;
  }

  if (typeof name !== "string" || name.length === 0) {
    addIssue(
      "name-required",
      "must be a non-empty string",
      errors,
      warnings,
      ignoreRules
    );
    return;
  }

  if (name.length > NAME_MAX_LENGTH) {
    addIssue(
      "name-length",
      `got ${name.length} characters`,
      errors,
      warnings,
      ignoreRules
    );
  }

  const formatIssues: string[] = [];
  if (name !== name.toLowerCase()) {
    formatIssues.push("must be lowercase");
  }
  if (name.startsWith("-") || name.endsWith("-")) {
    formatIssues.push("must not start or end with hyphen");
  }
  if (name.includes("--")) {
    formatIssues.push("must not contain consecutive hyphens");
  }
  if (!NAME_PATTERN.test(name)) {
    formatIssues.push(
      "may only contain lowercase letters, numbers, and hyphens"
    );
  }
  if (formatIssues.length > 0) {
    addIssue(
      "name-format",
      formatIssues.join("; "),
      errors,
      warnings,
      ignoreRules
    );
  }

  if (name !== dirName) {
    addIssue(
      "name-match-directory",
      `expected "${dirName}", got "${name}"`,
      errors,
      warnings,
      ignoreRules
    );
  }
};

const validateDescription = (
  description: unknown,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  if (description === undefined || description === null) {
    addIssue("description-required", null, errors, warnings, ignoreRules);
    return;
  }

  if (typeof description !== "string") {
    addIssue(
      "description-required",
      "must be a string",
      errors,
      warnings,
      ignoreRules
    );
    return;
  }

  if (description.trim().length === 0) {
    addIssue(
      "description-required",
      "cannot be empty",
      errors,
      warnings,
      ignoreRules
    );
    return;
  }

  if (description.length > DESCRIPTION_MAX_LENGTH) {
    addIssue(
      "description-length",
      `got ${description.length} characters`,
      errors,
      warnings,
      ignoreRules
    );
  }

  if (description.length < DESCRIPTION_MIN_QUALITY) {
    addIssue(
      "description-quality",
      `only ${description.length} characters`,
      errors,
      warnings,
      ignoreRules
    );
  }
};

const validateLicense = (
  license: unknown,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  if (
    license !== undefined &&
    license !== null &&
    typeof license !== "string"
  ) {
    addIssue(
      "license-format",
      `got ${typeof license}`,
      errors,
      warnings,
      ignoreRules
    );
  }
};

const validateCompatibility = (
  compatibility: unknown,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  if (compatibility === undefined || compatibility === null) {
    return;
  }
  if (typeof compatibility !== "string") {
    addIssue(
      "compatibility-format",
      `got ${typeof compatibility}`,
      errors,
      warnings,
      ignoreRules
    );
    return;
  }
  if (compatibility.length > COMPATIBILITY_MAX_LENGTH) {
    addIssue(
      "compatibility-length",
      `got ${compatibility.length} characters`,
      errors,
      warnings,
      ignoreRules
    );
  }
};

const validateMetadata = (
  metadata: unknown,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  if (metadata === undefined || metadata === null) {
    return;
  }
  if (!isRecord(metadata)) {
    addIssue(
      "metadata-format",
      "must be a key-value mapping",
      errors,
      warnings,
      ignoreRules
    );
    return;
  }
  for (const key of Object.keys(metadata)) {
    if (typeof metadata[key] !== "string") {
      addIssue(
        "metadata-format",
        `value for "${key}" must be a string`,
        errors,
        warnings,
        ignoreRules
      );
    }
  }
};

const validateAllowedTools = (
  allowedTools: unknown,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  if (
    allowedTools !== undefined &&
    allowedTools !== null &&
    typeof allowedTools !== "string"
  ) {
    addIssue(
      "allowed-tools-format",
      `got ${typeof allowedTools}`,
      errors,
      warnings,
      ignoreRules
    );
  }
};

const validateUnknownFields = (
  data: FrontmatterData,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  for (const key of Object.keys(data)) {
    if (!KNOWN_FIELDS.has(key)) {
      addIssue(
        "unknown-field",
        `"${key}" is not part of the Agent Skills spec. The recognised fields are ${[...KNOWN_FIELDS].join(", ")}.`,
        errors,
        warnings,
        ignoreRules
      );
    }
  }
};

const validateOptionalFields = (
  data: FrontmatterData,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  validateLicense(data.license, errors, warnings, ignoreRules);
  validateCompatibility(data.compatibility, errors, warnings, ignoreRules);
  validateMetadata(data.metadata, errors, warnings, ignoreRules);
  validateAllowedTools(data["allowed-tools"], errors, warnings, ignoreRules);
  validateUnknownFields(data, errors, warnings, ignoreRules);
};

const validateBody = (
  skillDir: string,
  body: string,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  if (!body || body.trim().length === 0) {
    addIssue("body-empty", null, errors, warnings, ignoreRules);
    return;
  }

  const lines = body.split("\n").length;

  if (lines > BODY_MAX_LINES) {
    addIssue("body-length", `${lines} lines`, errors, warnings, ignoreRules);
  }

  if (lines > BODY_PROGRESSIVE_DISCLOSURE_THRESHOLD) {
    const hasAnyDir = OPTIONAL_DIRS.some((dir) =>
      fs.existsSync(path.join(skillDir, dir))
    );
    if (!hasAnyDir) {
      addIssue(
        "body-progressive-disclosure",
        `${lines} lines with no supporting directories`,
        errors,
        warnings,
        ignoreRules
      );
    }
  }
};

const validateReferences = (
  skillDir: string,
  body: string,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  if (body === "") {
    return;
  }

  const refs = new Set<string>();

  const linkPattern = /!?\[[^\]]*\]\(([^)]+)\)/g;
  for (const [, ref] of body.matchAll(linkPattern)) {
    if (
      !(
        ref.startsWith("http") ||
        ref.startsWith("#") ||
        ref.startsWith("mailto:")
      )
    ) {
      refs.add(ref.split(FRAGMENT_QUERY_PATTERN)[0]);
    }
  }

  const codePattern = /`((?:scripts|references|assets)\/[^`]+)`/g;
  for (const [, ref] of body.matchAll(codePattern)) {
    refs.add(ref);
  }

  const resolvedSkillDir = path.resolve(skillDir);
  for (const ref of refs) {
    if (ref === "") {
      continue;
    }
    const refPath = path.resolve(skillDir, ref);
    if (!refPath.startsWith(resolvedSkillDir + path.sep)) {
      addIssue(
        "reference-exists",
        `${ref} (path escapes skill directory)`,
        errors,
        warnings,
        ignoreRules
      );
      continue;
    }
    if (!fs.existsSync(refPath)) {
      addIssue("reference-exists", ref, errors, warnings, ignoreRules);
    }
  }
};

const validateEnforcedDirectories = (
  skillDir: string,
  enforcedDirs: string[],
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  ignoreRules: string[]
): void => {
  if (enforcedDirs.length === 0) {
    return;
  }

  for (const dir of enforcedDirs) {
    const dirPath = path.join(skillDir, dir);
    if (!fs.existsSync(dirPath)) {
      addIssue(
        "directory-required",
        `"${dir}" not found`,
        errors,
        warnings,
        ignoreRules
      );
    } else if (!fs.statSync(dirPath).isDirectory()) {
      addIssue(
        "directory-required",
        `"${dir}" exists but is not a directory`,
        errors,
        warnings,
        ignoreRules
      );
    }
  }
};

// ============================================================================
// Main validation function
// ============================================================================

const validate = (
  skillPath: string,
  options: ValidateOptions = {}
): ValidationResult => {
  const { ignoreRules = [], enforcedDirs = [], validateRefs = false } = options;
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  const pathResult = resolveSkillPaths(skillPath);
  if (!pathResult.success) {
    errors.push(pathResult.error);
    return { errors, valid: false, warnings };
  }
  const { skillDir, skillMdPath } = pathResult;

  const parseResult = parseSkillFile(skillMdPath);
  if (!parseResult.success) {
    errors.push(parseResult.error);
    return { errors, valid: false, warnings };
  }
  const { data, body } = parseResult;

  const dirName = path.basename(path.resolve(skillDir));
  validateName(data.name, dirName, errors, warnings, ignoreRules);
  validateDescription(data.description, errors, warnings, ignoreRules);
  validateOptionalFields(data, errors, warnings, ignoreRules);
  validateBody(skillDir, body, errors, warnings, ignoreRules);
  validateEnforcedDirectories(
    skillDir,
    enforcedDirs,
    errors,
    warnings,
    ignoreRules
  );

  if (validateRefs) {
    validateReferences(skillDir, body, errors, warnings, ignoreRules);
  }

  return { errors, valid: errors.length === 0, warnings };
};

// ============================================================================
// GitHub Action runner helpers
// ============================================================================

const parseActionInputs = (): ActionInputs => {
  const skillPath = getInput("path") || ".";
  const failOnWarning = getInput("fail-on-warning") === "true";
  const validateRefs = getInput("validate-references") === "true";

  const ignoreRulesInput = getInput("ignore-rules") || "";
  const ignoreRules = ignoreRulesInput
    ? ignoreRulesInput
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean)
    : [];

  const enforceDirsInput = getInput("enforce-directories") || "";
  const enforcedDirs = enforceDirsInput
    ? enforceDirsInput
        .split(",")
        .map((d) => d.trim())
        .filter(Boolean)
    : [];

  return { enforcedDirs, failOnWarning, ignoreRules, skillPath, validateRefs };
};

const logConfiguration = (config: ActionInputs): void => {
  info(`Validating Agent Skill at: ${config.skillPath}`);
  info("Specification: https://agentskills.io/specification");
  if (config.ignoreRules.length > 0) {
    info(`Ignoring rules: ${config.ignoreRules.join(", ")}`);
  }
  if (config.enforcedDirs.length > 0) {
    info(`Enforcing directories: ${config.enforcedDirs.join(", ")}`);
  }
  if (config.validateRefs) {
    info("Reference validation: enabled");
  }
  info("");
};

const logValidationResults = (result: ValidationResult): void => {
  if (result.errors.length > 0) {
    info("Validation Errors:");
    for (const err of result.errors) {
      const prefix = err.ruleId === null ? "" : `[${err.ruleId}] `;
      error(`${prefix}${err.message}`);
    }
  }

  if (result.warnings.length > 0) {
    info("");
    info("Warnings:");
    for (const warn of result.warnings) {
      const prefix = warn.ruleId === null ? "" : `[${warn.ruleId}] `;
      let msg = `${prefix}${warn.message}`;
      if (warn.suggestion !== undefined) {
        msg += ` (${warn.suggestion})`;
      }
      warning(msg);
    }
  }

  if (result.valid && result.warnings.length === 0) {
    info("SKILL.md is valid!");
  } else if (result.valid) {
    info("");
    info("SKILL.md is valid (with warnings)");
  }
};

const handleValidationOutcome = (
  result: ValidationResult,
  failOnWarning: boolean
): void => {
  if (!result.valid) {
    setFailed("SKILL.md validation failed");
  } else if (failOnWarning && result.warnings.length > 0) {
    setFailed(
      "SKILL.md validation failed due to warnings (fail-on-warning is enabled)"
    );
  }
};

// ============================================================================
// GitHub Action runner
// ============================================================================

const run = (): void => {
  try {
    const config = parseActionInputs();
    logConfiguration(config);

    const result = validate(config.skillPath, {
      enforcedDirs: config.enforcedDirs,
      ignoreRules: config.ignoreRules,
      validateRefs: config.validateRefs,
    });

    setOutput("valid", result.valid.toString());
    setOutput("errors", JSON.stringify(result.errors));
    setOutput("warnings", JSON.stringify(result.warnings));

    logValidationResults(result);
    handleValidationOutcome(result, config.failOnWarning);
  } catch (error) {
    setFailed(`Action failed: ${getErrorMessage(error)}`);
  }
};

export { validate, extractFrontmatter };
export type {
  ValidateOptions,
  ValidationIssue,
  ValidationResult,
} from "./types.js";

if (process.env.GITHUB_ACTIONS === "true") {
  run();
}
