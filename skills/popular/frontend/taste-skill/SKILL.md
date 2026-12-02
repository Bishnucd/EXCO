---
name: taste-skill
description: Anti-slop frontend design skill (design-taste-frontend). Enforces intentional art direction, crisp typography, cohesive color tokens, realistic product UI density, and browser-verified layout craft. Use when building landing pages, web apps, dashboards, or UI components that must look human-designed rather than generic AI templates.
license: MIT
---

# Taste Skill (Design-Taste Frontend)

## Overview
Prevents generic, template-driven "AI slop" interfaces (cliché purple gradients, uniform 3-column icon cards, low-contrast text, empty placeholder boxes) by enforcing deliberate art direction and product-grade UI craft.

## Design Rules
1. **Commit to a Clear Visual Direction**: Pick a concrete aesthetic register (editorial Swiss, technical monochrome, warm studio, high-contrast dark obsidian) before writing any markup.
2. **Typography & Hierarchy**: Pair an expressive display/heading weight with clean body readability (`14–16px` base, `1.5–1.6` line height). Never use flat uniform font sizes across sections.
3. **Color Discipline**: Use a 60/30/10 surface-to-accent ratio. Avoid neon purple/cyan gradients on dark backgrounds unless explicitly requested. Ensure WCAG AA contrast (`>= 4.5:1`) on every interactive label.
4. **Real UI Density Over Placeholder Boxes**: Render realistic domain data, real SVG/Lucide icons, interactive states (hover, focus-visible, active), and proportional spacing instead of lorem ipsum or empty gray rectangles.
5. **Responsive & Browser-Verified**: Check mobile (`375px`), tablet (`768px`), and desktop (`1280px+`) layouts for overflow, clipped text, and balanced whitespace.
