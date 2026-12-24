import { existsSync } from "node:fs"
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises"
import { constants } from "node:os"
import { isAbsolute, join } from "node:path"
import { Effect } from "effect"
import { readDeclaration } from "./declaration.ts"
import { LandFailed } from "./failure.ts"
import { git, gitOk, gitWith, run, succeeds } from "./git.ts"
import { deleteNote, findNote } from "./note.ts"
import { excludeLandDir, landDir } from "./land-dir.ts"
import { githubRepository, landingAddress } from "./feed.ts"
import {
  findUnlinkedLandMedia,
  findUnlinkedSeedMedia,
  listed,
  matchVisualPaths,
  plural,
  readNoteMedia,
  recordSeedLanding,
  uploadRecordings,
} from "./media.ts"
import { drain } from "./outbox.ts"
import { parseFixesBugTrailers, type LandingRecord } from "./schema.ts"
import { version } from "../package.json"

const maxAttempts = 5
const maxResolveSteps = 100
// How far back land looks for the main commit a landing was built on. On oma's worktree
// reflogs, a hand squash onto a moved origin/main reached 62 first-parent commits behind
// (seed s-7y299x, F6). One log of 100 commits takes about 40 ms on attn.
const undoWindow = 100

const say = (line: string) => Effect.sync(() => console.log(`land: ${line}`))
const warn = (line: string) => Effect.sync(() => console.error(`land: ${line}`))

const short = (rev: string) => gitOk("rev-parse", "--short", rev)

// What land knows of the remote branch. The ref is per worktree, so two lands of one
// clone never write the same ref and need no queue between them.
const landRef = (main: string) => `refs/worktree/land/${main}`

const rebasing = Effect.gen(function* () {
  for (const state of ["rebase-merge", "rebase-apply"]) {
    if (existsSync(yield* gitOk("rev-parse", "--git-path", state))) return true
  }
  return false
})

// Keep origin/main current for the lander. Only move it forward, and leave it when
// another land of the clone is writing it.
const advanceTracking = (main: string, commit: string) =>
  Effect.gen(function* () {
    const tracking = `refs/remotes/origin/${main}`
    const known = yield* git("rev-parse", "--verify", "--quiet", tracking)
    if (known.status !== 0) {
      yield* git("update-ref", tracking, commit, "")
    } else if (known.out !== commit && (yield* succeeds("merge-base", "--is-ancestor", known.out, commit))) {
      yield* git("update-ref", tracking, commit, known.out)
    }
  })

const fetchMain = (main: string) =>
  Effect.gen(function* () {
    yield* gitOk("fetch", "--quiet", "--refmap=", "origin", `+refs/heads/${main}:${landRef(main)}`)
    const fetched = yield* gitOk("rev-parse", landRef(main))
    yield* advanceTracking(main, fetched)
    return fetched
  })

const refuseCommitsByAnotherAuthor = (main: string) =>
  Effect.gen(function* () {
    const author = (yield* git("config", "--global", "--includes", "--get", "user.email")).out
    if (author === "") return
    const log = yield* gitOk("log", "--format=%h %ae %s", `${landRef(main)}..HEAD`)
    const others = log
      .split("\n")
      .filter((line) => line !== "" && line.split(" ")[1] !== author)
      .map((line) => `  ${line}`)
    if (others.length === 0) return
    return yield* new LandFailed({
      message: `these commits are not authored by your global git identity, ${author}:
${others.join("\n")}
See which config set the identity with git config --show-origin user.email. If it is not yours, remove it. Then fix these commits with git rebase origin/${main} --exec 'git commit --amend --no-edit --reset-author' and run land again.`,
    })
  })

const runResolve = (resolve: string, root: string, base: string) =>
  Effect.promise(async () => {
    const child = Bun.spawn(["sh", "-c", resolve], {
      cwd: root,
      stdio: ["inherit", "inherit", "inherit"],
      env: { ...process.env, LAND_BASE: base },
    })
    await child.exited
    return child.exitCode
  })

// The rebase land runs, folding fixups into the commits they fix. Before git 2.44,
// --autosquash works only with --interactive. The todo and any squash! message are taken
// as written, and a commit that main already holds is dropped, as a plain rebase does.
const rebaseArgs = ["rebase", "--interactive", "--autosquash", "--empty=drop"]
const rebaseEnv = { GIT_SEQUENCE_EDITOR: "true", GIT_EDITOR: "true" }
// The same rebase as a command to run by hand, to see a conflict or a stop land reports.
const rebaseCommand = (main: string) => `GIT_SEQUENCE_EDITOR=true git ${rebaseArgs.join(" ")} origin/${main}`

