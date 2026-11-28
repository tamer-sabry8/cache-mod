# cache-clock

A live band above your prompt that shows how long your prompt cache stays warm.

![cache-clock showing a warm cache with 59:50 left](docs/warm.png)

- A gauge drains as the cache ages. Color means one thing, the health of the cache: green while it has time, amber in its last fifth, red (`COLD`) once it lapses. Everything else is neutral.
- While the model is working it reads `LIVE`, because every request refreshes the cache.
- Shows context size and the estimated cost of re-writing it if the cache is cold. Where your plan reports them, it also shows your 5-hour and weekly usage windows and session spend.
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
