`land` now refuses, before the gate, a landing whose files match an older `main` commit more closely than its parent. A `git reset --soft` onto a moved `origin/main` builds such a landing, and it silently undoes what landed in between (five commits on attn, seed s-7y299x). The refusal names the older commit, the commits the landing would undo, and the command that rebuilds it. A commit message that names each undone commit, as `git revert`'s does, lets a deliberate undo land. This replaces the post-push undone-commit warning, which found 2 of those 5 and only after the push.

Trade-off: the rule counts files, so a squash where main moved only in files the landing also changes still lands. The fixup fold from the previous landing removes the reason to squash by hand. The check reads one `git log --raw` of the last 100 main commits, about 25 ms per landing on attn.

This landing releases 0.14.0 with both changes.

![u2-stale](https://land-feed.caketroll.cloud/m/SolenesInc/land/f5cd0de607936d8a5c83e56acb7867e932dd057ff952eb61672c62df64395741.mp4)
