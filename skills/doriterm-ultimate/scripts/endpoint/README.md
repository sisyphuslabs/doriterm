# endpoint

The program herdr-bunshin installs on a machine and reaches through hc. It may start processes and
listen on a unix socket; `src/` may not, and never imports from here. The wire contract both sides
share is `src/bunshin/wire.ts`.