const rebaseOntoMain = (main: string, root: string, resolve?: string) =>
  Effect.gen(function* () {
    yield* run(["git", ...rebaseArgs, "--quiet", landRef(main)], rebaseEnv)
    const base = yield* gitOk("rev-parse", landRef(main))
    let steps = 0
    while (yield* rebasing) {
      const conflicted = yield* gitOk("diff", "--name-only", "--diff-filter=U")
      if (resolve !== undefined && conflicted !== "" && steps < maxResolveSteps) {
        steps += 1
        const status = yield* runResolve(resolve, root, base)
        if (status === 0 && (yield* gitOk("diff", "--name-only", "--diff-filter=U")) === "") {
          yield* say(`resolve ${resolve}   ok`)
          yield* run(["git", "rebase", "--continue"], { GIT_EDITOR: "true" })
          continue
        }
      }
      yield* gitOk("rebase", "--abort")
      if (conflicted === "") {
        return yield* new LandFailed({
          message: `rebasing onto origin/${main} stopped; run ${rebaseCommand(main)} to see why`,
        })
      }
      return yield* new LandFailed({
        message: `rebasing onto origin/${main} conflicts in:
${conflicted
  .split("\n")
  .map((file) => `  ${file}`)
  .join("\n")}
Rebase with ${rebaseCommand(main)}, then run land again.`,
      })
    }
    if (!(yield* succeeds("merge-base", "--is-ancestor", landRef(main), "HEAD"))) {
      return yield* new LandFailed({
        message: `could not rebase onto origin/${main}; run ${rebaseCommand(main)} to see why`,
      })
    }
  })

const hookMark = "# Installed by land."

const prePush = (main: string) => `#!/bin/sh
${hookMark} It refuses a plain push to ${main}.
[ "$LAND_LANDING" = 1 ] && exit 0
while read -r _ _ remote_ref _; do
  if [ "$remote_ref" = refs/heads/${main} ]; then
    echo "Land on ${main} with land. To push past it, use git push --no-verify." >&2
    exit 1
  fi
done
exit 0
`

// A port of attn's .githooks/prepare-commit-msg. It exits 0 on every path, so it
// never fails a commit.
const trailerHook = `#!/bin/sh
${hookMark} It adds Attn-Session and Attn-Seed to a commit made in an attn session.
message=$1
[ "$ATTN_INSIDE_APP" = 1 ] || exit 0
command -v attn >/dev/null 2>&1 || exit 0
for replaying in rebase-merge rebase-apply; do
  [ -e "$(git rev-parse --git-path "$replaying")" ] && exit 0
done
[ -n "$(git stripspace --strip-comments <"$message")" ] || exit 0
session=$(attn presence --session-id 2>/dev/null) && [ -n "$session" ] || exit 0
present=$(git interpret-trailers --parse "$message")
set --
printf '%s\\n' "$present" | grep -qi '^Attn-Session:' || set -- --trailer "Attn-Session: $session"
if ! printf '%s\\n' "$present" | grep -qi '^Attn-Seed:' && seeds=$(attn presence --seed-ids 2>/dev/null); then
  for seed in $seeds; do set -- "$@" --trailer "Attn-Seed: $seed"; done
fi
[ $# -gt 0 ] || exit 0
git interpret-trailers --in-place --if-exists addIfDifferent "$@" "$message"
exit 0
`

// Each hook land installs, how land recognizes a repo-owned equivalent, and what a clone goes
// without when land cannot install it.
const hooks = (main: string) => [
  {
    name: "pre-push",
    text: prePush(main),
    handled: (text: string) => text.includes(hookMark) || text.includes("LAND_LANDING"),
    without: `plain pushes to ${main} are not refused`,
  },
  {
    name: "prepare-commit-msg",
    text: trailerHook,
    handled: (text: string) => text.includes(hookMark) || text.includes("Attn-Session:"),
    without: "land adds no attn trailers to commits",
  },
]

const hookHandledAt = (path: string, handled: (text: string) => boolean) =>
  Effect.promise(async () => {
    const file = Bun.file(path)
    if (!(await file.exists())) return false
    return handled(await file.text())
  })

