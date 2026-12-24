# Land on main

This repository lands changes straight on `main`, with no pull request. A
landing is one push of finished commits through `land`. `land` rebases your
branch onto `origin/main`, runs the gate that `land.toml` names, and pushes.
Your work ends when `land` pushes. After that, CI on `main` runs the
repository's full checks, and the repository may review what landed and repair
a red `main` (`land guide review`, `land guide sheriff`).

These steps hold in every repository that lands with `land`. A repository
adopts `land` with `land init`, which writes `land.toml` and the two lines of
guidance that point here. The repository's own guidance names its checks, its
review skills, and anything it adds to a step. Where the two disagree, the
repository's guidance wins.

## Branch

Work on a private, short-lived branch from the latest `main`. Never open a
pull request from it, and never push it under its own name.

```bash
git fetch origin main && git switch -c <name> origin/main
```

Rebase onto `origin/main` at the start of every step. Land each slice as soon
as it works, because commits held back on a branch collect conflicts. Land
unfinished work unwired, or behind a setting that is off by default.

## Commit

Write each commit message for a reader of `main`: state what changed and why.
When a slice adds code that nothing uses yet, say in one line what will use it
and which plan or seed names it. When a commit fixes a registered bug (from a
review message or `land bugs --open`), add a `Fixes-Bug: <id>` trailer in the
commit's trailer block (repeatable, one per bug) so landing closes it
automatically; you can also pass `land --fixes <id>`.

Commit as yourself. `land` refuses commits whose author differs from your
global git identity, and prints how to fix them. To commit under another
identity, pass `git -c user.email=...` on that one command. Never run
`git config` in a linked worktree: it writes to the config that every worktree
of the clone shares.

To change a commit already on your branch, after a review or before a rebase,
commit the change with `git commit --fixup=<commit>`. `land` folds each fixup
into its commit when it rebases. Do not squash by hand: `origin/main` moves
whenever any worktree of the clone fetches or lands, so a commit made with
`git reset --soft origin/main` undoes whatever landed since your last rebase.

## Check

Run the targeted tests that cover the behavior you changed. Then check the
change on every surface it touches (the CLI, the API, the UI) the way a person
or another program uses it. The repository's guidance names those checks and
how to reach each surface. Do not run the full suite by hand: the gate runs
before the push, and CI runs the full check on `main` after it.

