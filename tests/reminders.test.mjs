import test from "node:test";
import { EventEmitter } from "node:events";
import assert from "node:assert/strict";
import { sender, useShortcut, appId } from "../desktop/reminders.cjs";
function setup(success = "show") {
  const emitted = [];
  const actions = [];
  const win = {
    isDestroyed: () => false,
    isFocused: () => false,
    isMinimized: () => true,
    restore: () => actions.push("restore"),
    show: () => actions.push("show"),
    focus: () => actions.push("focus"),
  };
  class Notification extends EventEmitter {
    static isSupported() {
      return true;
    }
    constructor(opts) {
      super();
      emitted.push(this);
      this.opts = opts;
    }
    show() {
      this.emit(success);
    }
    close() {
      this.emit("close");
    }
  }
  return { emitted, actions, win, Notification };
}
test("Desktop delivery never uses arbitrary text or opens a remote target", async () => {
  const s = setup();
  const send = sender(s.win, s, "linux");
  assert.equal(await send({ title: "private" }), "unavailable");
  assert.equal(await send("reminder"), "sent");
  assert.equal(await send("reminder"), "busy");
  assert.equal(s.emitted.length, 1);
  assert.deepEqual(s.emitted[0].opts, {
    title: "Atlas Dashboard",
    body: "You have new reminders in Atlas.",
    silent: true,
  });
  s.emitted[0].emit("click");
  assert.deepEqual(s.actions, ["restore", "show", "focus"]);
});
test("A missing desktop service and app focus prevent or report delivery", async () => {
  const { win, Notification, emitted } = setup("failed");
  const send = sender(win, { Notification }, "linux");
  win.isFocused = () => true;
  assert.equal(await send("reminder"), "foreground");
  assert(!emitted.length);
  assert.equal(await send("test"), "failed");
  Notification.isSupported = () => false;
  assert.equal(await sender(win, { Notification }, "linux")("test"), "unavailable");
});
test("Windows shortcut registration refuses unrelated targets and updates only the matching app", () => {
  const calls = [];
  const exe = "C:\\Atlas\\app\\Atlas Dashboard.exe";
  const platform = {
    app: { getPath: () => "C:\\Test\\Roaming" },
    shell: {
      readShortcutLink: () => ({ target: "C:\\Other\\Atlas Dashboard.exe" }),
      writeShortcutLink: (...params) => {
        calls.push(params);
        return true;
      },
    },
  };
  assert(!useShortcut(platform, exe));
  assert.equal(calls.length, 0);
  platform.shell.readShortcutLink = () => ({ target: exe.toLowerCase() });
  assert(useShortcut(platform, exe));
  assert.equal(calls[0][1], "update");
  assert.equal(calls[0][2].appUserModelId, appId);
  assert(!("target" in calls[0][2]));
  platform.shell.readShortcutLink = () => ({ target: exe, ...calls[0][2] });
  assert(useShortcut(platform, exe));
  assert.equal(calls.length, 1);
});
