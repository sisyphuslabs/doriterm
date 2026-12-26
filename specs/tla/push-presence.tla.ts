// PushChannel: the host knows the pane this device shows while a stream that told it stands.
// One pane, one saved route; a drop of the connection resets the channel and its return presents again.
let shown = false;
let connected = true;
let opening = false;
let timer = false;
let stream = false;

// focus(terminal) -> present()
export const show = () => {
  if (shown) return;
  shown = true;
  timer = false;
  if (!stream) opening = true;
};

// focus(null)
export const hide = () => {
  if (!shown) return;
  shown = false;
  timer = false;
  stream = false;
};

// #connect resolved, then the rest of #present: tell, or drop when the pane left view meanwhile
export const opened = () => {
  if (!opening) return;
  opening = false;
  stream = shown;
};

export const openFailed = () => {
  if (!opening) return;
  opening = false;
  timer = true;
};

export const timerFires = () => {
  if (!timer) return;
  timer = false;
  if (shown && !stream) opening = true;
};

// The host closed the stream: opened.ended
export const hostCloses = () => {
  if (!stream) return;
  stream = false;
  timer = true;
};

// followConnection: the path is gone -> reset(). An open under the old generation is closed, never adopted.
export const disconnect = () => {
  if (!connected) return;
  connected = false;
  opening = false;
  timer = false;
  stream = false;
};

// followConnection: a new path -> reset() and present()
export const reconnect = () => {
  if (connected) return;
  connected = true;
  opening = shown;
  timer = false;
  stream = false;
};

/** Nothing under way and a pane in view: the host has been told. */
export const hostKnowsThePane = () => !shown || !connected || opening || timer || stream;
export const noStreamWithoutAPane = () => !stream || shown;