Capture evidence for the note while you check, because the change is already
running in front of you. [Show the change](#show-the-change) says what to
capture. When the change replaces something a person sees, capture it on
`origin/main` too, with the same screen and data, so the two compare cleanly.

## Review

Review the slice before it lands. Scale the review to the risk of the slice:

| Slice                                                                   | Review                                                             |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------ |
| A trivial one-liner, or a clean revert                                  | none                                                               |
| Docs, agent guidance, prompts or help text only                         | the repository's review skills that cover the change               |
| Any other change                                                        | the repository's review skills and one adversarial reader          |
| Risky: concurrency, process lifecycle, migrations, wire protocols, auth | the repository's review skills and up to three adversarial readers |

An adversarial reader looks for defects that a user or a later landing would
hit. Give each reader of a risky slice its own scope:

- Correctness: edge cases, concurrency, restarts, other platforms, and what
  the user sees.
- Every surface: the parallel paths the change must reach. These include other
  entry points, clients, platforms, wire contracts, docs, and the way back out
  of anything new.
- Extra machinery: each new layer, option, fallback, cache, or copy of state,
  and the current requirement that it serves.

Run each reader independently. Give it only the diff
(`git diff origin/main...HEAD`), what the slice is for, and the guidance the
slice names. Readers report findings; they do not edit files.

When every reader reports back, merge duplicate findings and verify each one
against the code. Fix the findings that stand, check the fixes as in Check,
and commit. Settle uncertain findings yourself, or ask.

## Note

Write the note in `.land/note.md`. People learn the system from these notes
instead of from the code. They read each one cold on a web feed, and they know
the product but not this diff or its plan. The feed draws Mermaid and plays
clips inline.

Start with what works differently now, in short sentences, not a commit summary
("Adds...", "Fixes..."). Then explain why, how the changed part works, and
any boundary or trade-off. Use a name from the code only after saying what it is
in plain words. Skip noun stacks, bold-labeled inventories, file tours, test
logs, and commit history.

- Dense: "Adds silent pushes gated on `push_silent`, a persisted `sent_pushes`
  ledger, and `Push.reconcile` on open."
- Clear: "Dismissing an alert on desktop now removes it from your phone. The
  server tracks active alerts and sends a silent push to clear them. Opening
  the app catches any it missed."

### Show the change

Show what changed instead of only describing it. When behavior and structure
both change, include a capture and a diagram:

| What changed                                                  | Show                                                      |
| ------------------------------------------------------------- | --------------------------------------------------------- |
| How it looks: screen, layout, wording, color                  | a screenshot; before and after when replacing something   |
| How it responds: focus, keys, hover, drag, scroll, a UI flow  | a GIF or video                                            |
| What a command prints or refuses                              | a recording, or the command and key lines in a code block |
| Which parts exist, what owns what, or what calls what         | a Mermaid `flowchart`                                     |
| Message order or races across processes, clients, or services | a Mermaid `sequenceDiagram`                               |
| States something moves through                                | a Mermaid `stateDiagram-v2`                               |
| Stored data, schemas, or wire types and how they relate       | a Mermaid `erDiagram` or `classDiagram`                   |
| Speed, memory, or size                                        | a before-and-after table saying how you measured          |
| Only a small internal fix, rename, test, or doc edit          | prose alone                                               |

- Draw enough context to show where the change fits, using the same names as
  your prose. Draw before and after when a boundary or flow moves.
- Walk through one real case when behavior is subtle: what goes in, what each
  part does, and what comes out.
- Show the product, not tests. Passing tests teach a reader nothing, so
  "covered by tests" is no reason to skip evidence.
- Say what to look at above each picture, clip, or diagram. The feed does not
  show image alt text.
- Keep clips on the action: start just before and stop once the result shows.
  Use realistic content, not an empty screen.
- Leave out private data: a public repository's landings are visible to
  everyone.
- When a capture must come later (such as from another platform), say what is
  missing and who will add it with `land evidence`.

### Attach media

Media needs a `feed` in `land.toml`. Without one, use diagrams, tables and code
blocks. Capture **before** you tear down any test instance, and capture again
anything a review fix changes.

- **Already have captures from Check?** Any local `png`, `jpg`, `jpeg`, `gif`,
  `webp`, `mp4`, or `webm` file works, wherever it is on disk. Link it in
  `.land/note.md`, right below the line that explains it. `land --media <file>`
  (repeatable) adds it at the end of the note with no explaining line.
- **Need to record a fresh clip?** When `land.toml` sets a `record` command, run
  `land record [args]`. It runs that command, saves new captures in
  `.land/media/`, and prints the markdown lines to paste into `.land/note.md`.
- **Adding media after the push** (for example from another platform or a
  post-landing check)? Run
  `land evidence <sha> <file>... [-m "<summary>"] [--title "<title>"]`.

`land` adds `.land/` to the clone's `.git/info/exclude`, so the note and files
in `.land/media/` are never committed and never trigger the untracked-file
check. To keep the note elsewhere, pass `--note <file>` to `land`.

Before the gate runs, `land` rewrites each local media link to its feed address
and lists the file in `landing.json`. After the push it uploads each file, then
deletes the uploaded copies in `.land/` and leaves files elsewhere alone. A file
that fails to upload waits in an outbox on your machine, and the next `land` in
any repository sends it, so a feed outage never blocks a landing.

`land` pushes the note beside `main` in the landing ref `refs/landings/<head>`
and deletes the note file after the push. If `land` stops before the push, the
note stays for the next attempt. A note cannot change after it lands; use
`land evidence` for follow-up media.

## Land

```bash
land
```

`land` stops before the push in these cases and says why:

- Your worktree has uncommitted changes. Commit or stash them.
- Your worktree has untracked files that git does not ignore. The gate runs in
  the worktree and must see only what lands. Commit, remove, or ignore each
  listed file, then run `land` again.
- A commit's author differs from your global git identity. Fix the commits as
  the message says.
- Your branch's files match an older `main` commit more closely than the
  `main` commit it branched from, so it undoes the commits between them.
  `land` checks this before it rebases, names that commit and the command
  that rebuilds your landing on it. To undo them on purpose, name each one in a
  commit message.
- The rebase onto `origin/main` conflicts. When `land.toml` names a `resolve`
  command (for example to regenerate generated files), `land` runs it first
  and continues the rebase if it resolves and stages the conflicts. On any
  other conflict, `land` aborts the rebase, leaves your branch as it was, and
  names the conflicted files and the rebase to run. That rebase folds fixups
  as `land` does. Run it, resolve the conflicts, rerun the checks the
  resolution touches, and run `land` again.
- The note or `--media` links a missing file, an unsupported file type, a
  recording over 200 MB, or a local recording when `land.toml` names no `feed`.
- `.land/media/` holds recordings not linked in the note, commits carry an
  `Attn-Seed:` with fresh unlinked media artifacts, or the diff touches a path
  matching `visual_paths` in `land.toml` with no media attached. Attach media
  with `--media <file>` (or link it in `.land/note.md`), or pass
  `land --no-media "<reason>"` when nothing a person sees or does changes, or
  the note shows it in a diagram or code block instead. A change to focus, keys
  or hover is one a person sees, even when no pixel of the layout moves.
- `land.toml` sets `require_note = true` and no note (or `--media`) was given,
  or `evidence_check` exits non-zero.
- The gate fails. `land` pushes nothing, records the failure for this diff's
  patch-id, and exits with the gate's status. Never re-run the gate or a
  failing test blindly hoping it passes: `land` refuses a second run on the
  same unchanged diff until you either change the diff or acknowledge a
  diagnosed, owned flake. To triage a failing test, even in code you did not
  touch:
  1. Read the failure output and the failing test and product code. Do not
     dismiss a failure as a timing race, host load, or unrelated from its
     name alone.
  2. Check whether a newer commit on `origin/main` already fixed the failure.
     If one did and your diff stays unchanged, run
     `land --ack-flake <test> --owner <fix-sha>`.
  3. Otherwise, run a paired reproduction (`5` to `10` runs, or under a race
     detector) on `HEAD` and on `origin/main` in a scratch worktree. Never
     treat a single passing rerun as proof of a flake.
  4. If it fails only on `HEAD` or more often on `HEAD` than on `origin/main`,
     your change caused or worsened it: fix it before landing.
  5. If it fails on `origin/main` at the same rate, or if both checkouts pass
     all runs while history or the trace shows an existing flake outside your
     change, fix the root cause cleanly when the fix is small and within your
     scope (in its own commit or a separate landing from `origin/main`),
     without widening assertions, adding retries, or raising timeouts.
     Otherwise attach your traced diagnosis (failing line, root mechanism,
     paired counts) to an active tracking issue or seed with an owner, then
     run `land --ack-flake <test> --owner <issue-or-seed>`.

Every landing pushes `main` and `refs/landings/<head>` in one atomic push, so
both move or neither does. The ref's commit holds `landing.json` (what `land`
knew at the push) and `note.md` when you wrote one.

