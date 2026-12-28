// Run on a worker's machine by the one who hands a task out (src/task-ticket.ts): keeps or takes back one ticket. The
// task's id comes in DT_TASK and the ticket on standard input. No command of the skill's own: agents use `agents`.
import { runTicketCommand, ticketFolder } from "../src/task-ticket.ts";

const given = { act: process.argv[2] ?? "", id: process.env["DT_TASK"] ?? "" };
process.exitCode = await runTicketCommand(ticketFolder(), given, () => Bun.stdin.text());
