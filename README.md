# Stonks

Stonks is a stock ticker and watchlist for the Omarchy bar. Follow
stocks, crypto, ETFs, indexes, currencies and futures, with live charts
and overnight US prices. It's free, with no account or API key.

<img src="preview.png" alt="The Omarchy bar shows NVDA up 2.66% beside Apple and SPY on the watchlist, with its chart climbing to 216.57 after hours.">

[Demo](https://getstonks.app/) · [26-second film](https://getstonks.app/#film) · [Omarchy marketplace](https://plugins.omarchy.org/plugin.html?id=grvc.stonks)

```sh
omarchy plugin add https://github.com/gmchande/omarchy-stonks.git --enable
```

- **In the bar:** Scroll over the ticker to walk through your watchlist,
  right-click to switch bar styles, middle-click for a tiled window, or
  press `p` to pin one stock to the bar while browsing others.
- **Charts and overnight prices:** Switch across nine ranges from `1D`
  to `ALL`. On `1D`, point at the chart to see what the other stocks
  showed then. Click the bull or bear to replay the chart. When a US stock
  trades overnight, the closed day dims and tonight's prices carry on from
  it. The dashed line is the close.
- **Watchlists, search, and sorting:** Organize stocks, ETFs, indexes,
  currencies, futures, and crypto into named watchlists, press `a` or
  `/` to find and preview symbols, and sort by `Manual` (drag rows),
  `% change`, or `Symbol`.
- **Two looks and optional sound:** Press `s` to toggle Smooth and Retro
  using your Omarchy theme colors, with optional market-bell and chart
  sounds in the `⋯` menu.
- **Widescreen screenshots:** Click the camera button to grab a 16:9 card
  with the price, its change, and the time (use `←` `→` to pick a moment
  before clicking the camera). Stonks copies it to your clipboard and
  saves it to your screenshots folder.

## Shortcuts

Everything works with the mouse alone. Common keys:

| Key | Does |
| --- | --- |
| `↑` `↓` `Enter` | Move through rows and show a chart |
| `←` `→` | Move along the chart |
| `[` `]` | Change the range |
| `a` or `/` | Find or add a symbol |
| `w` `o` `u` `m` | Open your watchlists, open Sort, switch `%` and amount, open `⋯` menu |
| `p` | Pin the selected stock to the bar, or unpin it |
| `s` | Switch Smooth and Retro |
| `?` | Every other shortcut |

## Data and updates

Stonks runs on Omarchy 4.0.6 and later. It reads public market data from
`query1.finance.yahoo.com`, `query2.finance.yahoo.com`, `fc.yahoo.com`,
and `api.robinhood.com`, and checks for new releases on
`raw.githubusercontent.com`. Quotes show each listing's currency and
exchange time without guessing or converting. Stonks updates the market
cap and P/E or P/S as the price moves, and Yahoo's P/E can include its
exchange rate when earnings are reported in another currency. Average
volume, the 50- and 200-day averages, yields, fund fees and assets, coin
supply, and futures' expiry and open interest are Yahoo's own, read once
a day for the listings in view, and left out where Yahoo has none.

Your watchlists live in `~/.config/omarchy/grvc.stonks.json`, and
cached prices, the once-a-day figures, and synthesized chart sounds live
under `$XDG_CACHE_HOME/grvc.stonks/` (default `~/.cache/grvc.stonks/`).
Update with `omarchy plugin update grvc.stonks` followed by
`omarchy restart shell`.

### What it runs

Stonks keeps no background helpers running and starts commands only when
it needs to fetch, save, paste, play a sound, take a screenshot, or
update. Finite commands run under `timeout` (and shell pipelines under
`setpriv` so nothing outlives a timeout):

- **Market data and release checks:** `curl` (`-q`, HTTPS only, redirects
  off, and URLs passed over standard input) with `stdbuf` and `head` to
  cap responses from the five sites above.
- **Files and paste:** `mkdir`, `chmod`, `realpath`, `stat`, `dd`,
  `mktemp`, `mv`, `rm`, `ln`, and `cat` to read and atomically swap your
  watchlists file (`0600`), keep your cache folder (`0700`) and staged
  screenshots private, and save through a dotfiles symlink without
  overwriting concurrent edits or read-only files; `wl-paste` and `head`
  to cap text pasted into search and watchlist fields off the shell's
  thread.
- **Screenshots (camera button):** `wl-copy` to copy the PNG to the
  clipboard, `omarchy-notification-send` to confirm the save, and your
  configured editor (`omasnap`, `$OMARCHY_SCREENSHOT_EDITOR`, or
  `tensaku-edit`) if you click the notification to edit it. Files land
  in your configured Omasnap or Pictures screenshots folder.
- **Optional sounds (`⋯` menu):** `pw-play` for chimes and market bells
  (with a `setpriv`-guarded silent stream holding PipeWire awake only
  while scrubbing or replaying), and `omarchy-shell notifications isDnd`
  to stay silent during Do Not Disturb.
- **Updates (footer button):** `git` (for a git clone), `flock`,
  `omarchy plugin update`, and `omarchy-shell` / `omarchy restart shell`
  in a floating terminal when you ask to update.

If Stonks stays in your bar, a heart on [Omarchy Plugins](https://plugins.omarchy.org/plugin.html?id=grvc.stonks) helps other people find it.

MIT License.