// Install land's hooks in the clone's shared hooks folder, so every worktree has them.
// Returns the names of the hooks this call installed.
export const installHooks = (main: string, root: string) =>
  Effect.gen(function* () {
    const installed: string[] = []
    const all = hooks(main)
    const configured = yield* git("config", "--path", "--get", "core.hooksPath")
    if (configured.status === 0) {
      const hooksDir = isAbsolute(configured.out) ? configured.out : join(root, configured.out)
      const missing: string[] = []
      for (const hook of all) {
        if (!(yield* hookHandledAt(join(hooksDir, hook.name), hook.handled))) missing.push(hook.without)
      }
      if (missing.length > 0) {
        yield* warn(`core.hooksPath is set, so land installs no hooks: ${missing.join(", and ")}`)
      }
      return installed
    }
    const commonDir = yield* gitOk("rev-parse", "--path-format=absolute", "--git-common-dir")
    yield* Effect.promise(() => mkdir(`${commonDir}/hooks`, { recursive: true }))
    for (const hook of all) {
      const path = `${commonDir}/hooks/${hook.name}`
      const existing = Bun.file(path)
      if (yield* Effect.promise(() => existing.exists())) {
        const text = yield* Effect.promise(() => existing.text())
        if (!hook.handled(text)) yield* warn(`${path} is not land's hook, so ${hook.without}`)
        continue
      }
      // Exclusive create: when two lands race, the second finds the first's hook.
      const created = yield* Effect.promise(() =>
        writeFile(path, hook.text, { flag: "wx", mode: 0o755 }).then(
          () => true,
          (error: NodeJS.ErrnoException) => {
            if (error.code !== "EEXIST") throw error
            return false
          },
        ),
      )
      if (created) installed.push(hook.name)
    }
    return installed
  })

const rawGit = async (root: string, args: ReadonlyArray<string>, env?: Record<string, string>, input?: Uint8Array) => {
  const child = Bun.spawn(["git", ...args], {
    cwd: root,
    stdin: input === undefined ? "ignore" : input,
    stdout: "pipe",
    stderr: "pipe",
    env: env === undefined ? process.env : { ...process.env, ...env },
  })
  const [buf, status] = await Promise.all([new Response(child.stdout).arrayBuffer(), child.exited])
  return { status, out: new Uint8Array(buf) }
}

// A path's entry in a tree: its mode and object, so a mode change counts as a change.
const treeEntries = (commit: string) =>
  Effect.gen(function* () {
    const entries = new Map<string, string>()
    for (const line of (yield* gitOk("ls-tree", "-r", "-z", "--full-tree", commit)).split("\0")) {
      const tab = line.indexOf("\t")
      if (tab < 0) continue
      const [mode, , object] = line.slice(0, tab).split(" ")
      entries.set(line.slice(tab + 1), `${mode} ${object}`)
    }
    return entries
  })

// The paths a -z --raw diff names, each with what it held before the change, or undefined
// when the change added it.
const rawChanges = (fields: ReadonlyArray<string>) => {
  const changes: Array<{ path: string; before: string | undefined }> = []
  for (let i = 0; i + 1 < fields.length; i++) {
    const raw = fields[i]!.trim()
    if (!raw.startsWith(":")) continue
    const [mode, , object] = raw.slice(1).split(" ")
    changes.push({ path: fields[++i]!, before: /^0+$/.test(object!) ? undefined : `${mode} ${object}` })
  }
  return changes
}

// The first-parent commit, among the window of commits before base, whose files are the
// fewest away from head's, when that is fewer than head is from base. Each older commit's
// tree differs from the next newer one's only in the files the newer commit changed, so one
// log of the window gives every distance. It also returns the commits between that commit
// and base that changed a file the landing changes: those are the ones the landing undoes.
export const findStaleBase = (base: string, head: string, window: number) =>
  Effect.gen(function* () {
    const diff = ["--no-renames", "--no-relative", "--raw", "--no-abbrev", "-z"]
    const own = new Set(rawChanges((yield* gitOk("diff", ...diff, base, head)).split("\0")).map((c) => c.path))
    if (own.size === 0) return undefined
    const headTree = yield* treeEntries(head)
    const log = yield* gitOk(
      "log",
      "--first-parent",
      "--diff-merges=first-parent",
      ...diff,
      `-${window}`,
      "--format=%x1e%H %P%x1f%s",
      base,
    )
    // What each path a walked commit changed holds in the candidate. Every other path
    // holds what it holds in base.
    const walked = new Map<string, string | undefined>()
    const between: Array<{ commit: string; subject: string; touchesLanding: boolean }> = []
    let apart = own.size
    let closest: { commit: string; apart: number; between: number } | undefined
    for (const chunk of log.split("\x1e")) {
      const fields = chunk.split("\0")
      const [ids, subject] = fields[0]!.split("\x1f")
      const [commit, parent] = ids!.split(" ")
      if (!commit) continue
      let touchesLanding = false
      for (const { path, before } of rawChanges(fields.slice(1))) {
        touchesLanding ||= own.has(path)
        const differed = walked.has(path) ? walked.get(path) !== headTree.get(path) : own.has(path)
        walked.set(path, before)
        apart += Number(before !== headTree.get(path)) - Number(differed)
      }
      between.push({ commit, subject: subject!, touchesLanding })
      // The candidate is now this commit's first parent, unless this commit is the root.
      if (!parent) break
      if (apart < (closest?.apart ?? own.size)) closest = { commit: parent, apart, between: between.length }
    }
    if (closest === undefined) return undefined
    return {
      commit: closest.commit,
      apart: closest.apart,
      own: own.size,
      undone: between.slice(0, closest.between).filter((c) => c.touchesLanding),
    }
  })

