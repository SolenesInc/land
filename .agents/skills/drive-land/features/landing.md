# Landing

You finish commits on a private branch, write a note for the readers of `main`
if you like, and run `land`. It puts the commits on top of the latest `main`,
runs the repository's gate, and pushes `main` with the landing ref
`refs/landings/<head>`, whose commit holds `landing.json` and the note. When something is
wrong it stops before the push, says what to do, and leaves your branch as it
was.

## Sub-features

- `land-push` rebases, runs the gate, pushes, and prints one line for the gate
  and one for the push.
- `land-fold` folds each `fixup!` commit (made with
  `git commit --fixup=<commit>`) into the commit it fixes when it rebases, so
  `main` gets the fixed commit alone. A `squash!` commit folds too, and keeps
  both messages. It rebases with `--interactive --autosquash` and takes the
  todo as written, because git before 2.44 ignores `--autosquash` without
  `--interactive`. A commit whose change `main` already holds drops out, as
  in a plain rebase (`--empty=drop`). The conflict and stop messages name this
  rebase as a command to run by hand.
- `land-ref` pushes `main` and `refs/landings/<head>` in one atomic push. The
  ref's commit holds `landing.json`: version 1, `land`'s version, the base,
  the head, the gate's command, seconds and the commit it ran on, and the
  `recordings` the note links, empty without one; see [Feed](feed.md).
- `land-note` picks up `.land/note.md`, prints `land: note   .land/note.md`,
  puts it in the landing ref as `note.md`, and deletes it after the push. It
  keeps the note when `land` pushes nothing. A note that links recordings
  prints `, 1 recording` after the path; see [Feed](feed.md).
- `land-note-flag` takes the note from the file `land --note <file>` names,
  and fails with `land: --note <file>: no such file` before the gate when it
  is missing. A note git tracks is refused, because `land` deletes the note
  after the push.
- `land-media-flag` attaches one or more local media files with repeatable
  `land --media <file>`, appending feed links to the pushed note (or creating a
  note from them when none exists), deduping files already linked in the note,
  and uploading them after push.
- `land-evidence-guards` refuses before the gate (when `feed` is configured and
  `--no-media` is not passed) if `.land/media/` holds unlinked recordings, if
  an `Attn-Seed:` trailer on `base..HEAD` has fresh unlinked media artifacts,
  or if `base..HEAD` touches `visual_paths` with 0 recordings. Passing
  `land --no-media "<reason>"` satisfies these guards, prints
  `land: media  none (--no-media: <reason>)`, and writes `noMediaReason` into
  `landing.json`. `require_note = true` refuses when no note or `--media` is
  present, and `evidence_check` runs a custom pre-gate shell check.
- `land-exclude` adds `.land/` to the clone's `.git/info/exclude` once, so a
  note is never an untracked file.
- `land-gate-env` gives the gate `LAND_BASE`, the `main` commit the landing
  sits on, and `LAND_HEAD`, the commit it pushes.
- `land-nothing` prints `nothing to land` when the branch has nothing ahead of
  `main`.
- `land-gate-fails` pushes nothing, records the failure against the diff's
  patch-id under `<git-common-dir>/land-failures/`, and exits with the gate's
  status.
- `land-retry-guard` refuses to re-run the gate on the same unchanged diff
  (even after a rebase onto a newer `main`) unless the caller changes the diff
  or passes `--ack-flake <test> --owner <ref>`, which prints
  `land: flake  <test> (owner <ref>)` and writes `acknowledgedFlake` into
  `landing.json`. A gate killed by a signal writes no failure record.
- `land-fixes` collects `Fixes-Bug: <id>` commit trailers in the landed range
  and any repeatable `land --fixes <id>` flags, writes `fixesBugs` into
  `landing.json`, and prints `land: fixes  <ids>` after the push.
- `land-untracked` refuses while the worktree holds an untracked file that git
  does not ignore, and names it.
- `land-uncommitted` refuses while a tracked file has uncommitted changes.
- `land-author` refuses a commit whose author is not the global git identity,
  and names it.
- `land-conflict` aborts a rebase that conflicts, names the files, and leaves
  the branch as it was. When `land.toml` names a `resolve` command, `land`
  runs it first and continues the rebase if it exits 0 with no unmerged files
  remaining.
