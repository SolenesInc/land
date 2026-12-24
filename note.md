# land checks the merged result when main moved during the gate

Two changes can each pass their checks and still break `main` together. `land` runs the gate, and when `main` moved meanwhile it rebases and pushes without another look. On 2026-12-24 that left the Rust on attn's `main` unable to build for 16 minutes.

A repository can now name a second, shorter command in `land.toml`:

```toml
gate = "scripts/land-gate.sh"
recheck = "scripts/land-recheck.sh"
```

`land` runs it on the rebased commits, just before the push, and only when `main` moved after the gate passed. A failure pushes nothing. Without the line nothing changes.

```mermaid
flowchart TD
  gate[gate passes] --> moved{main moved?}
  moved -- no --> push[push]
  moved -- yes --> rebase[rebase] --> set{recheck set?}
  set -- no --> push
  set -- yes --> recheck[run recheck on the rebased commits]
  recheck -- fails --> stop[stop, nothing pushed]
  recheck -- passes --> push
  push -- main moved again --> rebase
```

In the clip, the lander's gate passes, someone else's `other.txt` reaches `main`, and the recheck does not accept the two together. Look at the last lines: they blame the merged result and name the commits that arrived.

![recheck-refuses](https://land-feed.caketroll.cloud/m/SolenesInc/land/6a3a11d5cccf99e0d077a75b9ad453411ec716c9b31aed305e4606b008a2142d.mp4)

Running `land` again does not get past a failed recheck. The branch already sits on the new `main` by then, so `land` remembers in the worktree that a recheck is owed and runs it until it passes.

**A busy `main` cannot hold a landing forever.** A `main` that moves during the recheck costs one of the five tries `land` already had, and after five it stops. Replaying attn's 2,013 landings of the last month against a recheck of a fixed length:

| Recheck takes | Another landing arrives meanwhile | Most rechecks in a row | Landings stopped at five |
| --- | --- | --- | --- |
| 31 s | 3.7% | 3 | 0 |
| 120 s | 15% | 5 | 0 |
| 300 s | 37% | over 5 | 61 |

So a recheck should be much shorter than the time between landings.

The command gets `LAND_CHECKED_BASE` beside the gate's `LAND_BASE` and `LAND_HEAD`. `LAND_CHECKED_BASE..LAND_BASE` is what arrived, so a script can end at once when nothing it checks was touched.

An older `land` refuses a `land.toml` that names `recheck`, as it does any key it does not know. Update `land` to 0.16.0 on every machine before a repository adds the line.