const files = (count: number) => `${count} file${count === 1 ? "" : "s"}`

// Why a landing built on an older main than its base must not land, or undefined when it
// may. A git reset --soft onto a moved origin/main builds one: it undoes the main commits
// between the two that changed its files. A commit message of the landing that names one of them, by 7 or more hex
// digits, says the undo is on purpose.
export const staleBaseRefusal = (main: string, base: string, head: string) =>
  Effect.gen(function* () {
    const stale = yield* findStaleBase(base, head, undoWindow)
    if (stale === undefined) return undefined
    const messages = yield* gitOk("log", "--format=%B", `${base}..${head}`)
    const named = (messages.match(/\b[0-9a-f]{7,64}\b/gi) ?? []).map((sha) => sha.toLowerCase())
    const undone: string[] = []
    for (const { commit, subject } of stale.undone) {
      if (!named.some((sha) => commit.startsWith(sha))) undone.push(`  ${yield* short(commit)} ${subject}`)
    }
    if (undone.length === 0) return undefined
    // The rebuilt commit takes the message of the landing's last commit that is not a fixup,
    // since nothing is left for a fixup to fold into.
    const message = (yield* gitOk("log", "--format=%H %s", `${base}..${head}`))
      .split("\n")
      .find((line) => !/^\S+ (fixup|squash|amend)! /.test(line))
    const [built, parent, landing] = [yield* short(stale.commit), yield* short(base), yield* short(head)]
    const from = message === undefined ? landing : yield* short(message.split(" ")[0]!)
    return `${landing} looks built on ${built} (${files(stale.apart)} apart), not on its parent ${parent} (${files(stale.own)} apart), so it undoes:
${undone.join("\n")}
land: a git reset --soft onto a moved origin/${main} does this. Rebuild the landing on ${built}:
  git reset --soft ${built} && git commit -C ${from} && land
land: to undo them on purpose, name each one in a commit message and run land again.`
  })

// The check reads the branch as built, before land rebases it: a rebase replays an undo
// onto a newer main, whose own changes then hide how close the head is to the older main.
const refuseStaleBase = (main: string) =>
  Effect.gen(function* () {
    const head = yield* gitOk("rev-parse", "HEAD")
    // A branch that shares no history with main has no older main to be built on.
    const base = yield* git("merge-base", head, landRef(main))
    if (base.status !== 0) return
    const refusal = yield* staleBaseRefusal(main, base.out, head)
    if (refusal !== undefined) return yield* new LandFailed({ message: refusal })
  })

const failureRetentionMs = 7 * 24 * 60 * 60 * 1000
const signalExitCodes = new Set([129, 130, 131, 137, 143])

type GateFailureRecord = {
  readonly command: string
  readonly status: number
  readonly base: string
  readonly head: string
  readonly failedAt: string
}

const patchIdForDiff = (root: string, base: string, head: string) =>
  Effect.promise(async () => {
    const diff = await rawGit(root, [
      "diff-tree",
      "-r",
      "-p",
      "--full-index",
      "--no-renames",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      base,
      head,
    ])
    if (diff.status !== 0) return head
    if (diff.out.byteLength === 0) return "empty-diff"
    const patched = await rawGit(root, ["patch-id", "--verbatim"], undefined, diff.out)
    if (patched.status !== 0) return head
    const patchId = new TextDecoder().decode(patched.out).trim().split(/\s+/)[0] ?? ""
    const structural: string[] = []
    let lastIndex = ""
    for (const line of new TextDecoder().decode(diff.out).split("\n")) {
      if (
        line.startsWith("diff --git ") ||
        line.startsWith("old mode ") ||
        line.startsWith("new mode ") ||
        line.startsWith("new file mode ") ||
        line.startsWith("deleted file mode ")
      ) {
        structural.push(line)
        if (line.startsWith("diff --git ")) lastIndex = ""
      } else if (line.startsWith("index ")) {
        lastIndex = line
      } else if (line.startsWith("Binary files ") && line.endsWith(" differ")) {
        if (lastIndex !== "") structural.push(lastIndex)
        structural.push(line)
      }
    }
    const hasher = new Bun.CryptoHasher("sha256")
    hasher.update(patchId)
    hasher.update("\0")
    hasher.update(structural.join("\n"))
    return hasher.digest("hex")
  })

