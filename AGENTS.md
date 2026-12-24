# Stonks

Stonks is a stock watchlist for the Omarchy shell (4.0.6+), in QML.
`CONTRIBUTING.md` covers running, testing, and releasing it.

## Boundaries

- **Scope.** Watchlist, charts, and bar ticker only — no holdings, news, or
  alerts.
- **Sources.** Market data comes only from Yahoo's and Robinhood's public
  endpoints (`README.md` **Data and updates**), with no account, API key, or
  extra hosts; Robinhood's logo never shows, since Stonks isn't affiliated
  with it.
- **True data.** People act on these prices: keep each listing's currency and
  exchange time (naming the zone when it differs from the reader's), never
  convert, adjust, or guess figures, and leave out what isn't known. The two
  README exceptions are market cap and P/E or P/S scaling with price from
  Yahoo's last figures, and Yahoo's P/E carrying its exchange rate; `!` means
  only that a refresh failed or is late.
- **Shell budget.** Stonks shares Omarchy's single GUI thread: start no
  processes at idle, fetch a listing only as often as its market moves, never
  fetch for a hidden surface or while every screen is off, and back off when a
  host refuses a request.
- **Saved lists.** Never overwrite a data file Stonks can't read, preserve
  unknown JSON keys, and keep every older release's data file readable
  (`test/data-files/`).

Also read @AGENTS.local.md when it exists: it holds this machine's rules.
