import { version } from "../../package.json";

// Versioned locally, never sent to readers. This is a compatibility check,
// independent from the origin, workspace, write queue and revision guards.
export const release = version;
export const clientHeaders = { "X-Atlas-Client": release };
