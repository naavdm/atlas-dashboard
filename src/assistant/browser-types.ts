import { z } from "zod";
import { credentialText } from "../shared/credential-text";
const id = z.uuid();
export const chatTitle = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .refine((t) => !credentialText(t) && !/[\p{Cc}\p{Cf}<>]/u.test(t));
export const offer = z.strictObject({ thread: id, title: chatTitle, grant: id, write: z.boolean() });
export type Offer = z.infer<typeof offer>;
const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const head = z.strictObject({
  user: id,
  reply: z.union([id, z.literal("")]),
  userHash: hash,
  replyHash: hash,
});
export const observed = head.extend({
  state: z.enum(["idle", "generating", "unknown"]),
  priorUser: z.union([id, z.literal("")]),
  priorReply: z.union([id, z.literal("")]),
  output: z.string().max(8000),
  truncated: z.boolean(),
});
export type Observation = z.infer<typeof observed>;
export const browserJob = z.strictObject({
  thread: id,
  grant: id,
  title: chatTitle,
  base: head,
  turn: id.optional(),
  answer: id.optional(),
  partial: z.boolean().optional(),
});
export const browserChat = offer.extend({
  project: id,
  state: z.enum(["idle", "generating", "unknown", "unavailable", "withheld"]),
  head: head.optional(),
  checked: z.int().optional(),
  output: z.string().max(8000).optional(),
  truncated: z.boolean().optional(),
});
export type BrowserChat = z.infer<typeof browserChat>;
export type BrowserRead = BrowserChat & { connected?: boolean };
export const chatUrl = (thread: string) => "https://chatgpt.com/c/" + thread;
export function webContext(chats: BrowserRead[] | undefined, project: string) {
  const selected = chats?.filter((l) => l.project === project);
  if (!selected?.length) return;
  return selected
    .slice(0, 8)
    .map((l) => ({
      title: l.title,
      observed: l.checked,
      source: "ChatGPT browser · saved observation, not current confirmation",
      state: l.state,
      reply: l.state === "idle" ? l.output?.slice(0, 1200) : undefined,
      truncated: !!l.truncated || (l.output?.length ?? 0) > 1200,
    }));
}
