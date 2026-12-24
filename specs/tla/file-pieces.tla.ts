// A file sent in pieces: putFile (apps/web/src/terminal/file-pieces.ts) over a session that drops and comes back.
// The file is two pieces. A session keeps what is on the way and brings it once after a drop; a lost one brings nothing,
// and the core then drops the part. Bounds: two drops. Omitted: a refused piece, a busy core, several files.
type Call = "none" | "piece" | "finish";
/** Where the one call on the way is: still travelling, taken by the core, or answered and travelling back. */
type Place = "to-core" | "answer";
type Told = "nothing" | "sent" | "not-sent" | "may-have-arrived";

let session: "up" | "away" | "lost" = "up";
let drops = 0;
let call: Call = "none";
let place: Place = "to-core";
let acked = 0;
let lastCallSent = false;
let told: Told = "nothing";
let got = 0;
let partKept = true;
let landed = 0;

export const appSends = () => {
  if (told !== "nothing" || call !== "none" || session === "lost") return;
  call = acked < 2 ? "piece" : "finish";
  place = "to-core";
  if (call === "finish") lastCallSent = true;
};
/** What reached the core before the session was lost is carried out all the same. */
export const coreAnswers = () => {
  if (call === "none" || place === "answer" || session === "away") return;
  if (partKept) {
    if (call === "piece") got += 1;
    else {
      landed += 1;
      partKept = false;
    }
  }
  place = "answer";
};
export const answerArrives = () => {
  if (call === "none" || place !== "answer" || session !== "up") return;
  if (call === "piece") acked += 1;
  else if (told === "nothing") told = "sent";
  call = "none";
  place = "to-core";
};
export const sessionDrops = () => {
  if (session !== "up" || drops === 2) return;
  session = "away";
  drops += 1;
};
export const sessionResumes = () => {
  if (session === "away") session = "up";
};
export const sessionIsLost = () => {
  if (session !== "away") return;
  session = "lost";
  if (told === "nothing") told = lastCallSent ? "may-have-arrived" : "not-sent";
};
export const coreDropsThePart = () => {
  if (session === "lost") partKept = false;
};
/** The call on the way is not answered in time: the app gives the file up and tells the core to drop its part. */
export const answerIsTooLate = () => {
  if (call === "none" || session !== "up" || told !== "nothing") return;
  told = lastCallSent ? "may-have-arrived" : "not-sent";
  if (call === "piece") {
    call = "none";
    partKept = false;
  }
};

export const landsAtMostOnce = () => landed <= 1;
export const landsOnlyWhole = () => landed === 0 || got === 2;
export const sentMeansThere = () => told !== "sent" || landed === 1;
export const notSentMeansNotThere = () => told !== "not-sent" || landed === 0;
/** The core takes a piece only at the offset it has reached. */
export const neverAheadOfTheCore = () => acked <= got;
