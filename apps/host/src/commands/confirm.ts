/** Asks the person at this terminal; without one, or with any other answer than yes, it is no. */
export async function confirmOnTerminal(question: string): Promise<boolean> {
  if (process.stdin.isTTY !== true) return false;
  process.stdout.write(question);
  for await (const answer of console) return /^y(es)?$/i.test(answer.trim());
  return false;
}
