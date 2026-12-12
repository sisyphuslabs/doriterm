### Host

- The host reads its terminals' git state less often while nothing changes: each tick that finds the same facts doubles the wait, up to 40 s, and any change brings back the 5 s pace. On Windows each read starts several processes. (#3664)
