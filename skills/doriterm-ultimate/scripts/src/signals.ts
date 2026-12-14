// A signal's name from the number hc reports. Only numbers POSIX fixes on every system hc runs on
// are named; the rest (SIGUSR1 is 10 on Linux, 30 on macOS) keep their number alone.
const PORTABLE: Readonly<Record<number, string>> = {
  1: "SIGHUP",
  2: "SIGINT",
  3: "SIGQUIT",
  6: "SIGABRT",
  9: "SIGKILL",
  14: "SIGALRM",
  15: "SIGTERM",
};

export const signalName = (signal: number | undefined): string | undefined =>
  signal === undefined ? undefined : PORTABLE[signal];
