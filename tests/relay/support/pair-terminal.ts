import { type ConnectRun, HOST_CLI } from "./connect-cli.ts";
import { within } from "./watch.ts";

/** `doriface-host pair` in a terminal of its own, as a person runs it. */
export function pairInTerminal(stateDir: string, relayUrl: string, ...args: readonly string[]) {
  let screen = "";
  const waiting: { readonly text: string; readonly seen: () => void }[] = [];
  const decoder = new TextDecoder();
  const command = [
    process.execPath,
    HOST_CLI,
    "pair",
    "--no-qr",
    "--state-dir",
    stateDir,
    "--relay",
    relayUrl,
    ...args,
  ];
  const run = Bun.spawn(command, {
    terminal: {
      cols: 400,
      rows: 50,
      data(_terminal, bytes) {
        screen += decoder.decode(bytes, { stream: true });
        for (const each of waiting) if (screen.includes(each.text)) each.seen();
      },
    },
  });
  const shows = async (text: string): Promise<string> => {
    const { promise, resolve } = Promise.withResolvers<void>();
    waiting.push({ text, seen: resolve });
    if (screen.includes(text)) resolve();
    await within(promise, `the terminal showing "${text}"`, 20_000);
    return screen;
  };
  return { shows, type: (text: string) => run.terminal?.write(`${text}\r`), exited: run.exited };
}
const DIGITS = /Compare this code there: (\d{3} \d{3})/;

/** The six digits a connecting device shows its person. */
export async function digitsOn(device: ConnectRun): Promise<string> {
  return DIGITS.exec(await device.says("Compare this code there"))?.[1] ?? "";
}

/** The link on a terminal that ran `pair`. */
export const linkOn = (screen: string): string => /doriface:\/\/pair#\S+/.exec(screen)?.[0] ?? "";
