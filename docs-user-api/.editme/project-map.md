---
title: "Project map"
description: "Project-specific filing map for this editme workspace."
order: 20
---

# Project map

This file explains where experts/agents should add new files in this workspace and which existing directories are active / archive / reference.

## Overall policy

Use the smallest number of files that materially improve execution.

No `docs.config.yml` is active here. Treat the current project root and `.editme/` sidecars as the primary governance contract.

Do not create directory-level `README.md` or `INDEX.md` files whose only purpose is:
- repeating sibling filenames
- summarizing obvious folder contents
- restating what another index already says

A new summary file is justified only if it does at least one of these things:
- changes reading order
- defines decision gates
- defines archive vs active status
- reduces repeated expert setup prompts
- becomes the stable entrypoint for future sessions

## Directory roles

### `.editme/`
Use for workspace governance, editor constraints, routing rules, archive policy, and file-placement policy.

Current role:
- `rules.md`: human-facing editing rules
- `rules.json`: machine-readable editing rules
- `link-index.json`: generated link/title index
- `project-map.md`: project-specific filing and archive policy

Add files here when the content is about:
- where future documents should go
- what kinds of files should not be created
- archive policy
- naming rules
- operator instructions for experts/agents

### Project root
Use only for active working docs only.

Good candidates:
- current project index
- current decision memo
- current execution plan
- current research synthesis that is still actively edited

Avoid adding root files when the content is only:
- a historical handoff
- a duplicate summary of `deliverables/`
- a catalog of filenames

### `deliverables/`
Use for directly usable assets.

Good candidates:
- templates
- publishable content
- checklists
- forms
- worksheets
- CSVs

Avoid adding extra navigation files here unless they control execution or release order.

## Filing defaults

When unsure, use this order:

1. If it is a rule about how experts should work here -> `.editme/`
2. If it is a current decision or active plan -> project root
3. If it is a directly usable template or content asset -> `deliverables/`
4. If it is historical context -> keep in place and mark as archive/reference in the text

## Current active root policy

- `.` is the active docs root for public guides and workflows.
- `deliverables/` is for directly usable assets, not explanation-only navigation sprawl.
- `.editme/` is the stable home for governance and routing rules.

## Naming guidance

- Prefer kebab-case for new general docs
- Keep existing historical filenames unchanged unless there is a strong migration reason
- Prefer concise names that encode function, not commentary

## Maintenance rule

If a summary/index file stops influencing real execution decisions, treat it as reference material rather than adding more summary around it.
