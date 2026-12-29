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

- Run `test/all.sh` before a pull request. While you work, name just the
  checks you need, such as `test/all.sh unit lint`. An unknown name lists
  them all.
- Some checks replay saved answers from Yahoo and Robinhood, whose terms
  forbid republishing them. On your clone those checks skip, the walk
  through the real interface among them, and the run ends
  `PASSED, N SKIPPED`. That's fine: say so in the pull request, and a
  maintainer runs the rest.
- So try a change to the interface by hand, in the panel and the window,
  with the mouse and with the keys, and say what you saw.
- Rules about prices, hours, and saved lists are plain JavaScript with
  tests beside them in `test/*.test.js`. Add yours there. It should fail
  only when something a person relies on breaks.
- Stonks supports Omarchy 4.0.6 and later. If you use something new from
  `qs.Ui` or `qs.Commons`, check that 4.0.6 has it.

## Pull requests

- Fixes are welcome. For a new feature or a new look, open an issue first,
  since Stonks' product rules turn many ideas down.
- Branch from `dev` and target `dev`, since `main` is what users install.
  Leave the version in `manifest.json` alone.
- Rebase onto `dev` first. In the description, say what you ran, what you
  saw, and what you couldn't check. Leave out anyone's lists, screens, and
  home paths. Commit no screenshots, since every install clones every
  branch.
- If your change runs a command, touches a file, or contacts a host, update
  **Data and updates** in the README to match.
- cubic, an AI reviewer, may comment on your pull request. Fix what it finds
  that's right, and say why when you think a finding is wrong.
- Report a security problem privately, through the Security tab.
