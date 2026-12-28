import { z } from "zod";
import { LocalError } from "../files";
const invalid = () => new LocalError(400, "Check the assistant request.");
const enabledHost = /^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.ts\.net(?::[1-9]\d{3,4})?$/;
export function companionConfig(env: NodeJS.ProcessEnv) {
  const host = env.ATLAS_ASSISTANT_DEVICE_HOST,
    login = env.ATLAS_ASSISTANT_DEVICE_LOGIN,
    workspace = env.ATLAS_ASSISTANT_WORKSPACE;
  if (
    !host ||
    !enabledHost.test(host) ||
    Number(host.split(":")[1] || 443) > 65535 ||
    !workspace ||
    !z.uuid().safeParse(workspace).success ||
    !login ||
    !/^[-a-zA-Z0-9_+@.]{1,254}$/.test(login)
  )
    throw invalid();
  return { host, login, workspace };
}
