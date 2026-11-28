# cache-clock

A live band above your prompt that shows how long your prompt cache stays warm.

```
● cache warm 41:12 ████████████████░░░░░░░░░
ctx 108k  |  rewrite if cold ≈ $1.73  |  5h 9% · week 59%  |  session $0.92
```

- A bar drains as the cache ages: green above half, yellow above 20%, red below, and `○ cache COLD` once it lapses.
- While the model is working the bar is full and cyan, because every request refreshes the cache.
- Shows context size, the estimated cost of re-writing it if the cache is cold, your 5-hour and weekly usage windows, and session spend.
- `/cacheclock` hides or shows the band. It stays out of the way while a survey is up.

## How it works

It never reads transcripts or sends extra requests. It restarts its clock whenever you send a prompt or a turn finishes with cache activity, and counts down your cache lifetime from there. Estimates only: it does not check the server's cache, and costs are list-price estimates, not your bill.

## Settings

- **Prompt cache lifetime**: `1h` (subscription default) or `5m` (API-key default).
- **Cache-write price override ($/MTok)**: set this if your model shows `n/a`.

## Install

```
claude plugin marketplace add tamer-sabry8/cache-mod
claude plugin install cache-clock@cache-clock
```

Requires a Claude Code build with mods support. Inspired by [cache-tax](https://github.com/karanb192/cache-tax). MIT licensed.
