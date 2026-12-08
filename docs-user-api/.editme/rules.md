---
title: "AI rules"
description: "System rules for AI-assisted editing in this editme workspace."
order: 10
---

# AI rules

Read this file before changing docs content. Keep it in `.editme/rules.md`; it is a hidden system sidecar, not public docs content.

## Start here

- No `docs.config.yml` is active here. Treat `.` as the editable docs tree.
- Machine-readable rules live in `.editme/rules.json`.
- Generated link labels live in `.editme/link-index.json`; use them before inventing internal link text.
- Project-level filing policy lives in `.editme/project-map.md`; read it before creating new governance or index files.
- Use `editme --help` and `editme init --help` when you need supported CLI behavior instead of guessing from raw Markdown files.
- Prefer editme CLI workflows for preview, build, and mount validation before touching generated output.
- If this workspace skipped `editme init`, running `editme` or `editme build` will still create the missing hidden sidecars under `.editme/`.

## What you can change

- Update `docs.config.yml` for site metadata, navigation, built-in sections, and content roots when that file exists.
- Add or edit Markdown and MDX under the configured docs root. In this workspace, the docs root is `.` and the active locale root is `.`.
- Keep filenames in kebab-case.

## Ordering rules

- Every public Markdown or MDX page must keep frontmatter with `title`, `description`, and `order`.
- Use `index.md` as the landing page for a folder.
- Prefer gaps in `order` values such as `10`, `20`, `30`, `40`.
- When you insert a page between siblings, adjust `order` values instead of relying on filename sorting.
- Reorder official-site sections with `templates.<slug>.order` and repeated block items with `blockOrder`.

## Link text rules

- Before you create or rewrite an internal link, look up the target page in `.editme/link-index.json`.
- When the index entry has a frontmatter `title`, copy that exact visible title into the Markdown link text.
- If the target page title is reader-facing Chinese or any other localized label, keep that label in the link text instead of falling back to the English filename or slug.
- If the target page is missing a `title`, add the frontmatter title first, regenerate or reread `.editme/link-index.json`, then write the link.

## Boundaries

- Do not add React, TSX, local `component` paths, or local `template` paths to `docs.config.yml`.
- Do not move this file into `.`, `reference/`, `blog/`, or `news/`.
- Do not edit generated output to satisfy a content request: `dist/`, `build/`, `.next/`, and `node_modules/`.
- Do not move internal planning notes or private implementation details into public docs.
- Use `.` for guides and workflows. Use `reference/` for API, config, schema, or lookup-style material.

## CLI workflow

1. Preview locally with `editme .`.
2. Read command help with `editme --help` and `editme init --help`.
3. Build static output with `editme build . --out dist`.
4. Validate mounted output with `editme mount check dist/html --base-path / --canonical https://example.com`.

## Ignore while editing

- Ignore dependency and build folders unless the task is tooling work.
- Ignore `.env` and `.env.local` unless the task is environment setup.
- Ignore embedded runtime internals and generated artifacts when the task is ordinary content work.
