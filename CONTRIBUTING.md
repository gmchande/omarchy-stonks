# Contributing to Stonks

Stonks is QML and plain JavaScript, with no build step. `AGENTS.md` lists
the rules a change is judged by.

## Run it

- Clone the repo, or your fork, into
  `~/.config/omarchy/plugins/grvc.stonks`. Then run
  `omarchy-shell shell rescanPlugins` and
  `omarchy plugin enable grvc.stonks`. If Stonks is already
  installed, that folder is already a clone: work there, or run
  `omarchy plugin remove grvc.stonks` first.
- After a change, run `omarchy restart shell`. A hot reload can leave the
  old service running.
- To open the panel, run `omarchy-shell shell toggle grvc.stonks`. To open
  the window, run `omarchy-shell grvc.stonks openWindow '{"symbol":"AAPL"}'`.
- QML errors show in `journalctl --user -t omarchy-shell -f`.

## Test it

- `test/all.sh` runs every check a pull request needs on a machine with
  Omarchy: unit tests, theme contrast, boundaries, QML lint, font glyphs,
  manifest/launcher validation, and the real-UI walk.
- Most checks replay saved answers from Yahoo and Robinhood. These stay
  private, since the sites' terms forbid republishing them. Without them,
  those checks skip and the run ends `PASSED, N SKIPPED`: say so in your
  pull request, and the maintainer runs them on your branch. With them,
  the last line must be `ALL PASS`.
- Pure domain, transport, fuzz, and 7-day simulator tests live in
  `test/model.test.js`, `test/feeds.test.js`, `test/fuzz.test.js`, and
  `test/sim.test.js` (every clone runs all four), and `test/saved.test.js`
  covers saved captures.
- One end-to-end QML walk (`test/qml/ui.qml` / `test/qml/ui.sh`) drives
  the real plugin, panel, window, bar pill, storage, camera, sounds, and
  154-stock list through real Qt keys and pointer events, failing on any
  Qt runtime warning. Add new UI steps there, judged by what a person
  sees, saves, or requests.
- While you work, run just the checks you need, such as
  `test/all.sh unit ui`. An unknown name lists all checks. Run the whole
  of `test/all.sh` before a pull request.
- Spot-check rendered states with `test/qml/render.sh`, and run
  `STONKS_SHELL=... test/qml/ui.sh` against Omarchy 4.0.6's shell when
  touching `qs.Ui` or `qs.Commons` calls.

## Pull requests

- Fixes are welcome. For a new feature or a new look, open an issue first,
  since Stonks' product rules turn many ideas down.
- Branch from `dev` and target `dev`, since `main` is what users install.
  Leave the version in `manifest.json` alone.
- Before you open one, rebase onto `dev` and run `test/all.sh`. In the
  description, say what you ran, what you saw, and what you couldn't
  check. Leave out anyone's lists, screens, and home paths. Commit no
  screenshots, since every install clones every branch.
- cubic, an AI reviewer, may comment on your pull request. Fix what it
  finds that's right, and say why when you think a finding is wrong.
- Report a security problem privately, through the Security tab.

## Releases

A maintainer releases from `dev`.

1. Audit the build one way at a time: by mouse alone, by keys alone, as a
   first run, on a slow network, at text size 16 on a short screen, with
   150 symbols in 12 lists, and with every kind of listing at its odd
   hours. Fix or file what each finds.
2. Someone who didn't write the changes since the last release reviews
   them for security: every change that runs a command, reads or writes a
   file, fetches, or shows fetched text. They treat every answer and
   every other account as hostile, and check `test/boundaries.sh` and the
   README's **Data and updates** section against the code.
3. Bump the version in `manifest.json` in a release commit on `dev`. To
   render release or marketplace pictures into an output folder, run
   `STONKS_README_OUT=... test/qml/readme.sh` (or `--marketplace`).
4. On that commit, compare every picture with the last release's, drawn
   afresh, and run the walks on 4.0.6's shell. Every check must pass, and
   the marketplace's security scan must find nothing.
5. Run `git push origin dev:main`, tag `vX.Y.Z`, and publish the release
   notes. They say what the release changes for you, then how to update,
   then give a line for each change you'll notice, written plainly from
   the reader's point of view.
6. File the marketplace's verify form with `main`'s commit. Keep `main`
   still until the marketplace publishes it, and answer its maintainer
   within seven days.
