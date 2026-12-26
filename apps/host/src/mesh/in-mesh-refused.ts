import { JoinRefused } from "@doriface/mesh/join";

/**
 * A join refused because this host is in a mesh already. The command that leaves that mesh travels beside the refusal's
 * words as data, checked as a string when read, so an app never reads a command out of an error's text (#5262).
 */
export class InMeshRefused extends JoinRefused {
  readonly leave: string;

  constructor(message: string, leave: string) {
    super(message);
    this.leave = leave;
  }
}
