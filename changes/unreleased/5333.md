### Before you update

- What an AI assistant may do over MCP is now set when you pair it. An assistant that is already paired can list and read
  your terminals. To let it type, run commands or change files, pair it again: run `doriface-host pair --mcp act` on your
  machine, then `doriface-host connect --mcp <link>` on the assistant's computer. `files` lets it read files and `mesh`
  lets it manage the mesh; give several with commas. A call it may not make says what it needs. Phones, browsers and
  connections between your machines keep working as before, and so do assistants you added with `doriface-host mcp join`.
