### Machine mesh

- Removing a machine from a mesh always works, even when the mesh log is nearly full: its last 256 places are kept for
  removals. A removal applies on the machine that made it at once, and mesh status warns once the log is past half
  full. (#3487)
