import { findCodex, inspectCodex } from "./codex-discovery";
import { projectPickerPage } from "./shared/project-folder";
import { resetQuota } from "./quota";

type Tool = "codex" | "claude";
type Outcome = "missing" | "changed" | "canceled" | "invalid" | "busy" | "unavailable" | "current";
type Frame = { url: string };
type Contents = { mainFrame: Frame };
type Sender = { senderFrame: Frame | null; sender: Contents };
type AppWindow = { isDestroyed(): boolean; isFocused(): boolean; webContents: Contents };

type Options = {
  win: AppWindow;
  discover?: typeof findCodex;
  pick(): Promise<{ canceled: boolean; filePaths: string[] }>;
  confirm(input: {
    message: string;
    detail: string;
    buttons: string[];
    defaultId: number;
    cancelId: number;
    type: "question";
  }): Promise<{ response: number }>;
  persist(settings: { codex?: string; claude: boolean }): void;
  changed(tool: Tool, enabled: boolean): void;
};

// Only native code supplies paths. The renderer gets a result code and enabled state.
export function desktopQuota({ win, pick, confirm, persist, changed, discover = findCodex }: Options) {
  let busy = false;
  async function change(event: Sender | null, action: unknown): Promise<Outcome> {
    if (busy) return "busy";
    if (
      action !== "codex-find" &&
      action !== "codex-connect" &&
      action !== "codex-disconnect" &&
      action !== "claude-connect" &&
      action !== "claude-disconnect"
    )
      return "unavailable";

    busy = true;
    try {
      if (win.isDestroyed()) return "unavailable";
      const frame = win.webContents.mainFrame;
      const address = frame.url;
      const current = () =>
        !win.isDestroyed() &&
        frame === win.webContents.mainFrame &&
        frame.url === address &&
        (!event || (event.sender === win.webContents && event.senderFrame === frame));
      if (!current() || !projectPickerPage(address) || (event && !win.isFocused())) return "unavailable";

      const tool = action.startsWith("codex-") ? "codex" : "claude";
      const connect = !action.endsWith("-disconnect");
      const values = { codex: process.env.ATLAS_CODEX_BIN, claude: process.env.ATLAS_CLAUDE === "1" };
      if (!!values[tool] === connect) {
        changed(tool, connect);
        return "current";
      }
      const codex = tool === "codex";
      const verb = connect ? "Connect" : "Disconnect";
      if (codex && connect) {
        const choices = action === "codex-find" ? await discover() : [];
        if (!current()) return "unavailable";
        if (!choices.length) {
          if (action === "codex-find") return "missing";
          const picked = await pick();
          if (!current()) return "unavailable";
          if (picked.canceled !== false) return "canceled";
          const choice = picked.filePaths.length === 1 && await inspectCodex(picked.filePaths[0]);
          if (!current()) return "unavailable";
          if (!choice) return "invalid";
          choices.push(choice);
        }
        for (const [index, choice] of choices.entries()) {
          const more = index + 1 < choices.length;
          const buttons = more ? ["Connect", "Next installation", "Cancel"] : ["Connect", "Cancel"];
          const { response } = await confirm({
            message: "Connect Codex?" + (choices.length > 1 ? " (" + (index + 1) + " of " + choices.length + ")" : ""),
            detail: "Atlas will run this program to check usage limits for the signed-in account. Only continue if you trust it.\n\n" +
              choice.file + (choice.target !== choice.file ? "\n\nResolves to\n" + choice.target : ""),
            buttons,
            defaultId: buttons.length - 1,
            cancelId: buttons.length - 1,
            type: "question",
          });
          if (!current()) return "unavailable";
          if (response === 1 && more) continue;
          if (response !== 0) return "canceled";
          const checked = await inspectCodex(choice.file);
          if (!current()) return "unavailable";
          if (!checked || checked.identity !== choice.identity || checked.target !== choice.target) return "invalid";
          values.codex = choice.file;
          break;
        }
        if (!values.codex) return "invalid";
      } else {
        const answer = await confirm({
          message: verb + " " + (codex ? "Codex" : "Claude Code") + "?",
          detail: !connect
            ? "Stop new readings on this computer. Saved quota history stays on this device."
            : "Atlas will read usage and context snapshots from the optional Claude Code status line helper. Your Claude Code settings will stay unchanged.",
          buttons: [verb, "Cancel"],
          defaultId: 1,
          cancelId: 1,
          type: "question",
        });
        if (!current()) return "unavailable";
        if (answer.response !== 0) return "canceled";
        if (codex) values.codex = undefined;
        else values.claude = connect;
      }
      persist(values);
      if (codex) resetQuota();
      changed(tool, connect);
      return "changed";
    } catch {
      // File and OS errors may contain local paths. Never forward them.
      return "unavailable";
    } finally {
      busy = false;
    }
  }
  return {
    menu: (tool: Tool, enabled: boolean) => change(null, tool + (enabled ? "-connect" : "-disconnect")),
    request: (event: Sender, ...args: unknown[]) =>
      event && args.length === 1 ? change(event, args[0]) : Promise.resolve("unavailable"),
  };
}
