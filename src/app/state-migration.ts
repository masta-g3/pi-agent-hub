import { rm } from "node:fs/promises";
import { join } from "node:path";
import { sessionMetadataDir, sessionsStateDir } from "../core/paths.js";

/** Removes the retired latest-snapshot sidecar transports: `session-metadata/` and `session-summary/`. Debug history is separate and user-owned. */
export async function cleanupRetiredSessionMetadata(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await rm(sessionMetadataDir(env), { recursive: true, force: true });
  await rm(join(sessionsStateDir(env), "session-summary"), { recursive: true, force: true });
}
