import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { problemText, setupAssistant } from "./first-run";

async function main() {
  const { stdin, stdout } = process;
  if (
    !stdin.isTTY ||
    !stdout.isTTY ||
    process.argv.length !== 2 ||
    process.platform !== "linux" ||
    !process.getuid?.() ||
    !process.env.HOME ||
    process.cwd() !== process.env.HOME
  ) {
    process.exitCode = 1;
    console.error("Run ./atlas --assistant-setup in your own Linux terminal without any other arguments.");
    return;
  }
  // Suppress readline echo for every answer, including a key pasted into
  // the wrong field. No credential command arguments, history or pipes.
  const input = createInterface({
    input: stdin,
    output: new Writable({
      write(_chunk, _encoding, done) {
        done();
      },
    }),
    terminal: true,
    historySize: 0,
  });
  const stop = new AbortController();
  const cancel = () => stop.abort();
  input.on("SIGINT", cancel);
  input.on("close", cancel);
  process.on("SIGTERM", cancel);
  try {
    await setupAssistant(
      process.cwd(),
      async (label) => {
        stdout.write(label + " > ");
        const answer = await input.question("", { signal: stop.signal });
        stdout.write("\n");
        return answer;
      },
      (text) => stdout.write(text + "\n"),
    );
  } catch (error) {
    process.exitCode = 1;
    console.error(
      "\n" +
        (stop.signal.aborted
          ? "Setup interrupted. Check Connection check before retrying."
          : problemText(error)),
    );
  } finally {
    process.off("SIGTERM", cancel);
    input.close();
  }
}
if (process.argv.length === 3 && process.argv[2] === "--companion-check") {
  const { checkCompanion } = await import("./device-check");
  const result = await checkCompanion(process.env.HOME ?? "");
  for (const note of result.notes) console.log(note);
  if (!result.ok) process.exitCode = 1;
} else await main();
