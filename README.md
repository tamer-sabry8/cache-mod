# cache-clock

A live band above your prompt that shows how long your prompt cache stays warm.

![cache-clock showing a warm cache with 59:50 left](docs/warm.png)

- A gauge drains as the cache ages. Color means one thing, the health of the cache. Everything else is neutral.
- While the model is working it reads `LIVE`, because every request refreshes the cache.
- **Keep warm** button: sends a tiny tool-less ping shortly before the cache would lapse (10 minutes before on a 1h cache), for a window you set (default 4 hours). It stops by itself if the cache has already lapsed or a ping would have to rewrite it. A ping reads the cached context, so it costs a small fraction of a rewrite.

| Phase | When (1h cache) | Look | Motion |
| --- | --- | --- | --- |
| `WARM` | more than 12 min left | green | a slow glint travels the gauge |
| `LOW` | 12 min to 5 min | amber | the leading edge breathes |
| `EXPIRING` | under 5 min | red | the dot and the leading edge blink |
| `COLD` | lapsed | gradient: red at both ends, black in the middle | still |

All motion runs on the one-second beat and can be switched off in settings.

Also in the band: context size, the estimated cost of re-writing it if the cache is cold and, where your plan reports them, your 5-hour and weekly usage windows and session spend. `/cacheclock` hides or shows the band, and it stays out of the way while a survey is up.

## How it works

It never reads transcripts, and it sends no requests of its own unless you press Keep warm. It restarts its clock whenever you send a prompt or a turn finishes with cache activity, and counts down your cache lifetime from there. Estimates only: it does not check the server's cache, and costs are list-price estimates, not your bill.

## Settings

- **Prompt cache lifetime**: `1h` (subscription default) or `5m` (API-key default).
- **Cache-write price override ($/MTok)**: set this if your model shows `n/a`.
- **Subtle animations**: on by default.
- **Keep warm window (hours)**: how long Keep warm runs before stopping by itself.

## Install

```
claude plugin marketplace add tamer-sabry8/cache-mod
claude plugin install cache-clock@cache-clock
```

Requires a Claude Code build with mods support. Inspired by [cache-tax](https://github.com/karanb192/cache-tax). MIT licensed.
