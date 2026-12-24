import { ipcRenderer } from "electron";
import { Channel, type HcInstallAnswer, isHcInstallAnswer } from "../shared/bridge.ts";

/** Asks the main process to install herdr-core; the answer comes only after `onPhase` had every phase. */
export async function installHc(onPhase: (phase: string) => void): Promise<HcInstallAnswer> {
  const sent = Promise.withResolvers<void>();
  const phase = (_event: unknown, name: unknown): void => {
    if (typeof name === "string") onPhase(name);
    else sent.resolve();
  };
  ipcRenderer.on(Channel.hcInstallPhase, phase);
  try {
    const answer: unknown = await ipcRenderer.invoke(Channel.installHc);
    if (!isHcInstallAnswer(answer)) throw new Error("the main process returned no install answer");
    // An invoke's answer can overtake messages sent before it, so it does not mean every phase is in (#4763).
    await sent.promise;
    return answer;
  } finally {
    ipcRenderer.removeListener(Channel.hcInstallPhase, phase);
  }
}
