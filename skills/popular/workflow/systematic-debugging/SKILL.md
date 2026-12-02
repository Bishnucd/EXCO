---
name: systematic-debugging
description: Disciplined root-cause debugging skill. Replaces guesswork with reproduction, hypothesis testing, log/trace inspection, minimal targeted fixes, and regression verification. Use whenever diagnosing bugs, crashes, or unexpected behavior.
license: MIT
---

# Systematic Debugging

## Workflow
1. **Reproduce & Observe**: Read the exact error message, stack trace, or failing behavior before forming theories.
2. **Isolate the Boundary**: Narrow down whether the fault is in UI state, IPC/network boundary, backend logic, or data persistence.
3. **Form & Test a Falsifiable Hypothesis**: Inspect the exact code path and runtime inputs/outputs to confirm *why* it fails—never patch symptoms blindly.
4. **Minimal Fix & Verification**: Apply the smallest clean fix at the root cause and run the build, type-checker, and relevant tests to confirm the fix holds.
