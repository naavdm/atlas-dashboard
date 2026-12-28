// The workspace and private assistant file types use separate authenticated
// headers. Keep the existing workspace format readable across upgrades.
const encoder = new TextEncoder();
export const workspaceHeader = encoder.encode("ATLAS01\n");
export const historyHeader = encoder.encode("ATLSAI1\n");

async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  const base = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function protectBackup(
  payload: Uint8Array<ArrayBuffer>,
  magic: Uint8Array<ArrayBuffer>,
  password: string,
) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: magic },
    await key(password, salt),
    payload,
  );
  return new Blob([magic, salt, iv, cipher], { type: "application/octet-stream" });
}
export async function openBackup(
  bytes: Uint8Array<ArrayBuffer>,
  magic: Uint8Array<ArrayBuffer>,
  password: string,
) {
  const body = await crypto.subtle
    .decrypt(
      { name: "AES-GCM", iv: bytes.slice(24, 36), additionalData: magic },
      await key(password, bytes.slice(8, 24)),
      bytes.subarray(36),
    )
    .catch(() => {
      throw Error("The password is incorrect or the file is damaged.");
    });
  return body;
}
