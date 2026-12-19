# Contributing to Tally

Guidance for anyone, human or agent, opening a pull request here. See the README for setup, tests and layout.

## Every pull request includes screenshots

Each PR description shows screenshots of the change, so it can be reviewed without checking out the branch.

- Show every screen the change touches, in the state the change is about (for example a chart with data in it, not an empty one).
- For a change to how something looks, show before and after.
- If a screen differs on a phone, include a phone-sized screenshot (about 390px wide) as well as a desktop one.
- A change with nothing visible (worker, sync, build, docs) still says so in the Screenshots section, with one line on why there is nothing to show.

To take them, run the app locally (`npm run migrate:local`, then `npm run dev`), create a throwaway local account, and log enough sample data to show the change.

Images must render in the PR description. Drag them into the description on GitHub, or, where that isn't possible (for example from a script or an agent), push them to the `pr-screenshots` branch under a folder named for your branch and link them with `https://github.com/GabeMillikan/tally/blob/pr-screenshots/<folder>/<file>.png?raw=true`. Never commit screenshots to the PR's own branch, so they stay out of `main`.

The PR template in `.github/pull_request_template.md` has the section to fill in.