- `land-rebase-in-progress` refuses while a rebase is in progress.
- `land-main-moved` rebases and pushes without running the gate again when
  `main` moved while the gate ran, and names the commit the gate ran on.
- `land-recheck` runs the `recheck` command of `land.toml` on the rebased
  commits before that push, and again when `main` moves while it runs. A
  failure pushes nothing, says the merged result failed, and exits with the
  command's status, and the next `land` in the worktree runs it again
  (`refs/worktree/land-recheck` holds the `main` it started from). After 5 lost races `land` stops with `main moved 5 times`.
- `land-stale-base` refuses, before it rebases, a branch whose files are fewer
  away from one of the 100 first-parent commits before its merge-base with
  `main` than from that merge-base, as a `git reset --soft` onto a moved `origin/main` builds it.
  It names that commit, the commits between it and the base that change the
  landing's files, and the command that rebuilds the landing on it. A commit message in the landing that names
  each undone commit by 7 or more hex digits (as `git revert` does) lets it
  land.
- `land-side-by-side` lets lands from several worktrees of one clone run at
  once.
- `land-killed` leaves nothing behind that stops the next land, when a land is
  killed.

## How to get to it

### People

- Run `land` in a clone whose root holds a `land.toml` (`src/main.ts`,
  `src/landing.ts`).
- Run `land --note <file>` to land with a note kept outside `.land/`
  (`src/main.ts`, `src/note.ts`).
- Run `land --media <file>` (repeatable) to attach local images, GIFs, or
  videos directly, or `land --no-media "<reason>"` to record why a change
  landed without media (`src/main.ts`, `src/landing.ts`, `src/media.ts`).
- Run `land --fixes <id>` (repeatable) or include `Fixes-Bug: <id>` in a
  commit's trailer block to mark registered bugs fixed by this landing
  (`src/main.ts`, `src/landing.ts`, `src/schema.ts`).
- Run `land --ack-flake <test> --owner <ref>` to re-run after a gate failure on
  an unchanged diff once the flake is diagnosed and tracked by `<ref>`
  (`src/main.ts`, `src/landing.ts`).

### Agents

- Run the same command. The repository's guidance sends them to `land guide`
  first.

## Driving it

Preconditions:

- A fresh run, `r`. Run the steps in order: each builds on the last.

- **Land.** Run
  `drive.ts r do lander 'echo two >> story.txt && git commit -qam "Second line"'`,
  then `drive.ts r do lander land`. It prints
  `gate ran on <head>, based on <base>`, `land: gate   sh gate.sh   ok in 0s`
  and `land: push   main is at <head>`, and exits 0.
- **Second view.** Run
  `drive.ts r do origin.git 'git log --format="%h %s" main'`. `Second line` is
  on top of `Start`, at the hash `land` printed.
- **The landing ref.** Run
  `drive.ts r do origin.git 'git for-each-ref refs/landings/ && git ls-tree --name-only "refs/landings/$(git rev-parse main)" && git show "refs/landings/$(git rev-parse main):landing.json"'`.
  One ref, named for `main`'s head; its tree lists `landing.json` alone, whose
  `head` is that commit and whose `gate.ranOn` is too.
- **A fixup folds.** Run
  `drive.ts r do lander 'echo folded >> story.txt && git commit -qam "Folded line" && echo "folded, fixed" >> story.txt && git commit -qa --fixup=HEAD && git log --format=%s origin/main..'`:
  it lists `fixup! Folded line` above `Folded line`. Run
  `drive.ts r do lander land`, then
  `drive.ts r do origin.git 'git log --format="%h %s" main && git show main:story.txt'`.
  `Folded line` is on top, with no `fixup!` commit, and `story.txt` ends with
  `folded, fixed`.
- **A note.** Run
  `drive.ts r do lander 'mkdir -p .land && echo "The story has a noted line." > .land/note.md && echo noted >> story.txt && git commit -qam "A noted line"'`,
  then `drive.ts r do lander land`. It prints `land: note   .land/note.md`
  before the gate line, and exits 0. Run
  `drive.ts r do lander 'ls .land; grep -c "^.land/$" .git/info/exclude'`:
  `.land` is empty and the exclude has the line once. Run
  `drive.ts r do origin.git 'git ls-tree --name-only "refs/landings/$(git rev-parse main)" && git show "refs/landings/$(git rev-parse main):note.md"'`:
  `landing.json`, `note.md`, and the sentence.
