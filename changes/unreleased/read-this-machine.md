### Before you update

- What an AI assistant may do over MCP holds for the machine it is paired with, reading included. In v0.1.156
  reading also covered the machines connected to that one. To let it work there too, pair it again with
  `machines`: run `doriface-host pair --mcp machines` on your machine (or `act,machines` and so on), then
  `doriface-host connect --mcp <link>` on the assistant's computer. An assistant that asks about a connected machine is
  told the same. Assistants added with `doriface-host mcp join` keep working as before.
- Without `act`, an assistant sees which program runs in a terminal, not the whole command line.