const failurePath = (commonDir: string, patchId: string) => join(commonDir, "land-failures", `${patchId}.json`)

const readGateFailure = (commonDir: string, patchId: string) =>
  Effect.promise(async (): Promise<GateFailureRecord | undefined> => {
    const path = failurePath(commonDir, patchId)
    const file = Bun.file(path)
    if (!(await file.exists())) return undefined
    try {
      const parsed = JSON.parse(await file.text()) as Partial<GateFailureRecord>
      if (
        typeof parsed.command === "string" &&
        typeof parsed.status === "number" &&
        typeof parsed.base === "string" &&
        typeof parsed.head === "string" &&
        typeof parsed.failedAt === "string"
      ) {
        return parsed as GateFailureRecord
      }
    } catch {
      return undefined
    }
    return undefined
  })

const recordGateFailure = (commonDir: string, patchId: string, record: GateFailureRecord) =>
  Effect.promise(async () => {
    await mkdir(join(commonDir, "land-failures"), { recursive: true })
    await writeFile(failurePath(commonDir, patchId), `${JSON.stringify(record, null, 2)}\n`)
  })

const clearGateFailure = (commonDir: string, patchId: string) =>
  Effect.promise(async () => {
    await rm(failurePath(commonDir, patchId), { force: true })
    const dir = join(commonDir, "land-failures")
    const entries = await readdir(dir).catch(() => [])
    const cutoff = Date.now() - failureRetentionMs
    for (const entry of entries) {
      const full = join(dir, entry)
      const info = await stat(full).catch(() => undefined)
      if (info !== undefined && info.mtimeMs < cutoff) {
        await rm(full, { force: true }).catch(() => undefined)
      }
    }
  })