- **Nothing to land.** Run `drive.ts r do lander land` again. It prints
  `land: nothing to land` and exits 0.
- **A failing gate.** Run
  `drive.ts r do lander 'echo "exit 3" > gate.sh && git commit -qam "A gate that fails" && echo Kept > .land/note.md'`,
  then `drive.ts r do lander land`. It prints
  `land: gate   sh gate.sh   failed with status 3; nothing was pushed` and
  exits 3. The second view still shows `A noted line` on top, and
  `drive.ts r do lander 'cat .land/note.md && rm .land/note.md'` prints
  `Kept`. Put the gate back
  with `drive.ts r do lander 'git reset -q --hard HEAD~1'`.
- **An untracked file.** Run
  `drive.ts r do lander 'echo three >> story.txt && git commit -qam "Third line" && echo scratch > notes.txt'`,
  then `drive.ts r do lander land`. It prints
  `land: the worktree has files the landing does not contain, so the gate could pass because of them:`,
  then `notes.txt`, then
  `Commit, remove or ignore them, then run land again.`, and exits 1.
- **An uncommitted change.** Run
  `drive.ts r do lander 'rm notes.txt && echo draft >> story.txt'`, then
  `drive.ts r do lander land`. It prints
  `land: commit or stash your changes first` and exits 1.
- **Another author.** Run
  `drive.ts r do lander 'git checkout -q story.txt && echo four >> story.txt && git -c user.email=someone@example.com commit -qam "By someone else"'`,
  then `drive.ts r do lander land`. It prints
  `land: these commits are not authored by your global git identity, lander@example.com:`
  and the commit with `someone@example.com`, and exits 1. Drop the commit with
  `drive.ts r do lander 'git reset -q --hard HEAD~1'`.
- **A conflict.** Run `drive.ts r clone other`, then
  `drive.ts r do other 'echo theirs >> story.txt && git commit -qam "Their line" && git push -q origin HEAD:main'`,
  then `drive.ts r do lander land`. It prints
  `land: rebasing onto origin/main conflicts in:`, then `story.txt`, then
  `Rebase with GIT_SEQUENCE_EDITOR=true git rebase --interactive --autosquash --empty=drop origin/main, then run land again.`, and exits 1. Run
  `drive.ts r do lander 'git status --short --branch && git log --format=%s -1'`:
  the branch is `work`, ahead 1 and behind 1, with no file listed, and its last
  commit is still `Third line`. Then run
  `drive.ts r do lander 'git reset -q --hard origin/main'`.
- **Main moves while the gate runs.** Run
  `drive.ts r do other 'echo more > other.txt && git add other.txt && git commit -qm "Their file"'`,
  then
  `drive.ts r do lander 'echo "git -C ../other push --quiet origin HEAD:main" > gate.sh && echo four >> story.txt && git commit -qam "Fourth line, and a gate during which main moves"'`,
  then `drive.ts r do lander land`. The gate itself pushes `Their file`. `land`
  prints the gate line, `land: push   main is at <head>`, and
  `land: main moved after the gate ran on <commit>; pushing without running it again`,
  and exits 0. The second view shows the lander's commit on top of
  `Their file`.
- **A recheck when main moved.** In a fresh run, `k`, run
  `drive.ts k clone other`, then
  `drive.ts k do other 'echo more > other.txt && git add other.txt && git commit -qm "Their file"'`,
  then
  `drive.ts k do lander 'echo "recheck = \"sh recheck.sh\"" >> land.toml && echo "ls; echo \$LAND_CHECKED_BASE..\$LAND_BASE; test ! -f other.txt" > recheck.sh && echo "git -C ../other push --quiet origin HEAD:main" > gate.sh && git add . && git commit -qm "A recheck that their file breaks"'`,
  then `drive.ts k do lander land`. The gate passes and pushes `Their file`.
  The recheck lists `other.txt` beside the lander's files and fails. `land`
  prints `land: main moved after the gate ran on <commit>; running recheck instead`,
  then `land: recheck sh recheck.sh   failed with status 1; nothing was pushed`
  and what arrived, and exits 1. The second view shows `Their file` on top.
  Run `drive.ts k do lander land` again: nothing moves this time, and the
  recheck still runs, fails and exits 1.
  Then run
  `drive.ts k do other 'git commit -q --allow-empty -m "Moved again"'` and
  `drive.ts k do lander 'echo "ls" > recheck.sh && git commit -qam "A recheck that passes" && land'`:
  it prints `land: recheck sh recheck.sh   ok in 0s`, exits 0, and the second
  view shows the lander's commits on top of `Moved again`.
