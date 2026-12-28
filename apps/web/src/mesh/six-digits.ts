/** Six digits as a person types or pastes them, grouped as hosts compare them ("482 913"); undefined until there are six. */
export function sixDigits(typed: string): string | undefined {
  const digits = typed.replaceAll(/[\s-]/g, "");
  return /^\d{6}$/.test(digits) ? `${digits.slice(0, 3)} ${digits.slice(3)}` : undefined;
}

/** What a wrong answer leaves, by the host's count; the third one ends the request. */
export function wrongDigitsText(triesLeft: number): string {
  if (triesLeft <= 0) return "Three wrong tries. The request has ended. Open a new invite.";
  return `These are not the digits. ${triesLeft === 1 ? "One try" : `${triesLeft} tries`} left.`;
}
