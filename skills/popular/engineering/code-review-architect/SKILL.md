---
name: code-review-architect
description: High-signal code review and refactoring skill. Audits diffs for correctness, race conditions, security boundaries, error handling, and duplication. Use when reviewing pull requests, commits, or complex modules.
license: MIT
---

# Code Review Architect

## Review Checklist
1. **Correctness & Edge Cases**: Check null/undefined handling, async race conditions, stale closures, off-by-one errors, and error propagation.
2. **Security & Boundaries**: Verify input validation, path sanitization, secret handling (never log or expose API keys), and permission checks.
3. **Maintainability**: Flag duplicated logic that should be extracted, overly deep nesting, and missing cleanup (`AbortController`, event listeners, timers).
4. **Actionable Feedback**: Cite exact file paths and line numbers, explain *why* an issue matters, and propose minimal, idiomatic fixes.