When `main` moves while the gate runs, `land` rebases and pushes without
running the gate again, and prints
`land: main moved after the gate ran on <commit>`. Your checks still count;
name that commit in your report.

When `land.toml` names a `recheck` command, `land` runs it on the rebased
commits before that push, and again if `main` moves while it runs. If it
fails, `land` pushes nothing and exits with its status. The merged result
failed: your change, the commits that arrived, or the two together. `land`
prints the `git log` command that lists what arrived. Your branch already sits
on the new `main`, so fix the result there and run `land` again. It runs the
recheck again until it passes. When the new
`main` fails the same command without your commits, report that instead of
working around it.

The first `land` or `land init` in a clone installs a `pre-push` hook that
refuses a plain `git push` to `main` (and a `prepare-commit-msg` hook for attn
trailers), unless the clone manages its own hooks via `core.hooksPath`. Use
`git push --no-verify` only when `land` cannot run, and only after you run the
gate yourself.

## Report

Report where the work was asked for:

- the landed commits from `land: push   main is at <commit>`, and the commit
  the gate ran on when `main` moved
- the landing address from `land: feed   <address>`, and any recording `land`
  says waits in the outbox
- what you checked, on which surface, with the evidence
- the review: which readers ran, the confirmed findings you fixed, and the
  findings you refuted
- any acknowledged flake (`--ack-flake` and its `--owner`)

## After the push

Do not watch CI on `main` unless the repository's guidance asks you to.

### Respond to reviews and sheriff notices

A reviewer or the sheriff may send you a finding to fix or notify you that
your commit was reverted because it broke `main`. Fix it the same way you
landed it: start a new branch from `origin/main`, make the fix, check it, and
land it with `land`. To land reverted work again, run
`git revert <revert sha>` on that branch first, fix the underlying problem,
and land. Report the fix to whoever notified you.

When a person leaves post-landing review comments on the feed:

1. Read the full context with `land show <sha-or-url>` (prints the landing
   note, open comments with surrounding diff hunks, and registered bugs), or
   list open comments across the repository with `land comments --open`.
2. Fix the issue on a new branch from `origin/main` and land it with `land`.
3. Close the loop by marking each addressed comment resolved:
   `land comments resolve <id> --by <fix-sha>`.

### Record bugs you trace

When you diagnose a bug caused by an earlier commit `<culprit>`, record it on
the feed so humans and future agents can trace regressions in that area:

```bash
land bug <culprit> --title "<summary>" --severity p0|p1|p2 [--location path:line] [--fixed-by <fix-sha>]
```

`land bug` prints the bug's short id (`land: id <id>`). When you land a fix for
an open bug, include `Fixes-Bug: <id>` in the commit's trailer block (or pass
`land --fixes <id>`) so the landing closes that bug on push. To close a bug
whose fix already landed without a trailer, run:

```bash
land bug resolve <id> --by <fix-sha>
```

Inspect past regressions in an area before editing it with
`land bugs --path <prefix>` or `land bugs --open`. For private repositories,
check token setup with `land auth status` (`LAND_FEED_TOKEN` or
`land auth token <token>`).
