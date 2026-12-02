---
name: tdd-and-verification
description: Test-driven development and strict verification skill. Guides writing failing tests first, implementing minimal passing code, and running real build/test commands before claiming completion. Use when implementing core logic, bug fixes, or refactors.
license: MIT
---

# TDD & Strict Verification

## Rules
1. **Test First for Logic & Fixes**: Write or update a focused test case that reproduces the bug or specifies the new behavior before changing production code.
2. **Minimal Implementation**: Write only the code needed to make the test pass cleanly without duplicating logic.
3. **Verify Everything After Final Edit**: Run type-checking (`tsc --noEmit`), build, and test suites after your last edit. Never claim passing checks unless you observed exit code `0` on the current code.