const duration = (ms: number) => {
  const seconds = Math.round(ms / 1000)
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

// Run a command that land.toml names at the repository root. The exit is what a shell would
// report, and interrupted says a signal ended the command, so its status judges nothing.
const runDeclared = (command: string, root: string, env: Record<string, string>) =>
  Effect.promise(async () => {
    const started = Date.now()
    const child = Bun.spawn(["sh", "-c", command], {
      cwd: root,
      stdio: ["inherit", "inherit", "inherit"],
      env: { ...process.env, ...env },
    })
    await child.exited
    const { exitCode: status, signalCode: signal } = child
    const exit = status ?? 128 + (typeof signal === "string" ? constants.signals[signal] : (signal ?? 0))
    return { exit, interrupted: status === null || signalExitCodes.has(status), ms: Date.now() - started }
  })

const runGate = (gate: string, root: string, base: string, head: string, commonDir: string, patchId: string) =>
  Effect.gen(function* () {
    const { exit, interrupted, ms } = yield* runDeclared(gate, root, { LAND_BASE: base, LAND_HEAD: head })
    if (exit === 0) {
      yield* say(`gate   ${gate}   ok in ${duration(ms)}`)
      return ms / 1000
    }
    if (!interrupted) {
      yield* recordGateFailure(commonDir, patchId, {
        command: gate,
        status: exit,
        base,
        head,
        failedAt: new Date().toISOString(),
      })
    }
    return yield* new LandFailed({
      message: `gate   ${gate}   failed with status ${exit}; nothing was pushed`,
      status: exit,
    })
  })

// The main commit the checks last passed on, kept while a recheck has not passed. A failed or
// killed recheck leaves the branch on the new main, where the next land would see nothing move
// and skip it. The ref is per worktree, as landRef is.
const recheckRef = "refs/worktree/land-recheck"

// Check the landing again on a main that moved after the gate passed.
const runRecheck = (
  recheck: string,
  root: string,
  main: string,
  env: { readonly base: string; readonly head: string; readonly checkedBase: string },
) =>
  Effect.gen(function* () {
    yield* gitOk("update-ref", recheckRef, env.checkedBase)
    const { exit, interrupted, ms } = yield* runDeclared(recheck, root, {
      LAND_BASE: env.base,
      LAND_HEAD: env.head,
      LAND_CHECKED_BASE: env.checkedBase,
    })
    if (exit === 0) {
      yield* gitOk("update-ref", "-d", recheckRef)
      return yield* say(`recheck ${recheck}   ok in ${duration(ms)}`)
    }
    if (interrupted) {
      return yield* new LandFailed({
        message: `recheck ${recheck}   was stopped with status ${exit}; nothing was pushed, and the next land runs it again`,
        status: exit,
      })
    }
    const [from, to] = [yield* short(env.checkedBase), yield* short(env.base)]
    return yield* new LandFailed({
      message: `recheck ${recheck}   failed with status ${exit}; nothing was pushed
land: this is the merged result, not your change alone: ${main} moved from ${from} to ${to} since the checks passed.
See what arrived with git log ${from}..${to}. Your branch is rebased onto it; fix the result there and run land again.`,
      status: exit,
    })
  })

// The commit refs/landings/<head> names: landing.json and, when the lander wrote one, note.md.
// It has no parent, so it shares no history with main and a clone never fetches it.
const landingCommit = (record: LandingRecord, note: string | undefined) =>
  Effect.gen(function* () {
    const files = [{ name: "landing.json", text: `${JSON.stringify(record, null, 2)}\n` }]
    if (note !== undefined) files.push({ name: "note.md", text: note })
    const entries: string[] = []
    for (const file of files) {
      const blob = yield* gitWith(file.text, "hash-object", "-w", "--stdin")
      entries.push(`100644 blob ${blob}\t${file.name}\n`)
    }
    const tree = yield* gitWith(entries.join(""), "mktree")
    return yield* gitOk("commit-tree", tree, "-m", `Landing ${record.head}`)
  })

const collectFixesBugs = (base: string, head: string, explicit: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const log = yield* gitOk("log", "--reverse", "--format=%B%x1e", `${base}..${head}`)
    const seen = new Set<string>()
    for (const msg of log.split("\x1e")) {
      for (const id of parseFixesBugTrailers(msg)) seen.add(id)
    }
    for (const id of explicit) seen.add(id)
    return [...seen]
  })

const runEvidenceCheck = (
  command: string,
  root: string,
  env: {
    readonly base: string
    readonly head: string
    readonly notePath: string
    readonly recordings: number
    readonly noMedia: string
  },
) =>
  Effect.gen(function* () {
    const { exit } = yield* runDeclared(command, root, {
      LAND_BASE: env.base,
      LAND_HEAD: env.head,
      LAND_MEDIA: join(root, landDir, "media"),
      LAND_NOTE: env.notePath,
      LAND_RECORDINGS: String(env.recordings),
      LAND_NO_MEDIA: env.noMedia,
    })
    if (exit === 0) return
    return yield* new LandFailed({
      message: `evidence_check   ${command}   failed with status ${exit}; nothing was pushed`,
      status: exit,
    })
  })

const listPreview = (items: ReadonlyArray<string>, limit = 10) => {
  const shown = items.slice(0, limit).map((item) => `  ${item}`)
  if (items.length > limit) shown.push(`  ... and ${items.length - limit} more`)
  return shown.join("\n")
}

