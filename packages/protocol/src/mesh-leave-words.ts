/**
 * The two sentences shown with the command that leaves a mesh first: the host's refusal and the card when this computer
 * is in the mesh already (#5262). Kept together here, apart from the code that shows them, so their wording can be
 * reviewed and changed in one place. On Windows the command is PowerShell's, and the sentences name it; every other
 * system keeps the original words.
 */
export interface MeshLeaveWords {
  /** What the host's refusal says before the command. */
  readonly joinAgain: string;
  /** What the card says when this computer is in the mesh already. */
  readonly already: string;
}

const OTHER: MeshLeaveWords = {
  joinAgain: "To join another one, run this here, then join again:",
  already: "If it was disconnected from the mesh, leave it here first, then add it again.",
};

const WINDOWS: MeshLeaveWords = {
  joinAgain: "To join another one, run this here in PowerShell, then join again:",
  already: "If it was disconnected from the mesh, leave it here first in PowerShell, then add it again.",
};

/** The leave-mesh sentences for Windows (`windows` true), and the unchanged words everywhere else. */
export const meshLeaveWords = (windows: boolean): MeshLeaveWords => (windows ? WINDOWS : OTHER);
