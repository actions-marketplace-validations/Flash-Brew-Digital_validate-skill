# AGENTS.md

Guidelines for AI coding agents working in this repository.

## Project Overview

This is a GitHub Action that validates `SKILL.md` files against the [Agent Skills specification](https://agentskills.io/specification). It's a TypeScript project using Node.js 20+, built with `@vercel/ncc` for bundling, and uses pnpm as the package manager.

## Build/Lint/Test Commands

```bash
# Install dependencies
pnpm install

# Build the action (bundles src/index.ts to dist/index.js)
pnpm build

# Run all tests
pnpm test

# Run a single test - modify test/test.ts to run specific tests
# The test file uses a custom test runner, filter by editing the file

# Type checking (no emit)
pnpm type-check

# Lint, format, and type check (uses ultracite with Biome)
pnpm check

# Auto-fix lint and format issues with type checking
pnpm fix

# Update dependencies
pnpm bump-deps
```

## CI Pipeline

PRs must pass these checks (see `.github/workflows/pr-checks.yml`):

1. PR title validation (conventional commits)
2. `pnpm type-check`
3. `pnpm check` (lint + format)
4. `pnpm build`
5. `pnpm test`

## Code Style Guidelines

### Formatting (Biome)

- **Print width**: 80 characters
- **Indentation**: 2 spaces (no tabs)
- **Semicolons**: Always required
- **Quotes**: Double quotes for strings (`"string"`)
- **Trailing commas**: All
- **Bracket spacing**: Yes (`{ foo }`)
- **Arrow parens**: Always (`(x) => x`)
- **Line endings**: LF (`\n`)
- **Imports**: Sorted automatically by Biome

### TypeScript Configuration

- **Target**: ES2024
- **Module**: NodeNext
- **Strict mode**: Enabled
- **Path aliases**: `@/*` maps to `./src/*`

### Import Order

Imports are auto-sorted by Biome. Follow this pattern:

```typescript
// 1. Node.js built-ins
import fs from "node:fs";
import path from "node:path";

// 2. External packages (alphabetically)
import { getInput, info, setFailed } from "@actions/core";
import { load } from "js-yaml";

// 3. Local imports
import rules from "./rules.json" with { type: "json" };
import type { ValidationResult } from "./types.js";
```

### Naming Conventions

- **Files**: `kebab-case.ts` (e.g., `index.ts`, `types.ts`, `rules.json`)
- **Interfaces/Types**: `PascalCase` (e.g., `ValidationResult`, `FrontmatterData`)
- **Functions**: `camelCase` (e.g., `validateName`, `parseSkillFile`)
- **Constants**: `SCREAMING_SNAKE_CASE` or `camelCase` for module-level
  - Use `SCREAMING_SNAKE_CASE` for numeric limits: `NAME_MAX_LENGTH`
  - Use `SCREAMING_SNAKE_CASE` for Sets/Maps/Patterns: `KNOWN_FIELDS`, `BOM_PATTERN`
- **Variables**: `camelCase`
- **Type aliases**: `PascalCase` (e.g., `type RuleId = keyof typeof rules`)

### Type Definitions

- Types are defined in `src/types.ts`
- Define interfaces for all structured data
- Use discriminated unions for result types:

```typescript
interface SuccessResult {
  success: true;
  data: SomeType;
}

interface ErrorResult {
  success: false;
  error: ValidationIssue;
}

type Result = SuccessResult | ErrorResult;
```

- Prefer explicit return types on functions
- Use `unknown` over `any` and narrow with type guards

### Error Handling

- Return result objects instead of throwing exceptions for validation:

```typescript
const result = validate(path);
if (!result.success) {
  // Handle error
}
```

- Use try-catch only for truly exceptional situations (file I/O, parsing)
- Cast errors with `(error as Error).message`
- Provide meaningful error messages with context

### Function Style

- Use arrow functions for consistency:

```typescript
const functionName = (param: Type): ReturnType => {
  // implementation
};
```

- Group related functions under section comments:

```typescript
// ============================================================================
// Section Name
// ============================================================================
```

### Code Organization

The main source file (`src/index.ts`) is organized into sections:

1. Imports (including types from `./types.js`)
2. Constants
3. Type guards
4. Helper functions
5. Validation functions (individual field validators)
6. Main validation function
7. GitHub Action runner helpers
8. Exports

Types are defined separately in `src/types.ts`.

### Testing

- Tests are in `test/test.ts` using a custom lightweight test runner
- Use `test(name, fn)` for test cases
- Use `assertEqual`, `assertErrorCount`, `assertHasRule` helpers
- Create test fixtures programmatically with `createSkill()`
- Clean up fixtures after tests with `cleanup()`

### Commit Messages

Follow [Conventional Commits](https://www.conventionalcommits.org/):

- `feat:` - New features (triggers release)
- `fix:` - Bug fixes (triggers release)
- `chore:` - Maintenance (no release)
- `docs:` - Documentation (no release)
- `refactor:` - Code restructuring (no release)

## File Structure

```
validate-skill/
├── src/
│   ├── index.ts          # Main action code
│   ├── types.ts          # Type definitions
│   ├── rules.json        # Validation rules definitions
│   └── rules.schema.json # JSON schema for rules
├── test/
│   └── test.ts           # Test file
├── dist/
│   └── index.js          # Built action (committed)
├── biome.jsonc           # Biome linter/formatter config
├── tsconfig.json         # TypeScript config
└── action.yml            # GitHub Action definition
```

## Key Patterns

### Adding a New Validation Rule

1. Add the rule to `src/rules.json` with type (`error`/`warning`)
2. Add a validation function in `src/index.ts`
3. Call `addIssue(ruleId, context, errors, warnings, ignoreRules)`
4. Add tests in `test/test.ts`

### Result Pattern

All validation functions follow this pattern:

- Accept `errors` and `warnings` arrays as parameters
- Modify arrays in place via `addIssue()`
- Return `void` (validation results are collected in arrays)

### Exports

The module exports for testing:

- `validate` - Main validation function
- `extractFrontmatter` - Frontmatter parser
- Types: `ValidationResult`, `ValidationIssue`, `ValidateOptions`
