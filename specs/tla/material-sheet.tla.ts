// A slider change or navigation may cross the asynchronous sheet insertion.
// Model the latest choice, one document replacement, and a serialized insert queue.
let documentId = 0;
let ready = false;
let choice = 0;
let queued = false;
let inserting = false;
let target = 0;
let requested = 0;
let visible = -1;
let owner = -1;

export const navigate = () => {
  if (documentId === 0) {
    documentId++;
    ready = false;
    visible = -1;
    owner = -1;
  }
};

export const domReady = () => {
  ready = true;
  queued = true;
};

export const choose = () => {
  if (choice < 2) {
    choice++;
    queued = true;
  }
};

/** @fair */
export const show = () => {
  if (queued && !inserting) {
    queued = false;
    if (ready && visible !== choice) {
      target = documentId;
      requested = choice;
      inserting = true;
    }
  }
};

/** @fair */
export const inserted = () => {
  if (inserting) {
    inserting = false;
    // A key returned across navigation is retired rather than kept as the new document's sheet.
    if (target === documentId) {
      owner = target;
      visible = requested;
    }
  }
};

export const currentDocument = () => visible === -1 || owner === documentId;
export const newestWhenSettled = () => !ready || queued || inserting || visible === choice;
