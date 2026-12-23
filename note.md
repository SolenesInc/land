Landing notes are now written to teach. You learn how the system works from the note and its pictures, without reading the code, and `land guide` tells every agent to write for that reader.

Before, the guide asked for media only on a "visible surface" and gave diagrams half a sentence. Of attn's 1,902 landings so far, 347 showed media and 26 a diagram, and many skipped it because tests covered the change.

The kind of change now decides what the note shows:

```mermaid
flowchart LR
  change["What changed?"]
  change -->|"how it looks"| shot["screenshot, before and after"]
  change -->|"how it responds"| clip["GIF or video"]
  change -->|"what a command prints"| rec["recording or code block"]
  change -->|"parts, message order, states, data"| dia["Mermaid diagram"]
  change -->|"speed, memory, size"| table["before-and-after table"]
  change -->|"small internal fix"| words["prose alone"]
  shot & clip & rec & dia & table & words --> note["the landing's note"]
  note -->|"land pushes it with main"| feed["the feed, where you read it"]
```

The words matter as much as the pictures. The guide now asks for the outcome first, for plain words before any name from the code, and shows one dense sentence rewritten clearly.

A repository can list paths that always need media. When a change touches one without any, `land` still refuses, and the end of its message is new. This is what it prints for a change to `ui/panel.ts`:

```text
land: this landing changes visual paths declared in land.toml, with no media attached:
  ui/panel.ts
...
If nothing a person sees or does changes, or the note shows it in a diagram or code block, pass:
  land --no-media "<reason>"
Being covered by tests is not a reason.
```

In this repository, `land record` now also keeps the clip of a command that fails, so a refusal can be recorded. Agents get the new guide with land 0.15.0.
