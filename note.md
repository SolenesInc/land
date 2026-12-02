The drive-land map's media-guard recipe now runs in its own fresh run, with the Feed Join setup it needs: `land` refuses `--media` when origin is not on GitHub, and the old step's landing broke the next step's expectations. The help step lists every flag and key `land --help` prints.

Found by driving every feature in the map against 0.14.1 (seed s-qkwrm9). Docs only; no product change.