export const land = (options: {
  readonly note?: string
  readonly media?: ReadonlyArray<string>
  readonly noMedia?: string
  readonly ackFlake?: { readonly test: string; readonly owner: string }
  readonly fixes?: ReadonlyArray<string>
}) =>
  Effect.gen(function* () {
    const root = yield* gitOk("rev-parse", "--show-toplevel")
    const commonDir = yield* gitOk("rev-parse", "--path-format=absolute", "--git-common-dir")
    const declaration = yield* readDeclaration(root)
    const main = declaration.main ?? "main"
    yield* excludeLandDir
    const note = yield* findNote(root, options.note)

    if (yield* rebasing) {
      return yield* new LandFailed({
        message: "a rebase is in progress; finish it, or abort it with git rebase --abort",
      })
    }
    if (!(yield* succeeds("diff", "--quiet")) || !(yield* succeeds("diff", "--cached", "--quiet"))) {
      return yield* new LandFailed({ message: "commit or stash your changes first" })
    }
    // The gate runs in the worktree, so a file the landing does not contain could pass it.
    const untracked = yield* gitOk("ls-files", "--others", "--exclude-standard", "--full-name", ":/")
    if (untracked !== "") {
      return yield* new LandFailed({
        message: `the worktree has files the landing does not contain, so the gate could pass because of them:
${untracked
  .split("\n")
  .map((file) => `  ${file}`)
  .join("\n")}
Commit, remove or ignore them, then run land again.`,
      })
    }

    // D24: what earlier lands could not send goes first, in any repository.
    const outbox = yield* drain
    if (outbox.sent > 0) yield* say(`outbox ${outbox.sent} sent`)
    if (outbox.waiting > 0) yield* say(`outbox ${outbox.waiting} wait to send: ${outbox.why}`)

    const media = yield* readNoteMedia(root, process.cwd(), note, options.media ?? [], declaration.feed)
    if (options.noMedia !== undefined && media.recordings.length > 0) {
      return yield* new LandFailed({
        message: "--no-media cannot be used when the note already links recordings",
        status: 2,
      })
    }

    yield* fetchMain(main)
    yield* refuseCommitsByAnotherAuthor(main)
    yield* refuseStaleBase(main)
    yield* rebaseOntoMain(main, root, declaration.resolve)
    if ((yield* gitOk("rev-list", "--count", `${landRef(main)}..HEAD`)) === "0") return yield* say("nothing to land")
    yield* installHooks(main, root)

    const checked = yield* gitOk("rev-parse", "HEAD")
    const checkedBase = yield* gitOk("rev-parse", landRef(main))
    const patchId = yield* patchIdForDiff(root, checkedBase, checked)

    if (declaration.require_note === true && (media.text === undefined || media.text.trim() === "")) {
      return yield* new LandFailed({
        message:
          "land.toml sets require_note = true, and there is no note; write .land/note.md (or pass --note <file> or --media <file>) and run land again",
      })
    }

    if (declaration.feed !== undefined && options.noMedia === undefined) {
      const unlinkedLand = yield* findUnlinkedLandMedia(root, media.linkedPaths)
      if (unlinkedLand.length > 0) {
        return yield* new LandFailed({
          message: `.land/media/ has recordings not linked in the note:
${listPreview(unlinkedLand)}
Link them in .land/note.md, pass --media ${unlinkedLand[0]}, remove unused files, or pass --no-media "<reason>".`,
        })
      }

      if (media.recordings.length === 0) {
        const seedGroups = yield* findUnlinkedSeedMedia(commonDir, checkedBase, checked)
        if (seedGroups.length > 0) {
          const blocks = seedGroups.map(
            (g) => `seed ${g.seedId} has recent media not attached to this landing:\n${listPreview(g.files)}`,
          )
          return yield* new LandFailed({
            message: `${blocks.join("\n")}
Attach one or more with:
  land --media <path>
or link them in .land/note.md. If none show this landing's change, pass:
  land --no-media "<reason>"`,
          })
        }

        if (declaration.visual_paths !== undefined && declaration.visual_paths.length > 0) {
          const changedFiles = (yield* gitOk("diff", "--name-only", checkedBase, checked)).split("\n").filter(Boolean)
          const matched = matchVisualPaths(declaration.visual_paths, changedFiles)
          if (matched.length > 0) {
            return yield* new LandFailed({
              message: `this landing changes visual paths declared in land.toml, with no media attached:
${listPreview(matched)}
Attach a screenshot, GIF, or recording with:
  land --media <file>
(any local png, jpg, gif, webp, mp4, or webm works — or link it in .land/note.md, or run land record).
If nothing a person sees or does changes, or the note shows it in a diagram or code block, pass:
  land --no-media "<reason>"
Being covered by tests is not a reason.`,
            })
          }
        }
      }
    }

    if (declaration.evidence_check !== undefined) {
      yield* runEvidenceCheck(declaration.evidence_check, root, {
        base: checkedBase,
        head: checked,
        notePath: note?.path ?? "",
        recordings: media.recordings.length,
        noMedia: options.noMedia ?? "",
      })
    }

    if (declaration.gate !== undefined) {
      const priorFailure = yield* readGateFailure(commonDir, patchId)
      if (priorFailure !== undefined && options.ackFlake === undefined) {
        return yield* new LandFailed({
          message: `the gate already failed on this unchanged diff (exit ${priorFailure.status} on base ${priorFailure.base.slice(0, 7)} at ${priorFailure.failedAt}); refusing to re-run without changes.
Diagnose the failure first with a paired check on HEAD and origin/${main}, and fix it if you caused or worsened it.
If it is a verified pre-existing flake with an active owner, or fixed by a newer commit on ${main}, re-run with:
  land --ack-flake <test> --owner <seed-issue-or-sha>`,
        })
      }
    }

    if (note !== undefined) {
      const count = media.recordings.length
      yield* say(`note   ${note.shown}${count === 0 ? "" : `, ${plural(count)}`}`)
    } else if (media.recordings.length > 0) {
      yield* say(`note   (from --media), ${plural(media.recordings.length)}`)
    }
    if (options.noMedia !== undefined) {
      yield* say(`media  none (--no-media: ${options.noMedia})`)
    }
    if (options.ackFlake !== undefined) {
      yield* say(`flake  ${options.ackFlake.test} (owner ${options.ackFlake.owner})`)
    }
    let gate: LandingRecord["gate"]
    if (declaration.gate !== undefined) {
      const seconds = yield* runGate(declaration.gate, root, checkedBase, checked, commonDir, patchId)
      gate = { command: declaration.gate, seconds, ranOn: checked }
    }

    const url = yield* gitOk("remote", "get-url", "--push", "origin")
    let told = false
    // The main commit under the last tree that passed the gate or recheck, or the one an
    // earlier land's recheck started from and never passed.
    const unpassed = yield* git("rev-parse", "--verify", "--quiet", recheckRef)
    let passedOn = unpassed.status === 0 ? unpassed.out : checkedBase
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      yield* fetchMain(main)
      yield* rebaseOntoMain(main, root, declaration.resolve)
      const head = yield* gitOk("rev-parse", "HEAD")
      if (!told && declaration.gate !== undefined && head !== checked) {
        told = true
        const next = declaration.recheck === undefined ? "pushing without running it again" : "running recheck instead"
        yield* warn(`${main} moved after the gate ran on ${yield* short(checked)}; ${next}`)
      }
      const base = yield* gitOk("rev-parse", landRef(main))
      // A main that moves during recheck refuses the push, so the next attempt checks the new
      // tree. maxAttempts bounds that too: at attn's landing rate a 31 s recheck ran at most 3
      // times in a row over 2,013 landings, and a 120 s one 5 times (seed s-9zms5a).
      if (declaration.recheck !== undefined && base !== passedOn) {
        yield* runRecheck(declaration.recheck, root, main, { base, head, checkedBase: passedOn })
        passedOn = base
      }
      const fixesBugs = yield* collectFixesBugs(base, head, options.fixes ?? [])
      const record: LandingRecord = {
        version: 1,
        land: version,
        base,
        head,
        ...(gate === undefined ? {} : { gate }),
        ...(options.ackFlake === undefined ? {} : { acknowledgedFlake: options.ackFlake }),
        ...(fixesBugs.length === 0 ? {} : { fixesBugs }),
        ...(options.noMedia === undefined ? {} : { noMediaReason: options.noMedia }),
        recordings: listed(media.recordings),
      }
      const landing = yield* landingCommit(record, media.text)
      // One atomic push, so a landing ref never names a head that is not on main.
      // Push to the URL, not to the remote's name, so git writes no tracking ref that
      // another land of the clone may be writing. advanceTracking moves it forward.
      const pushed = yield* run(
        ["git", "push", "--quiet", "--atomic", url, `${head}:refs/heads/${main}`, `${landing}:refs/landings/${head}`],
        { LAND_LANDING: "1" },
      )
      if (pushed.status === 0) {
        yield* clearGateFailure(commonDir, patchId)
        yield* recordSeedLanding(commonDir, record.base, head)
        yield* advanceTracking(main, head)
        yield* say(`push   ${main} is at ${yield* short(head)}`)
        if (fixesBugs.length > 0) yield* say(`fixes  ${fixesBugs.map((id) => id.slice(0, 7)).join(", ")}`)
        if (media.at !== undefined && media.recordings.length > 0) {
          yield* uploadRecordings(root, declaration.feed!, media.at, head, media.recordings)
        }
        if (note !== undefined) yield* deleteNote(note)
        if (declaration.feed !== undefined) {
          const at = media.at ?? (yield* githubRepository)
          if (at !== undefined) yield* say(`feed   ${landingAddress(declaration.feed, at, head)}`)
        }
        return
      }
      const fetched = yield* fetchMain(main)
      if (yield* succeeds("merge-base", "--is-ancestor", fetched, "HEAD")) {
        return yield* new LandFailed({ message: `git push failed, and not because ${main} moved:\n${pushed.err}` })
      }
    }
    return yield* new LandFailed({ message: `${main} moved ${maxAttempts} times while landing; run land again` })
  })
