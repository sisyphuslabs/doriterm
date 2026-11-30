### Machine mesh

- A host whose link to the relay died without a close (after sleep, a VPN or network change) notices within 75 s and
  reconnects, instead of staying offline to every other device until restarted. (#2378)
- The status bar says Mesh offline, with the reason, while this machine's host cannot reach the relay, instead of
  Connected while the other devices see it offline; `doriface-host mesh status` says it too. (#2378)
