import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { type ValidationResult, validate } from "../src/index.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FIXTURES = path.join(__dirname, "fixtures");

// Test runner
let passed = 0;
let failed = 0;

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
};

const test = (name: string, fn: () => void): void => {
  try {
    fn();
    console.log(`✅ ${name}`);
    passed += 1;
  } catch (error) {
    console.log(`❌ ${name}`);
    console.log(`   Error: ${getErrorMessage(error)}`);
    failed += 1;
  }
};

const assertEqual = <T>(actual: T, expected: T, message: string): void => {
  if (actual !== expected) {
    throw new Error(
      `${message}: expected ${String(expected)}, got ${String(actual)}`
    );
  }
};

const assertErrorCount = (
  result: ValidationResult,
  count: number,
  message: string
): void => {
  if (result.errors.length !== count) {
    throw new Error(
      `${message}: expected ${count} errors, got ${result.errors.length}: ${JSON.stringify(result.errors)}`
    );
  }
};

const assertHasRule = (
  result: ValidationResult,
  ruleId: string,
  isError = true
): void => {
  const arr = isError ? result.errors : result.warnings;
  const found = arr.some((item) => item.ruleId === ruleId);
  if (!found) {
    throw new Error(
      `Expected ${isError ? "error" : "warning"} with rule "${ruleId}", got: ${JSON.stringify(arr)}`
    );
  }
};

const assertHasErrorWithMessage = (
  result: ValidationResult,
  ruleId: string,
  messageSubstring: string
): void => {
  const found = result.errors.find(
    (item) => item.ruleId === ruleId && item.message.includes(messageSubstring)
  );
  if (!found) {
    throw new Error(
      `Expected error with rule "${ruleId}" containing "${messageSubstring}", got: ${JSON.stringify(result.errors)}`
    );
  }
};

// Prepare a clean directory
const prepareDir = (dirName: string): string => {
  const skillDir = path.join(FIXTURES, dirName);
  fs.rmSync(skillDir, { force: true, recursive: true });
  fs.mkdirSync(skillDir, { recursive: true });
  return skillDir;
};

// Create test skill helper
const createSkill = (
  dirName: string,
  frontmatter: string,
  body = "# Instructions\n\nSome content here."
): string => {
  const skillDir = prepareDir(dirName);
  const content = `---\n${frontmatter}\n---\n\n${body}`;
  fs.writeFileSync(path.join(skillDir, "SKILL.md"), content);
  return skillDir;
};

// Create raw skill file (for testing edge cases)
const createRawSkill = (dirName: string, content: string): string => {
  const skillDir = prepareDir(dirName);
  fs.writeFileSync(path.join(skillDir, "SKILL.md"), content);
  return skillDir;
};

// Cleanup
const cleanup = (): void => {
  if (!fs.existsSync(FIXTURES)) {
    return;
  }
  const dirs = fs.readdirSync(FIXTURES);
  for (const dir of dirs) {
    if (dir !== "valid-skill") {
      fs.rmSync(path.join(FIXTURES, dir), { recursive: true });
    }
  }
};

// Ensure fixtures directory exists
if (!fs.existsSync(FIXTURES)) {
  fs.mkdirSync(FIXTURES, { recursive: true });
}

// Create valid-skill fixture if it doesn't exist
const validSkillDir = path.join(FIXTURES, "valid-skill");
if (!fs.existsSync(validSkillDir)) {
  fs.mkdirSync(validSkillDir, { recursive: true });
  fs.writeFileSync(
    path.join(validSkillDir, "SKILL.md"),
    `---
name: valid-skill
description: A valid test skill with a proper description that is long enough.
---

# Instructions

This is a valid skill for testing purposes.
`
  );
}

console.log("Running tests...\n");

// ============================================================================
// Basic validation tests
// ============================================================================

test("Valid skill passes", () => {
  const result = validate(path.join(FIXTURES, "valid-skill"));
  assertEqual(result.valid, true, "Should be valid");
  assertErrorCount(result, 0, "Should have no errors");
});

test("Missing name triggers name-required", () => {
  const skillDir = createSkill(
    "no-name",
    "description: A test skill without a name field."
  );
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertHasRule(result, "name-required", true);
});

