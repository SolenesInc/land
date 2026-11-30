`land` now checks for a stale base before it rebases, on the branch as built, from its merge-base with `main`. In 0.14.0 the check ran after the rebase, and two main commits landing between a hand squash and `land` were enough to hide the undo. A squash's parent is the main it was reset onto, so later main commits no longer hide it. The verdicts on attn's last 300 landings are unchanged.

Also: the rebuild command takes its message from the last commit that is not a `fixup!`, and a branch with no history in common with `main` skips the check. An agent's own `git rebase`, or a `git pull` merge, between the squash and `land` still hides the undo, as the plan accepts.

This landing releases 0.14.1.

![u2b-moved](https://land-feed.caketroll.cloud/m/SolenesInc/land/4317c959d53646d048f612b7e68e80a0e2f832b3de8bef50b72946066afe1581.mp4)
