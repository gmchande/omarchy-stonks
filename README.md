# Stonks

Stonks puts your watchlist in the Omarchy 4 bar. Scroll over the ticker
to switch stocks. Click it for the chart and your lists.

<img src="preview.png" alt="The Omarchy bar shows NVDA up 2.66%. NVIDIA sits between Apple and SPY on the watchlist. Its chart shows the climb to 216.57 after hours.">

Follow stocks, ETFs, indexes, currencies, futures and crypto. US stocks and
ETFs show pre-market, after-hours and overnight trades when available.
Stonks is free. You don't need an account or API key.

[Try the demo](https://getstonks.app/) · [Watch the 26-second video](https://getstonks.app/#film) · [Omarchy marketplace](https://plugins.omarchy.org/plugin.html?id=grvc.stonks)

## Install

Stonks runs on Omarchy 4.0.6 and later. Install from
[gmchande/omarchy-stonks](https://github.com/gmchande/omarchy-stonks):

```sh
omarchy plugin add https://github.com/gmchande/omarchy-stonks.git --enable
```

Omarchy asks you to confirm and choose where the ticker goes. The default
is the center of the bar. Stonks runs without a sandbox.
[See what it runs](#what-it-runs).

<details>
<summary>Manual setup and older versions of Omarchy</summary>

Leave out `--enable` and say no when Omarchy offers to enable the plugin.
Once you've read the code, run `omarchy plugin enable grvc.stonks`.

On Omarchy 4.5 and later, Stonks follows the shell's animation settings,
presses in like the bar's icons and saves screenshots where Omasnap does.

</details>

## Your first watchlist

Stonks starts with NVDA, AAPL, MSFT, SPY, TSLA and BTC-USD.

- **Add a stock.** Click the ticker, choose **+ Find or add a symbol** and
  type a name or symbol. Click **Add** beside a result. Click the × beside any
  starter stock to remove it.
- **Read a move.** Point along the day's chart to see what the stock and
  the rest of your list were doing at that moment. A dash means the stock
  had no trade yet on its chart. Click the bull or bear
  to replay the chart.
- **Keep the chart open.** Middle-click the ticker for a tiled window.
  Right-click to change how the ticker looks.

When a US stock trades overnight, the day's chart fades. The bright line
shows overnight trades. The dashed line marks the close.

## Guide

Press `?` or choose **⋯ → Keyboard shortcuts** to see the keys. You can do everything with the mouse.
Stonks doesn't track holdings, send price alerts or show news.

<details>
<summary>The pill in your bar</summary>

<img src="media/pill.png" width="200" alt="The pill five ways: a sparkline, a sparkline with the price, an arrow, text with the price, and an icon for the day">

The ticker, or pill, follows the last stock you looked at. To keep one
stock there, right-click its row and choose **Pin to bar**. Scrolling
over the pill leaves it pinned. Click the pin beside the symbol to
unpin it, or press `p` on a row to pin or unpin it.

Choose **⋯ → In the bar** to preview the five looks, or right-click the
pill to cycle through them. The right section and
the tray start with the icon. A bull means up and a bear means down.
On a side bar, choose the icon or the symbol above its change.

Drag the pill to move it. Point at it for the price if it's hidden,
the symbol and move behind the icon, the time of a late price or the
name of the trading session. At night it shows the overnight move, with
the previous day in grey. Point at it to see how the day ended.

</details>

<details>
<summary>Reading the chart</summary>

<img src="media/scrub.png" width="480" alt="The panel scrubbed back an hour and a half, to 10:16 in the morning. The price, the change, and the rows show that moment">

**Time.** The header shows the live market status, even when you move
along the chart or replay the day. The time above the price follows the
chart. If a range fails to load, the day stays on screen. Click **Retry**
beside the time to ask again.
Stonks knows the holidays and early closes for New York, US over-the-counter
stocks, Toronto, London, Frankfurt, Tokyo, Hong Kong and Sydney.

Pick one of nine ranges, from 1D to ALL. Stonks keeps that range as
you switch stocks. The rows always show the day. Click **%** (or **±**)
at the right of the list header, or press `u`, to switch between percent
and amount. On 1D, clicking the change beside the price switches too.

**Price.** US stocks include the latest trades outside regular hours.
Elsewhere the price comes from the regular session. A saved price waiting
for a refresh says "As of" with its time. At night a price more than two
minutes old also dims.

**Change.** On 1D, the dashed line marks the close Stonks measures from.
Look under the price for that close. When the large price is still the
close, look there for the pre-market or after-hours price instead. The
line under the move names the session and gives the change in the other
unit. Indexes move in points. A coin's day is the last 24 hours. Longer
ranges measure from their start.

On a US stock's first day, every range measures from the IPO price and
says "Since IPO". Until the first trade, you'll see the IPO price, with
no change and an empty chart.

**Figures.** The chart marks the low and high where they happened.
On 1D these are the lowest and highest points on the line. Below the
chart, **Volume** covers the selected range. The **52 weeks** bar shows
where the price sits between the year's low and high. Both ends
include trades outside regular hours that go beyond Yahoo's figures.

Stonks updates Yahoo's market cap and P/E as the price moves. It leaves
those figures blank unless Yahoo quotes the latest price and the price
behind the figures in the same unit. If a company reports earnings in
another currency, Yahoo's P/E includes its
exchange rate. When there's no P/E, Stonks shows P/S if the company
reports sales in the listing's currency. That's market cap divided by
the last 12 months of sales. Stonks never converts a price.

**The trading day.** On 1D the line stops at the latest price. The empty
space to its right is the session still to come. Charts run from open to
close, starting earlier when pre-market trades and opening out to 20:00
New York time once an after-hours trade arrives. The regular session is
bright. Pre-market and after-hours trades draw faintly.

<img src="media/night.png" width="480" alt="SPY's panel on a Tuesday night: 713.57 overnight, down 0.72% from the day's close of 718.78. The day that closed draws faint, green above the dashed line at that close and red below, and tonight's trades draw bright red at its end">

**Overnight.** SPY closed at 718.78 in this example. At 713.57 it was
down 5.21 overnight, or 0.72%. The pill, chart and SPY row all measure
from that same close.

The chart keeps the last trading day and makes room for overnight and
pre-market trades at the end. Closed hours, weekends and holidays take
no space. The first of those trades starts the next day's move. The
dashed line shifts to the latest close. Above it is green, below it red.
The old day thins out, or lights every other cell in retro. The current
session is bright.

Stonks shows the night for a US stock when Robinhood reports a trade
between 20:00 and 04:00 tonight or the night before. Robinhood also
fills gaps of at least half an hour in Yahoo's pre-market or after-hours
chart, without replacing any Yahoo prices.

When any stock in the list trades overnight, the other rows tell you
which day they show. After the open,
the chart keeps the previous day until it has three five-minute bars for
the new one. US pre-market bars count, so the chart can switch at the
open.

</details>

<details>
<summary>Your lists</summary>

<img src="media/lists.png" width="480" alt="The list menu open over the rows: All with seven symbols, US with four, New list, and Manage lists">

**All** holds every symbol you follow. Click the list name to switch,
create or manage lists. Right-click a stock and pick **Choose lists…**
or Ctrl-click it. Pick **New list…** to start one with that stock.

Press `/` to search. Try `gold` for gold futures, `10y` for the US Treasury
yield or `euro` for EUR/USD. These benchmarks lead the results, followed
by matches in your list and then Yahoo's other results. Futures follow
the front contract as it changes. You can't pick an expiry date.
Treasury yields show a percent. Their change in points (PTS) is the
difference between the two rates.

Click a result to preview its chart. You can change ranges while you
look. Click **Add** to add it or **Show** to open a stock already in
your list. Enter takes the highlighted result.
In a new list, matches from All come first and search
stays open until you click **Done** or press Esc.

Removing a stock from All removes it everywhere. Stonks asks first if
another list holds it. Click Undo within five seconds, or use `Ctrl+Z`
until you change a list again.

Click **↑↓ Manual** to sort by **% change** (high to low or low to high)
or by **Symbol** (**A to Z** or **Z to A**). Change always ranks by
percent, even when the rows show amounts. Choose **Manual** to drag rows
yourself. Hold one at either edge to scroll. Drag lists in Manage lists
to reorder them. All stays first.

</details>

<details>
<summary>The window, key bindings and app launcher</summary>

<img src="media/window.png" width="720" alt="Stonks' window: the panel's chart and rows, at the window's width">

Choose **⋯ → Open in a window** for a tiled window with the same chart and rows.
Middle-click the pill, or run `omarchy-shell grvc.stonks toggleWindow`. To
float it, add a window rule for class `org.quickshell` and title `Stonks`.

To open the panel or the window with a key, add an `o.bind` line to
`~/.config/hypr/bindings.lua` with a key of your choice and one of these
commands:

```sh
omarchy-shell shell toggle grvc.stonks     # the panel
omarchy-shell grvc.stonks toggleWindow     # the window
```

To use the window without the pill, run `omarchy plugin disable
grvc.stonks`, then add `{ "id": "grvc.stonks" }` to `plugins` in
`~/.config/omarchy/shell.json` to keep Stonks loaded. To bring the pill
back, remove that entry and run `omarchy plugin enable grvc.stonks`.

To add Stonks to the app launcher:

```sh
cp ~/.config/omarchy/plugins/grvc.stonks/share/stonks.desktop ~/.local/share/applications/
mkdir -p ~/.local/share/icons/hicolor/scalable/apps
cp ~/.config/omarchy/plugins/grvc.stonks/share/grvc.stonks.svg ~/.local/share/icons/hicolor/scalable/apps/
```

</details>

<details>
<summary>Smooth or retro</summary>

<img src="media/retro.png" width="480" alt="The panel in retro: block digits and a chart of pixel columns">

Stonks opens in smooth, with plain digits and a line chart. Retro draws
the price in block digits and the chart in pixel columns, the way Omarchy
draws its logo. Press `s`, or click the small chart icon at the top right,
to switch.

<img src="media/light.png" width="480" alt="The panel on Catppuccin Latte, a light theme, in Stonks' own green and red, made for a light background">

Both use your theme's green for up and its red for down, never its accent
color, which Omarchy keeps for what's selected. Where a theme's pair is
missing, too alike or too faint, Stonks uses its own. On a clear bar over
a light wallpaper, the pill's green and red darken with the bar's text.

</details>

<details>
<summary>Sounds</summary>

Turn on **Sounds** under **⋯** to hear a sample. Then adding,
removing or undoing a row makes a short sound, a screenshot clicks like a
shutter, a replay plays the line as it draws, and the chart chimes as you
run the pointer along it. A soft bell rings as the market of the stock you
last looked at opens and closes, unless Do Not Disturb is on, Omarchy doesn't
say it's off, or an app is recording from your microphone. Refreshes and
prices make no sound.

</details>

<details>
<summary>Screenshots</summary>

Click the camera at the top right for a picture of the chart, sized so X
shows it whole. It shows the company's name, the price and its move, the
two lines under them, and the price's date, time and zone. Your list is
never in it. To take a moment on the chart, press `←` `→` to move to it,
then click the camera without crossing the chart, since the pointer leaving
the chart takes it back to now.

Like Omarchy's own screenshots, it goes to your screenshots folder and the
clipboard, with a notification that opens it in your screenshot editor.

</details>

<details>
<summary>Keys</summary>

| Key | Does |
| --- | --- |
| `?` | Open or close the keyboard shortcuts |
| `↑` `↓` | Move the selection |
| Page Up or Page Down | Move a screenful |
| Home or End | First or last row |
| `⏎` | Show the selected row's chart |
| `a` or `/` | Find or add a symbol |
| `p` | Pin the selected stock to the bar or unpin it |
| Delete or Backspace | Remove the selected row |
| `Ctrl+Z` | Undo a removal |
| `r` | Refresh the prices |
| `←` `→` | Move along the chart |
| `[` `]` | Change the range |
| `s` | Switch between smooth and retro |
| `w` | Open the list menu |
| `o` | Open Sort |
| `u` | Switch between `%` and `±` |
| `m` | Open More (⋯) |
| `Ctrl+↑` `Ctrl+↓` | Move a row in Manual, or a list in Manage lists |
| `Esc` | Close |

In **Sort** and **More**, ↑ ↓ or `j` `k` move between choices. Enter or
Space picks one. Esc goes back. Press the menu's key again to close it.

In Manage lists, Page Up, Page Down, Home and End move the selection.
Enter renames a list. Delete or Backspace asks to delete it. Enter
confirms. The stocks stay in All.

In the panel, `j` `k` move the selection, `h` `l` move along the chart,
Space shows the selected row's chart, `x` removes the selected row, and
Tab or `Shift+Tab` switches to the bar's next or previous panel.

</details>

## If something's wrong

A **!** on the ticker means a refresh failed or is late. Point at it
for details. Press `r` in the panel to retry unless the price server
has asked Stonks to wait.

<details>
<summary>What each message means, and what to do</summary>

- **"Can't connect".** Yahoo sent nothing back. Rows keep the price they
  had, with its time. Check your internet: if other sites load, Yahoo may
  be down. Stonks retries within two minutes, and `r` retries at once.
- **"Server busy" or "The price server is busy".** Yahoo asked Stonks to send fewer requests. Stonks
  retries at the time shown, at most 36 minutes on, and `r` won't hurry
  it.
- **"Not updating" or "No data" on a row, or "Can't get prices" on the top
  line.** A price hasn't come in time. Rows keep the price they had, with
  its time, and Stonks keeps trying, less often the longer Yahoo stays
  away. If Yahoo has changed what it sends, only a newer Stonks can fix
  it.
- **"Refresh failed" or "No data for this symbol" on a row.** Yahoo has
  nothing for the symbol, or sent a broken answer three times in a row.
  After a merger or a rename, search for the company to find what Yahoo
  calls it now. A delisted company may be gone for good. At night it can
  also mean Robinhood didn't answer, so a newer trade may be missing, and
  Stonks asks again within 5 minutes.
- **"As of" while the market is open.** Yahoo sends some prices late. When
  we measured, London, São Paulo and the VIX came 15 minutes late, and
  Mexico 20, while Nasdaq, NYSE, Toronto and crypto came within a minute.
  [Yahoo's table](https://help.yahoo.com/kb/SLN2310.html) lists the rest.
  An overnight price is Robinhood's last trade, which Stonks asks for
  every minute. After two minutes the panel shows “As of” and the trade
  time beside the symbol, just as it does by day. After 15 minutes the
  overnight price and move turn grey.
- **A price looks wrong.** Check the currency, since Stonks never converts.
  PENCE means pence, as Yahoo quotes many London listings, so 3,580.00 is
  £35.80. For a US stock, the large price may be a trade after the close.
  Stonks leaves out prices of zero or less, and stray points in Yahoo's
  charts.
- **A dash for the move, with "First trades · move soon".** For a few
  minutes after a stock in London, Frankfurt, Tokyo, Hong Kong, Sydney or
  Toronto first trades, Yahoo can still count its day from the close
  before last, so Stonks counts from the last close it saw itself. If it
  hasn't seen one, the move shows a dash until the stock has traded for
  ten minutes.
- **"No trades today", "No trades on" a day, or "Traded only at" a time.**
  The listing traded too little that day to draw a line.
- **"Not traded yet".** A new listing hasn't had its first trade. Its IPO
  price shows until it does.
- **"1W unavailable" or "Couldn't search", with RETRY.** Yahoo didn't send
  that chart or those results. Click RETRY, or in search reach it with `↓`
  and press `⏎`. After "Server busy", RETRY works once Yahoo lets Stonks
  back in, at most 36 minutes on.
- **"Couldn't search · try other words".** Yahoo can't search for what you
  typed, such as an emoji. Type other words.
- **"market hours unknown".** Stonks' calendar of holidays and early
  closes for this exchange has run out, so it can't say when the market
  opens. Prices and times are still right. [Update Stonks](#update) for a
  new calendar.
- **"Couldn't load your lists" in the footer.** Your lists file,
  `~/.config/omarchy/grvc.stonks.json`, can't be read or isn't valid JSON,
  often after a hand edit. Stonks won't write over it, so changes you make
  meanwhile are lost when it reads the file again or the shell restarts.
  Fix the file and save it, and Stonks reads it at once, or remove it to
  start over.
- **"Your changes aren't saved" in the footer.** Stonks can't write your
  lists file, and a restart loses every change since the last save. With
  "click to try again", the disk is full or the file or its folder is
  read-only: free some space or fix the permissions, then click the
  footer. With "fix or remove", Stonks can't read the file: fix it or
  remove it, as above.

To report a wrong price or anything else, use the
[bug form](https://github.com/gmchande/omarchy-stonks/issues/new?template=bug.yml).
For a price, give the symbol, the range and the time, what Stonks showed,
and what your broker or the exchange showed then.

</details>

## What it runs

Prices come from Yahoo Finance and Robinhood, in the listing's currency
and on the exchange's clock. Stonks shows **As of** and the trade time
when a price is more than two minutes old while its market trades.

With the panel closed, 152 stocks and one screen, Stonks uses about 0.1%
of one core. It stops fetching prices when all screens are off.

Robinhood supplies overnight prices from 20:00 to 04:00 New York time.
Its data is for personal use. Yahoo's endpoints are unofficial.
Either service can change or stop without notice. Stonks is independent
of both and gives no investment advice.

<details>
<summary>The commands it runs, the sites it asks, and the files it writes</summary>

**Commands**, all of which Omarchy ships:

- `curl` for every request, with a time limit and a size cap, and `stdbuf`
  with `head` to stop what it hands on at that cap.
- `sh`, `mkdir`, `chmod`, `stat`, `readlink`, `mktemp`, `ln`, `mv` and `rm`,
  to make and save its files readable only by you and confirm your lists
  file hasn't changed while replacing it.
- `sh` with `dd` (and `stat` and `readlink` for your lists), to read
  your lists, the last prices, your theme's colours and the settings it reads
  from Omarchy and Omasnap: only an ordinary file, and only up to a size cap
  far above what a real one holds.
- `timeout`, to stop every command that should end if it hangs, and
  `setpriv`, so that if the shell stops a command outright, what the
  command started stops with it.
- When you paste into search or a list's name: `bash` with `wl-paste` and
  `head`, to read what you copied. A paste over 4 KB, or one that takes
  over 2 seconds, pastes nothing. When you select text there with the
  pointer, `wl-copy`, so a middle-click elsewhere pastes it.
- With sounds on: `pw-play` for each sound; `pw-cat` playing silence while
  you move along the chart, so each chime plays at once; as the bell is
  due, `bash` with `omarchy-shell notifications isDnd` and `pw-dump`, to
  check Do Not Disturb and that no app is recording; and `sh` with
  `md5sum` and `head`, once a run, to check its saved sounds.
- For a screenshot: `sh` with `sed`, `tail`, `date`, `head`, `mktemp`,
  `ln`, `dd` and `rm` to find your screenshots folder and save the file
  without replacing another, `wl-copy` for the clipboard, and
  `omarchy-notification-send`. A click on the notification opens the
  picture in `omasnap`, or without it in `tensaku-edit` or the editor
  `OMARCHY_SCREENSHOT_EDITOR` names.
- Only when you ask for an update: `omarchy plugin update grvc.stonks` in
  a terminal, under `flock` so only one runs at a time. When `git` shows
  the update moved Stonks' folder, `omarchy-shell grvc.stonks
  restartIfSaved`, and Stonks runs `omarchy restart shell` unless it has
  changes it hasn't saved. After an update run elsewhere, `omarchy restart
  shell` alone, when you click the footer.

**Sites**, and nothing else:

- `query1.finance.yahoo.com` for prices and charts. When the shell starts,
  Stonks asks for a price for each row. With only the pill on screen,
  it then checks just that stock every minute while its market trades,
  every 5 minutes
  before and after the session, and every 15 minutes while it's closed.
  With the panel or the window open, it also asks for the rest of All, the
  rows in sight first: every minute while a row's market trades and every
  5 minutes before and after the session, but every minute for the stock
  on show, and never for a row whose market hasn't traded since its last
  price. After that first fetch, with no pill in a bar, it asks nothing until you open the panel
  or the window. It also asks for a search result you pause on. To change
  "every minute", set `"refreshIntervalSec"` in
  `~/.config/omarchy/grvc.stonks.json` to a number of seconds from 30 to
  900. Stonks asks for market cap, P/E and sales only when you view a
  stock's chart. It keeps those figures in memory for a day.
- `query2.finance.yahoo.com` for search as you type, asking for each word
  once while search is open.
- `fc.yahoo.com` for the anonymous cookie Yahoo requires for market
  cap, P/E and sales. Stonks asks when it first needs the cookie, then
  again if Yahoo rejects it or the request fails. It keeps the cookie
  in memory until the shell restarts.
- `api.robinhood.com` for overnight prices, and for trades that fill a
  stretch Yahoo left empty. For US stocks in sight (or the stock the pill
  shows), it asks the day each listed, again 5 minutes later if that fails,
  and re-checks once a day until the listing is more than 30 days old.
  Through the night it asks about the pill's stock and, with
  the panel or the window open, the stock on show and the rows in sight,
  with one past each edge, for the trades each one's chart draws every 5
  minutes, which say whether it trades at night; and for the last trade
  of the pill's stock and, while the panel or the window is open, the list
  on show, every minute, as often as `"refreshIntervalSec"` sets for
  Yahoo. It asks once more on a morning Yahoo has no prices for half an
  hour or more of the pre-market, and the same for a US stock or ETF you
  pause on in search.
- `raw.githubusercontent.com` for the newest version number, as the shell
  starts and once a day, when Stonks' folder is a clone of this repo. To
  turn this off, add `"updateCheck": false` to
  `~/.config/omarchy/grvc.stonks.json`.

Stonks asks for nothing while every screen is off. When a site turns it
away, it waits about as long as the site asks, or longer each time, up to
36 minutes.

**Files:**

- `~/.config/omarchy/grvc.stonks.json`: your lists and settings.
- `~/.cache/grvc.stonks`, or `$XDG_CACHE_HOME/grvc.stonks` when that's
  set: the last prices, and the sounds Stonks makes for itself.
- Each screenshot, as `stonks-<symbol>-<date>_<time>.png` in the folder
  Omarchy's own screenshots use.

Only you can read the cache folder, and Stonks makes your lists file (or
the file it links to) readable only by you when it creates or saves it.
[`test/boundaries.sh`](test/boundaries.sh) fails if any code outside a few
allowed files runs a command, reads or writes a file, or makes a request.

</details>

## Update

```sh
omarchy plugin update grvc.stonks
omarchy restart shell
```

<details>
<summary>Updating from the panel</summary>

Click the footer when it says "Update to …". A terminal opens, shows
what changes and asks. Say yes, and it updates Stonks and restarts the
shell. If Stonks has changes it hasn't saved, or can't read your lists
file, it updates without the restart; once that's resolved, the footer says
"Updated to … · click to restart the shell", as it does after an update run
anywhere else.
Stonks never updates itself.

From 1.2.1 or earlier, the terminal first stops at a page of the changes,
which `q` closes. Then say yes.

</details>

## Remove

```sh
omarchy plugin remove grvc.stonks
```

This keeps your lists, settings, cached prices and any shortcuts you added.

<details>
<summary>Delete saved data and optional shortcuts</summary>

Run only the lines for the files you want to delete.

```sh
rm ~/.config/omarchy/grvc.stonks.json   # your lists; keep it to reinstall later
rm -r "${XDG_CACHE_HOME:-$HOME/.cache}/grvc.stonks"
rm -f ~/.local/share/applications/stonks.desktop ~/.local/share/icons/hicolor/scalable/apps/grvc.stonks.svg
```

If you added them, also delete the `{ "id": "grvc.stonks" }` entry from
`plugins` in `~/.config/omarchy/shell.json`, and the `o.bind` lines from
`~/.config/hypr/bindings.lua`.

</details>

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) says how to run your own copy, test it,
and send a change.

License: MIT, see [LICENSE](LICENSE). The sounds in `sounds/`, and the ones
Stonks makes as it runs, were made from code for Stonks. They're MIT too.

If Stonks earns a place in your bar, a heart on
[its marketplace page](https://plugins.omarchy.org/plugin.html?id=grvc.stonks)
helps the next person find it.
