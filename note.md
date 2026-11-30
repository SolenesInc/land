land now folds fixup commits when it rebases. Commit a fix to an earlier commit with `git commit --fixup=<commit>`, and `land` puts it into that commit before the gate. The guide now teaches this instead of a hand squash: `git reset --soft origin/main` after main moved once silently undid five landed commits (seed s-7y299x).

Trade-off: the rebase runs `--interactive --autosquash --empty=drop` with the todo taken as written, because git before 2.44 ignores `--autosquash` without `--interactive` (attn-linux and landing-runner run 2.43). `--empty=drop` keeps a plain rebase's handling of a commit that main already holds. A conflict message now names this rebase, because a plain `git rebase origin/main` no longer reproduces it.

Shown below: a commit and its fixup land as one commit after main moved.

![u1-fold](https://land-feed.caketroll.cloud/m/SolenesInc/land/a3ee1094e23a89370ce73366ca1094d74583675f8a00dbaca76d8e9d380b2e0e.mp4)
