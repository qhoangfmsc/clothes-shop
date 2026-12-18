---
name: deploy
description: Finish the current feature branch and ship it - run every CI gate locally, push, open the PR into main, wait for CI, merge, confirm Vercel. Use when the user types /deploy or says the work is done and should go live ("xong rồi", "đưa lên", "deploy giúp tôi").
---

# deploy skill (clothes-shop)

Full procedure: **`.agent/skills/14-git-workflow.md`** (section `/deploy`). Merging into `main` makes Vercel deploy by itself; there is no manual deploy step.

1. Must be on a feature branch with a clean tree. Run what CI runs, stop at the first failure and fix the root cause (no skipping, no `retry`): i18n, conventions, docs, quality (full and `--changed --base=origin/main`), typecheck, lint, `CI=1 yarn test:coverage` in the background.
2. `git fetch`, bring the branch up to date with `main`, `git push -u origin <branch>` (never force). Open the PR into `main` (`gh` if installed, else give the compare URL with the title and description ready).
3. Wait for CI via the public Actions API for the head sha; red means read the job annotations, fix, push again. Merge only when green, with a merge commit, never push to `main` directly. Without `gh`, ask the user to press Merge and wait.
4. After the merge: `main` pulled, CI on `main` and the Vercel commit status checked, branches deleted. Stop and ask on red gates that cannot be fixed, rebase conflicts, or anything outside this flow. Report in Vietnamese ending with a short **"Vì sao"** note.
