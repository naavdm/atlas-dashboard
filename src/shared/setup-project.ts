// Chosen by the owner in Atlas. These fields never appear in the assistant
// plan, its MCP schema, or copied assistant text.
import { z } from "zod";
import { credentialText } from "./credential-text";
import { gitlabIdentity, pinGitlab } from "./gitlab";
import { validFolderLabel } from "./project-folder";
import { canonicalRepository } from "./project-path";
import { projectRepositories, repositorySchema, type Project } from "./projects";

const remote = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => canonicalRepository(value) === value && !credentialText(value));
export const setupProjectLink = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("repository"),
      remote,
      identity: gitlabIdentity.optional(),
    })
    .strict()
    .refine(
      ({ remote, identity }) => !identity || (remote.startsWith("gitlab.com/") && remote.length <= 267),
    ),
  z
    .object({
      kind: z.literal("directory"),
      key: z.string().regex(/^[0-9a-f]{64}$/),
      label: z.string().refine(validFolderLabel),
    })
    .strict(),
]);
export type SetupProjectLink = z.infer<typeof setupProjectLink>;

export function describeLink(link: SetupProjectLink) {
  return link.kind === "directory"
    ? "Folder · " + link.label + " · " + link.key.slice(0, 8)
    : link.remote + (link.identity ? " · " + link.identity.slice(0, 8) : "");
}

export function linkDetails(link?: SetupProjectLink): Partial<Project> {
  if (!link) return {};
  if (link.kind === "directory") return { directories: [{ key: link.key, label: link.label }] };
  if (link.identity) return pinGitlab({}, link.remote, link.identity);
  const primary = link.remote.startsWith("github.com/") && link.remote.slice("github.com/".length);
  return primary && repositorySchema.safeParse(primary).success
    ? { repository: primary }
    : { repositories: [link.remote] };
}

export function existingLink(link: SetupProjectLink, projects: Project[]) {
  return projects.find((project) =>
    link.kind === "directory"
      ? project.directories?.some((d) => d.key === link.key)
      : projectRepositories(project).includes(link.remote),
  );
}
