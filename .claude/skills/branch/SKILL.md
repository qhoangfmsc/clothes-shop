---
name: branch
description: Start a new feature, fix or refactor on its own branch from the latest main. Use when the user types /branch or asks to start work on something new ("làm chức năng X", "sửa lỗi Y", "tách nhánh").
---

# branch skill (clothes-shop)

Full procedure: **`.agent/skills/14-git-workflow.md`** (section `/branch`). Flow: `main → <type>/<slug> → PR → main`; the finishing command is `/deploy`.

1. Working tree must be clean (else ask: carry over, commit or stash). `git fetch origin`, switch to `main`, `git pull --ff-only`.
2. Name the branch `<feat|fix|refactor|docs|chore|test>/<english-kebab-slug>` (max 40 chars) from the user's description; never overwrite an existing branch. `git switch -c <name>`; do not push yet.
3. Then do the work the user described, following `CLAUDE.md` (spec → test → code → docs, small commits with the `Co-Authored-By` trailer). Reply in Vietnamese with the branch name and what you will do first.