test("Invalid name format triggers name-format", () => {
  const skillDir = createSkill(
    "bad-format",
    `name: Bad--Format
description: A test skill with invalid name format that has enough characters.`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertHasRule(result, "name-format", true);
});

test("Name not matching directory triggers name-match-directory", () => {
  const skillDir = createSkill(
    "actual-dir",
    `name: different-name
description: A test skill where name does not match directory name properly.`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertHasRule(result, "name-match-directory", true);
});

test("Short description triggers description-quality warning", () => {
  const skillDir = createSkill(
    "short-desc",
    `name: short-desc
description: Too short.`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, true, "Should be valid");
  assertHasRule(result, "description-quality", false);
});

// ============================================================================
// Ignore rules tests
// ============================================================================

test("ignore-rules skips name-match-directory", () => {
  const skillDir = createSkill(
    "mismatch-dir",
    `name: different-name
description: A test skill where name does not match directory but we ignore it.`
  );
  const result = validate(skillDir, { ignoreRules: ["name-match-directory"] });
  const hasRule = result.errors.some(
    (e) => e.ruleId === "name-match-directory"
  );
  assertEqual(hasRule, false, "Should not have name-match-directory error");
});

test("ignore-rules skips description-quality", () => {
  const skillDir = createSkill(
    "ignore-quality",
    `name: ignore-quality
description: Short.`
  );
  const result = validate(skillDir, { ignoreRules: ["description-quality"] });
  const hasRule = result.warnings.some(
    (w) => w.ruleId === "description-quality"
  );
  assertEqual(hasRule, false, "Should not have description-quality warning");
});

// ============================================================================
// Enforce directories tests
// ============================================================================

test("enforce-directories fails when directory missing", () => {
  const skillDir = createSkill(
    "no-scripts",
    `name: no-scripts
description: A test skill that should have scripts but does not have them.`
  );
  const result = validate(skillDir, { enforcedDirs: ["scripts"] });
  assertEqual(result.valid, false, "Should be invalid");
  assertHasRule(result, "directory-required", true);
});

test("enforce-directories passes when directory exists", () => {
  const skillDir = createSkill(
    "has-scripts",
    `name: has-scripts
description: A test skill that has the required scripts directory present.`
  );
  fs.mkdirSync(path.join(skillDir, "scripts"));
  const result = validate(skillDir, { enforcedDirs: ["scripts"] });
  const hasRule = result.errors.some((e) => e.ruleId === "directory-required");
  assertEqual(hasRule, false, "Should not have directory-required error");
});

// ============================================================================
// Validate references tests
// ============================================================================

test("validate-references catches missing files", () => {
  const skillDir = createSkill(
    "bad-refs",
    `name: bad-refs
description: A test skill that references a file that does not exist anywhere.`,
    `# Instructions

See [the guide](references/GUIDE.md) for details.`
  );
  const result = validate(skillDir, { validateRefs: true });
  assertHasRule(result, "reference-exists", true);
});

test("validate-references passes when files exist", () => {
  const skillDir = createSkill(
    "good-refs",
    `name: good-refs
description: A test skill that references a file that actually exists in the repo.`,
    `# Instructions

See [the guide](references/GUIDE.md) for details.`
  );
  fs.mkdirSync(path.join(skillDir, "references"));
  fs.writeFileSync(path.join(skillDir, "references/GUIDE.md"), "# Guide");
  const result = validate(skillDir, { validateRefs: true });
  const hasRule = result.errors.some((e) => e.ruleId === "reference-exists");
  assertEqual(hasRule, false, "Should not have reference-exists error");
});

// ============================================================================
// Unknown fields test
// ============================================================================

test("Unknown fields trigger warning", () => {
  const skillDir = createSkill(
    "unknown-fields",
    `name: unknown-fields
description: A test skill with unknown fields that are not in the specification.
custom-field: some value`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, true, "Should be valid");
  assertHasRule(result, "unknown-field", false);
});

// ============================================================================
// Name length test
// ============================================================================

test("Name exceeding 64 characters triggers name-length", () => {
  const longName = "a".repeat(65);
  const skillDir = createSkill(
    longName,
    `name: ${longName}
description: A test skill with a name that exceeds the maximum allowed length.`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertHasRule(result, "name-length", true);
});

// ============================================================================
// Description length test
// ============================================================================

test("Description exceeding 1024 characters triggers description-length", () => {
  const longDesc = "A".repeat(1025);
  const skillDir = createSkill(
    "long-desc",
    `name: long-desc
description: ${longDesc}`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertHasRule(result, "description-length", true);
});

// ============================================================================
// Body validation tests
// ============================================================================

test("Empty body triggers body-empty warning", () => {
  const skillDir = createSkill(
    "empty-body",
    `name: empty-body
description: A test skill with an empty body to test the warning message.`,
    ""
  );
  const result = validate(skillDir);
  assertEqual(result.valid, true, "Should be valid");
  assertHasRule(result, "body-empty", false);
});

test("Body exceeding 500 lines triggers body-length warning", () => {
  const longBody = `# Content\n${"Line of content.\n".repeat(501)}`;
  const skillDir = createSkill(
    "long-body",
    `name: long-body
description: A test skill with a body that exceeds the maximum line count.`,
    longBody
  );
  const result = validate(skillDir);
  assertEqual(result.valid, true, "Should be valid");
  assertHasRule(result, "body-length", false);
});

test("Long body without supporting directories triggers body-progressive-disclosure", () => {
  const longBody = `# Content\n${"Line of content.\n".repeat(201)}`;
  const skillDir = createSkill(
    "long-no-dirs",
    `name: long-no-dirs
description: A test skill with a long body but no supporting directories.`,
    longBody
  );
  const result = validate(skillDir);
  assertEqual(result.valid, true, "Should be valid");
  assertHasRule(result, "body-progressive-disclosure", false);
});

test("Long body with supporting directory does not trigger body-progressive-disclosure", () => {
  const longBody = `# Content\n${"Line of content.\n".repeat(201)}`;
  const skillDir = createSkill(
    "long-with-dirs",
    `name: long-with-dirs
description: A test skill with a long body and supporting directories present.`,
    longBody
  );
  fs.mkdirSync(path.join(skillDir, "references"));
  const result = validate(skillDir);
  const hasRule = result.warnings.some(
    (w) => w.ruleId === "body-progressive-disclosure"
  );
  assertEqual(hasRule, false, "Should not have progressive disclosure warning");
});

// ============================================================================
// Optional fields validation tests
// ============================================================================

test("Compatibility exceeding 500 characters triggers compatibility-length", () => {
  const longCompat = "C".repeat(501);
  const skillDir = createSkill(
    "long-compat",
    `name: long-compat
description: A test skill with compatibility field that is too long for spec.
compatibility: ${longCompat}`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertHasRule(result, "compatibility-length", true);
});

test("Invalid compatibility format triggers compatibility-format", () => {
  const skillDir = createSkill(
    "bad-compat",
    `name: bad-compat
description: A test skill with invalid compatibility that is not a string.
compatibility: 123`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertHasRule(result, "compatibility-format", true);
});

test("Invalid metadata format triggers metadata-format", () => {
  const skillDir = createSkill(
    "bad-metadata",
    `name: bad-metadata
description: A test skill with invalid metadata that is not a proper mapping.
metadata:
  key: 123`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertHasRule(result, "metadata-format", true);
});

test("Invalid license format triggers license-format", () => {
  const skillDir = createSkill(
    "bad-license",
    `name: bad-license
description: A test skill with invalid license that is not a string value.
license: 123`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertHasRule(result, "license-format", true);
});

test("Invalid allowed-tools format triggers allowed-tools-format", () => {
  const skillDir = createSkill(
    "bad-tools",
    `name: bad-tools
description: A test skill with invalid allowed-tools that is not a string.
allowed-tools:
  - tool1
  - tool2`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertHasRule(result, "allowed-tools-format", true);
});

// ============================================================================
// YAML and frontmatter edge cases
// ============================================================================

test("Invalid YAML frontmatter returns error", () => {
  const skillDir = createRawSkill(
    "invalid-yaml",
    `---
name: invalid-yaml
description: [unclosed array
---

# Content`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertEqual(
    result.errors[0].ruleId,
    null,
    "Should have null ruleId for parse error"
  );
});

test("Missing SKILL.md in directory returns error", () => {
  const skillDir = prepareDir("no-skill-md");
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertEqual(
    result.errors[0].message.includes("SKILL.md not found"),
    true,
    "Should mention SKILL.md not found"
  );
});

test("Direct path to SKILL.md file works", () => {
  const skillDir = createRawSkill(
    "direct-path",
    `---
name: direct-path
description: A test skill to verify direct path to SKILL.md file works correctly.
---

# Instructions`
  );
  const result = validate(path.join(skillDir, "SKILL.md"));
  assertEqual(result.valid, true, "Should be valid");
});

test("BOM character is handled correctly", () => {
  const skillDir = createRawSkill(
    "bom-test",
    `\uFEFF---
name: bom-test
description: A test skill with a BOM character at the start of the file.
---

# Instructions`
  );
  const result = validate(skillDir);
  assertEqual(result.valid, true, "Should be valid");
  assertErrorCount(result, 0, "Should have no errors");
});

test("File exceeding 1MB returns error", () => {
  const skillDir = prepareDir("large-file");
  // Create a file slightly over 1MB (1MB = 1048576 bytes)
  const padding = "x".repeat(1024 * 1024);
  const largeContent = `---
name: large-file
description: A test skill with a very large file that exceeds the maximum size.
---

# Content
${padding}`;
  fs.writeFileSync(path.join(skillDir, "SKILL.md"), largeContent);
  const result = validate(skillDir);
  assertEqual(result.valid, false, "Should be invalid");
  assertEqual(
    result.errors[0].message.includes("exceeds maximum size"),
    true,
    "Should mention size limit"
  );
});

// ============================================================================
// Path traversal security test
// ============================================================================

test("Path traversal in references is blocked", () => {
  const skillDir = createSkill(
    "traversal-test",
    `name: traversal-test
description: A test skill that attempts path traversal in its file references.`,
    `# Instructions

See [secret](../../../etc/passwd) for details.`
  );
  const result = validate(skillDir, { validateRefs: true });
  assertEqual(result.valid, false, "Should be invalid");
  assertHasErrorWithMessage(
    result,
    "reference-exists",
    "path escapes skill directory"
  );
});

// Cleanup
cleanup();

// Summary
const separator = "=".repeat(40);
console.log(`\n${separator}`);
console.log(`Tests: ${passed} passed, ${failed} failed`);
console.log(separator);

process.exit(failed > 0 ? 1 : 0);
