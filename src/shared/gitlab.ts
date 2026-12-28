import { z } from "zod";
import type { Connection } from "./connections";
import { currentReading } from "./connection-health";
import { canonicalRepository } from "./project-path";
import { credentialText } from "./credential-text";

// The project ID never leaves the server. A pin identifies a reviewed
// GitLab.com project even when a group reuses an older repository path.
export const gitlabIdentity = z.string().regex(/^[a-f0-9]{24}$/);
export const gitlabTitle = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((s) => !/[\u0000-\u001f\u007f]/.test(s) && !/^(?:any|none)$/i.test(s) && !credentialText(s));
export const gitlabTracking = z
  .object({
    milestones: z.boolean(),
    title: gitlabTitle.optional(),
  })
  .strict()
  .refine((v) => !v.title || v.milestones);

export function gitlabRepository(target: string) {
  const name = "gitlab.com/" + target.toLowerCase();
  return canonicalRepository(name) === name ? name : "";
}

export const gitlabPins = z
  .array(
    z
      .object({
        repository: z
          .string()
          .max(267)
          .refine((r) => r.startsWith("gitlab.com/") && canonicalRepository(r) === r),
        identity: gitlabIdentity,
      })
      .strict(),
  )
  .max(16)
  .refine((v) => new Set(v.map((p) => p.repository)).size === v.length);

type Links = { gitlabPins?: z.infer<typeof gitlabPins>; repositories?: string[] };
export function gitlabPin(project: Links, repository: string) {
  return project.gitlabPins?.find((p) => p.repository === repository)?.identity;
}
export function pinGitlab(project: Links, repository: string, identity: string) {
  return {
    repositories: [...new Set([...(project.repositories ?? []), repository])],
    gitlabPins: [
      ...(project.gitlabPins ?? []).filter((p) => p.repository !== repository),
      { repository, identity },
    ],
  };
}
export function verifiedGitlab(source: Connection) {
  return source.config.source === "gitlab" &&
    source.config.gitlabTracking &&
    currentReading(source, Date.now(), "slow")
    ? source.data?.gitlabIdentity
    : undefined;
}

// Older URL-only associations work as before until verification is enabled.
// A verified link never falls back to matching the path alone.
export function gitlabMatches(project: Links, source: Connection) {
  if (source.config.source !== "gitlab") return true;
  const pin = gitlabPin(project, gitlabRepository(source.config.target));
  return pin ? pin === verifiedGitlab(source) : !source.config.gitlabTracking;
}
