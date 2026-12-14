import { z } from "zod";
import { repositorySchema, type RepoSummary } from "./shared/projects";

export class GithubError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const repo = z.object({ default_branch: z.string(), pushed_at: z.string().nullable() });
const releases = z.array(z.object({ tag_name: z.string(), prerelease: z.boolean() }));

// Only a deliberate user check contacts GitHub. No credentials or redirects.
export async function checkGithub(input: unknown, request = fetch): Promise<RepoSummary> {
  const valid = z.object({ repository: repositorySchema }).strict().safeParse(input);
  if (!valid.success) throw new GithubError(400, "Enter a GitHub repository as owner/name.");
  const base = "https://api.github.com/repos/" + valid.data.repository;
  const signal = AbortSignal.timeout(8000);
  async function get(suffix: string) {
    const response = await request(base + suffix, {
      signal, redirect: "error", headers: { Accept: "application/vnd.github+json", "User-Agent": "Atlas-Dashboard" },
    });
    if (response.status === 404) throw new GithubError(404, "Public repository not found. Check the owner and name.");
    if (response.status === 403 || response.status === 429)
      throw new GithubError(429, "GitHub declined the request. Try again later.");
    if (!response.ok) throw new GithubError(502, "GitHub is unavailable. Try again later.");
    return response.json();
  }
  try {
    const info = repo.parse(await get(""));
    const latest = releases.parse(await get("/releases?per_page=1"))[0];
    return { branch: info.default_branch, pushed: info.pushed_at,
      release: latest?.tag_name ?? null, prerelease: latest?.prerelease ?? false };
  } catch (error) {
    if (error instanceof GithubError) throw error;
    throw new GithubError(502, "Couldn’t check GitHub. Check your connection and repository name.");
  }
}
