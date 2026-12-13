# Third-party notices

Source Feed is released under the MIT License (see [LICENSE](LICENSE)). The files below are other people's work. Each keeps its own license, and a copy of that license sits beside the files.

## Agent skills in `.claude/skills/`

These are instructions for coding agents. The app does not load them. They are copies of upstream files and may differ from the current upstream versions.

| Folder | Author | Source | License |
|---|---|---|---|
| `.claude/skills/emil-design-eng/` | Emil Kowalski | https://github.com/emilkowalski/skills (`skills/emil-design-eng`) | MIT, copyright 2026 Emil Kowalski. See `LICENSE` in the folder. |
| `.claude/skills/break-ui/` | Emil Kowalski | https://github.com/emilkowalski/skills (`skills/break-ui`) | MIT, copyright 2026 Emil Kowalski. See `LICENSE` in the folder. |
| `.claude/skills/web-design-guidelines/` | Vercel | https://github.com/vercel-labs/agent-skills (`skills/web-design-guidelines`) | MIT, as stated in the agent-skills README. |
| `.claude/skills/web-design-guidelines/references/command.md` | Vercel | https://github.com/vercel-labs/web-interface-guidelines (`command.md`, commit `434b7f9`) | MIT, copyright 2025 Vercel Labs. See `LICENSE` in the skill folder. |

## Fonts in `design/assets/fonts/`

The page uses these fonts as WOFF2 subsets. Both are licensed under the SIL Open Font License 1.1. The license text and copyright lines are in [design/assets/fonts/OFL.txt](design/assets/fonts/OFL.txt).

| Files | Font | Copyright | License |
|---|---|---|---|
| `courier-prime-*.woff2` | Courier Prime 3.018 | Copyright 2015 The Courier Prime Project Authors (https://github.com/quoteunquoteapps/CourierPrime) | SIL Open Font License 1.1 |
| `tinos-*.woff2` | Tinos 1.340 | Copyright 2026 The Tinos Project Authors (https://github.com/googlefonts/tinos) | SIL Open Font License 1.1 |

## npm dependencies

The packages in `package.json` are installed by `npm` and are not stored in this repository. Each package carries its own license in `node_modules/`.
