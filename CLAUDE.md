# Contributing to Tally

Guidance for anyone, human or agent, opening a pull request here. See the README for setup, tests and layout.

## Pull request process

1. **Open a draft PR as soon as you make your first commit.** Fill in the template, including the Status section.
2. **Run every check before each push:** `npm run check` (typecheck) and `npm test` (every test), plus any lint script the repo adds. Don't push anything that fails.
3. **Don't add new code comments.** Only edit or remove existing ones.
4. **Review loop.** After each push, run a subagent that runs `/code-review high` on the PR's full diff against its base (`git fetch origin`, then `git diff origin/main...HEAD`) and also checks the PR title and description against it. Put each round's fixes in their own commit, push, then review again. Stop after two rounds in a row that find nothing beyond nits (a round with no findings, or whose only findings beyond nits are already on the Declined list, counts). If you decide not to act on a finding, add it to the Declined list with the reason.
5. **Blind reviews.** Give each reviewer the diff and the PR title and description with the whole `## Status` section removed (details and Declined list included), so it looks with fresh eyes. If it raises something already on the Declined list, repeat that reason instead of changing the code.
6. **Ready only when ready.** Mark the PR ready for review only once it's ready for a human. Whenever it stops being ready, even for a moment (a rebase, a fix), move it back to draft first.
7. **Keep the Status section current.** The PR description has a compact `## Status` section as its first section; overwrite everything in it except the Declined list on every push and whenever its state changes (a check or review round finishes, the PR moves to or from draft), so it shows what's happening right now (format below).
8. **Write commit hashes as plain text**, never in code spans or code blocks, so GitHub links them.
9. **No GitHub Action for any of this.** The agent runs the checks and reviews itself.

### Status section format

```
## Status

**State:** Draft, review round 3 running (1 of 2 nit-only rounds so far)
**Checks:** <commit> passes
**Review:** round 3 on <commit>, running
**Declined:**
- <finding>: <reason>

<details>
<summary>Latest checks and review</summary>

Latest round only, no history: which commit was reviewed, what it found,
and which commit has the fixes (or "same commit, no changes" and why).

</details>
```

Other forms of each line: `**State:** Ready for review`, `**Checks:** <commit> fails: typecheck`, `**Review:** 2 nits, left as is because ...`. Write `<commit>` as the bare hash.

The Declined list is the one part of the Status section kept across pushes: one line per finding you chose not to act on, with the reason. Leave it out until there is something on it.

## Every pull request includes screenshots

Each PR description shows screenshots of the change, so it can be reviewed without checking out the branch.

- Show every screen the change touches, in the state the change is about (for example a chart with data in it, not an empty one).
- For a change to how something looks, show before and after.
- If a screen differs on a phone, include a phone-sized screenshot (about 390px wide) as well as a desktop one.
- A change with nothing visible (worker, sync, build, docs) still says so in the Screenshots section, with one line on why there is nothing to show.

To take them, run the app locally (`npm run migrate:local`, then `npm run dev`), create a throwaway local account, and log enough sample data to show the change.

Images must render in the PR description. Drag them into the description on GitHub, or, where that isn't possible (for example from a script or an agent), push them to the `pr-screenshots` branch under a folder named for your branch and link them with `https://github.com/GabeMillikan/tally/blob/pr-screenshots/<folder>/<file>.png?raw=true`. Never commit screenshots to the PR's own branch, so they stay out of `main`.

The PR template in `.github/pull_request_template.md` has the sections to fill in.
