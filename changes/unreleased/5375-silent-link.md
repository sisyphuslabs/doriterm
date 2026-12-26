### Reliability

- When the web app gives up a connection that fell silent, the host keeps the session, so it goes on over the next one.
  After a sleep of 45 seconds or more a terminal could say "Typed input may not have arrived" although the input had
  run. (#5375)
