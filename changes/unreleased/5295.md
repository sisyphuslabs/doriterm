### Workspace

- While the connection is down, New tab, Split right, Split down, Show inspector and the other controls that open a new
  terminal wait, whatever the layout was doing as the line dropped. Each says why, also when it is pressed ("Not connected
  to studio", "build-box is offline"), starts nothing later, and comes back by itself. A drop shorter than a second and a
  half does not change how they look. (#5085)
- While this page is not connected, the machines in the sidebar, on a phone and in Devices no longer read Connected, and
  neither does the status bar. They change once the drop has lasted a second and a half, Devices says why, and all come
  back by themselves. (#5135)
- With no network, New tab and the other controls that open a new terminal wait at once, instead of starting what was
  pressed when the network is back. (#5135)
