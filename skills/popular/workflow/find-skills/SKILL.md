---
name: find-skills
description: Meta-skill for discovering, evaluating, and composing specialized AI agent skills. Helps match user tasks to the right built-in or community SKILL.md workflows and author new skills cleanly. Use when looking for the right skill or workflow for a task.
license: MIT
---

# Find & Compose Skills

## Workflow
1. **Classify the Task**: Identify the domain (frontend design, debugging, API integration, testing, security, data, writing) and concrete deliverables.
2. **Search Available Skills**: Query the active skills registry for matching procedural skills (`search_ai_skills` / `load_ai_skill`) before improvising ad-hoc steps.
3. **Evaluate Quality**: Prefer skills with concrete workflows, edge-case handling, and verification criteria over vague persona prompts.
4. **Author Missing Skills**: If a recurring workflow lacks a skill, package it as a clean `SKILL.md` with YAML frontmatter (`name`, `description`, `license`) and concise actionable steps.
