// Conservative guard for user-provided text on import and portable export.
// Never include the matched string in errors. This supplements deliberately
// excluding secrets from the application schemas and collected metadata.
const obvious =
  /(?:-----BEGIN (?:[A-Z0-9 ]{0,30}PRIVATE KEY|OPENSSH PRIVATE KEY)-----|\b(?:Bearer|Authorization:\s{0,2}Basic)[ \t]+[A-Za-z0-9_+./=-]{12,}|(?:^|[^a-z0-9])(?:sk-(?:ant-|proj-)?[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9_-]{10,}|github_pat_[a-z0-9_-]{10,}|xox[baprs]-[a-z0-9_-]{10,}|glpat-[a-z0-9_-]{10,}|eyJ[\w-]{4,}\.[\w-]+\.[\w-]+|AKIA[A-Z0-9]{16}\b)|\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|private[_ -]?key|password|token|secret|client[_ -]?secret|authorization|signature|x-amz-signature)["']?\s{0,8}[:=]\s{0,8}["']?[^\s,;"'&]{8,}|(?:https?|ssh):\/\/[^\s/:@]{1,256}:[^\s/@]{1,256}@)/i;
export function credentialText(value: string) {
  return obvious.test(value);
}
export const credentialWarning =
  "This looks like it includes a sign-in secret. Remove credentials before importing or sharing this data.";
