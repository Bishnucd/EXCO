---
name: brainstorming
description: Structured engineering brainstorming and design alignment skill. Interrogate requirements, surface trade-offs, compare concrete architecture options, and lock down a clear plan before writing implementation code. Use when starting non-trivial features or ambiguous tasks.
license: MIT
---

# Brainstorming & Architecture Alignment

## Workflow
1. **Clarify the Goal & Constraints**: Identify what must be true when done, hard constraints (offline, security, backwards compatibility), and explicit non-goals.
2. **Explore Existing Code First**: Inspect relevant files, types, and patterns in the repository before proposing changes so the design fits naturally.
3. **Compare Viable Options**: Present 2–3 concrete approaches with clear pros/cons, complexity, and failure modes; recommend the simplest option that satisfies all constraints.
4. **Lock the Plan**: Break the chosen design into small, verifiable implementation steps before editing files.
