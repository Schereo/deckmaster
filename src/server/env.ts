/**
 * Reads a Decktron environment variable (`DECKTRON_<SUFFIX>`), falling back to
 * the legacy `DECKMASTER_<SUFFIX>` name for backwards compatibility with
 * existing deployments.
 */
export function readDecktronEnv(
  suffix: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const primary = env[`DECKTRON_${suffix}`];
  if (primary !== undefined && primary !== "") return primary;
  const legacy = env[`DECKMASTER_${suffix}`];
  if (legacy !== undefined && legacy !== "") return legacy;
  return primary ?? legacy;
}