- **A squash onto a moved main.** Run
  `drive.ts r do lander 'echo mine > mine.txt && git add mine.txt && git commit -qm "Mine" && echo "mine, reviewed" > mine.txt && git commit -qam "Review fix"'`,
  then
  `drive.ts r do other 'git pull -q origin main && echo moved > moved.txt && git add moved.txt && git commit -qm "Moved main" && git push -q origin HEAD:main'`,
  then
  `drive.ts r do lander 'git fetch -q origin && git reset -q --soft origin/main && git commit -qm "Mine, squashed" && land'`.
  It prints `land: <head> looks built on <older> (1 file apart), not on its
parent <base> (2 files apart), so it undoes:`, then `Moved main`, then the
  `git reset --soft <older> && git commit -C <head> && land` line, prints no
  gate line, and exits 1. The second view still shows `Moved main` on top. Run
  the printed command: it lands, and the second view shows `Mine, squashed` on
  top of `Moved main`, with `moved.txt` still on `main`.
- **Main moves on after the squash.** Run
  `drive.ts r do lander 'echo again > mine.txt && git add mine.txt && git commit -qm "Again"'`,
  then
  `drive.ts r do other 'git pull -q origin main && echo two > moved-two.txt && git add moved-two.txt && git commit -qm "Moved again" && git push -q origin HEAD:main'`,
  then
  `drive.ts r do lander 'git fetch -q origin && git reset -q --soft origin/main && git commit -qm "Again, squashed"'`,
  then
  `drive.ts r do other 'for f in later-one later-two; do echo later > $f.txt && git add $f.txt && git commit -qm "Later $f"; done && git push -q origin HEAD:main'`,
  then `drive.ts r do lander land`. It still refuses, naming the commit before
  `Moved again` and `Moved again` as undone, prints no gate line, and exits 1.
  The second view shows `Later later-two` on top. A check after the rebase
  would miss this: the later commits' files count against the older commit.
- **Media and evidence guards.** In a fresh run, `m`, make origin look like
  GitHub and name the feed and a visual path, as [Feed](feed.md)'s Join step
  does (`land` refuses a local recording when origin is not on GitHub).
  Replace `m` in the path with the run's id:
  `drive.ts m do lander 'git config remote.origin.url git@github.com:SolenesInc/demo.git && git config url./tmp/land-drive/m/world/origin.git.insteadOf git@github.com:SolenesInc/demo.git && printf "feed = \"http://127.0.0.1:%s\"\nvisual_paths = [\"ui/**\"]\n" "$(cat ../feed-port)" >> land.toml && git commit -qam "Join the feed, with visual paths"'`,
  then `drive.ts m feed lander land`: it lands. Run
  `drive.ts m do lander 'mkdir -p ui && echo panel > ui/panel.ts && git add ui && git commit -qm "A panel"'`,
  then `drive.ts m feed lander land`. It prints
  `land: this landing changes visual paths declared in land.toml, with no media attached:`,
  then `ui/panel.ts`, prints no gate line, and exits 1. Run
  `drive.ts m feed lander 'echo shot > ../shot.png && land --media ../shot.png'`.
  It prints `land: note   (from --media), 1 recording`, the push and
  `land: media  1 recording uploaded`, and the landing ref's `note.md` links
  the feed address of `shot.png`. Run
  `drive.ts m do lander 'echo other > ui/panel.ts && git commit -qam "Panel refactor"'`,
  then `drive.ts m feed lander 'land --no-media "refactor only"'`. It prints
  `land: media  none (--no-media: refactor only)` and lands, and the landing
  ref's `landing.json` holds `"noMediaReason": "refactor only"`.
