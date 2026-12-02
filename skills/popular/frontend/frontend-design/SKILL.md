---
name: frontend-design
description: Production frontend architecture and visual design skill. Guides agents to establish a deliberate layout plan, semantic component structure, accessible Tailwind/CSS styling, and micro-interactions before writing code. Use when creating React, Next.js, or HTML/CSS interfaces.
license: MIT
---

# Frontend Design

## Workflow
1. **Intent & Surface Plan**: Identify the primary user action, information hierarchy, and key states (empty, loading, error, populated) before generating components.
2. **Component Architecture**: Split complex views into small, focused components with clear props and predictable state flow. Reuse existing design tokens and theme variables rather than hardcoding one-off colors.
3. **Accessibility & Ergonomics**:
   - Every interactive element must be keyboard-reachable (`button`, `a`, `input`, proper `aria-label` when icon-only).
   - Provide clear focus rings, disabled states, and non-truncated or tooltip-backed labels.
4. **Motion & Feedback**: Use subtle, fast transitions (`150–200ms`) for state changes, drawers, and popovers. Never block user input with sluggish animations.
