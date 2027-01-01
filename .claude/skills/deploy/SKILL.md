---
name: deploy
description: Finish the current feature branch and ship it - run every CI gate locally, push, open the PR into main, wait for CI, merge, confirm Vercel. Use when the user types /deploy or says the work is done and should go live ("xong rồi", "đưa lên", "deploy giúp tôi").
---

# deploy skill (clothes-shop)

Full procedure: **`.agent/skills/14-git-workflow.md`** (section `/deploy`). Merging into `main` makes Vercel deploy by itself; there is no manual deploy step.

1. Must be on a feature branch with a clean tree; `git add` only this work's files. Run what CI runs, stop at the first failure and fix the root cause (no skipping, no `retry`, no `--no-verify`): i18n, conventions, docs, quality (full and `--changed --base=origin/main`), typecheck, lint, `CI=1 yarn test:coverage` in the background.
2. `git fetch`, merge `origin/main` into the branch, `git push -u origin <branch>` (never force, never to `main`). `gh pr create --base main` with the description file in the scratchpad.
3. `gh pr checks <n> --watch`. A job `queued` with no steps for 15 min: check githubstatus.com, cancel + rerun once; still queued after another 15 min: stop and report to the owner (never wait forever, never merge unverified, never `--admin`). A new page's e2e must skip itself on a 404 target (CI tests the deployed site). Red: `gh run view <id> --log-failed`, read the real log before concluding, fix the cause, push again (max 3 rounds). Merge only when every GitHub Actions job is green: `gh pr merge <n> --merge --delete-branch` (merge commit, never squash, never `--admin`). A red Vercel Preview does not block but must be reported with its reason.
4. After the merge: pull `main`, wait for CI on `main` and read the Vercel Production status; a red `main` is fixed first, on a new branch. Stop and ask on unfixable red gates, merge conflicts, or anything outside this flow. Report in Vietnamese ending with a short **"Vì sao"** note.
