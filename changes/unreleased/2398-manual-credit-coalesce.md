### Terminal

- Coalesce manual `consumed()` terminal flow-control credits in the web/desktop renderer into 64 KiB steps (or a 100 ms quiet flush) to match `autoCredit` streams and cut per-frame `CREDIT` relay traffic. (#2398)
