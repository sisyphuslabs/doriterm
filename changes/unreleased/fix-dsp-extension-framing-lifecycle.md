### Terminal

- Fix the omo DSP extension dropping coalesced or split control frames and leaking raw control bytes into the composer.
- Fix concurrent startup replies and shutdown during startup in the omo DSP extension so transcripts are not duplicated and background timers do not leak after shutdown.