- **Proof.** The saved output of each `land`, with its exit status, the
  second view after the first landing, the failing gate and the last landing,
  and the landing refs read from `origin.git`.

## Contexts

- **Several worktrees of one clone.** Each land fetches into a ref of its own
  worktree and pushes to the remote's URL, so two lands write no shared ref.
  When their pushes race, the remote refuses one, which rebases, writes a new
  landing commit for its new head, and pushes again. The refused push wrote
  no landing ref, because the push is atomic. The test holds both gates on FIFOs to force the race. A drive from
  two terminals proves that both land, not that they raced.
- **The repository's own configuration.** See [Declaration](declaration.md).

## Tests

- `test/land.test.ts`: "a landing reaches main", "a second land prints nothing
  to land", "a failing gate pushes nothing, and land exits with the gate's
  status", "an untracked file that the gate depends on stops the landing", "a
  commit by another author is refused", "a conflict stops the landing and leaves
  the branch as it was", "a fixup commit lands folded into the commit it fixes",
  "a fixup commit lands folded after main moved between the fixup and land", the
  five tests whose names hold "recheck", "a
  fixup of the first of two commits lands as two commits, with the fix in the
  first", "a commit that main already holds drops out of the landing, and the
  rest lands", "main moving after the gate still lands, and land names the
  commit the gate ran on", "two lands from two worktrees of one clone both
  land", "a land that is killed mid-landing does not stop the next land", "a
  landing with a note pushes main and its landing ref in one push, then deletes
  the note", "a landing without a note pushes a landing ref that holds
  landing.json alone", "land --note lands the note in the file it names", "land
  --note with no such file pushes nothing", "a failing gate keeps the note and
  pushes no landing ref", "land adds .land/ to the clone's exclude once, for
  every worktree", "land refuses to re-run a failed gate on an unchanged diff
  until the diff changes or --ack-flake and --owner are passed", "land failure
  guard ignores signal-killed gates and user diff.external config", "land
  rejects invalid, duplicate, or unpaired --ack-flake and --owner flags", "a
  note that git tracks is refused, because land would delete it", "a squash onto
  a moved main is refused even after main moves on before land", "a branch
  squashed onto a moved main is refused before the gate, naming what it undoes
  and how to rebuild it", "the rebuild command a stale-base refusal prints lands
  the change without undoing anything", "a landing that undoes an older commit
  with git revert lands", "a landing whose message names the commit it undoes by
  a 7-digit sha lands", "resolve in land.toml resolves generated-file rebase
  conflicts and aborts on real conflicts", "land --media attaches local files to
  a note or synthesizes one, deduplicates, and keeps files outside .land/",
  "land refuses unlinked .land/media/ files, visual_paths without media,
  require_note, and failing evidence_check before the gate", "land refuses when
  an Attn-Seed trailer has fresh unlinked media, and ignores artifacts older
  than the seed's last landing", "parseAttnSeedTrailers reads only the git
  trailer paragraph and deduplicates".

## Gotchas

- No test or recipe covers `land-uncommitted` or `land-rebase-in-progress`
  beyond the step above. Drive them when you change the checks at the top of
  `land` in `src/landing.ts`.
- `land-fold` relies on `--interactive`, because git before 2.44 ignores
  `--autosquash` without it (attn-linux and landing-runner run 2.43). Run the
  fold tests under that git when you change the rebase, for example in an
  `ubuntu:24.04` container.
- `land` rewrites your branch when it rebases. After a landing, the lander's
  hashes differ from the ones before it whenever `main` had moved.
- The last step lands a `gate.sh` that pushes from `../other`. End the run
  there, or put `gate.sh` back before you drive anything else in it.
- Working but wrong: a gate that passes because of a file the landing does not
  contain. `land-untracked` exists for this. If you weaken it, drive a gate of
  `test -f <untracked file>` and check that nothing lands.
- Working but wrong: `land` exits 0 after a push that did not reach `main`.
  Always read `main` from `origin.git`.
- Working but wrong: a landing ref for a head that never reached `main`. It
  happens only if the push stops being atomic. Count the refs under
  `refs/landings/` on `origin.git` against `main`'s landed heads after a
  retry, as the two-worktrees test does.
- A clone does not fetch `refs/landings/*`. Read landing refs on
  `origin.git`, never in a clone.
