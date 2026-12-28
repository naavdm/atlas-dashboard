import { credentialText } from "./credential-text";
import type { Directory } from "./projects";

// Only the desktop application documents. Hash navigation stays on the page.
// The sandboxed preload repeats this allowlist without importing Node modules.
export function projectPickerPage(href: string) {
  const page = href.split("#", 1)[0];
  return page === "https://atlas.invalid/" || page === "https://atlas.invalid/LOCAL/workspace/home";
}

export function validFolderLabel(value: string) {
  return (
    value.length > 0 &&
    value.length <= 48 &&
    value === value.trim() &&
    !/[/\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) &&
    !credentialText(value)
  );
}

// Be stricter about names proposed automatically. A path component might
// contain an email, URL, opaque token, markup or hidden characters.
export function suggestibleFolder(value: string) {
  return (
    validFolderLabel(value) &&
    /^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._()-]*$/u.test(value) &&
    !/[a-zA-Z0-9_]{28}|(?:password|secret|token|api[_ -]?key)[ _-]/i.test(value)
  );
}

export function isFolderChoice(value: unknown): value is Directory {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 2) return false;
  if (!Object.hasOwn(value, "key") || !Object.hasOwn(value, "label")) return false;
  const { key, label } = value as Partial<Directory>;
  return (
    typeof key === "string" &&
    /^[a-f0-9]{64}$/.test(key) &&
    typeof label === "string" &&
    suggestibleFolder(label)
  );
}
