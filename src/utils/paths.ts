import { join } from "path";

/**
 * Get the base directory for persistent data (state, charts, etc.)
 * On Railway with a volume mounted, uses RAILWAY_VOLUME_MOUNT_PATH.
 * Otherwise falls back to the current working directory.
 */
export function getDataDir(): string {
  return process.env.RAILWAY_VOLUME_MOUNT_PATH || process.cwd();
}

/**
 * Get the path to the state directory
 */
export function getStateDir(): string {
  return join(getDataDir(), "state");
}

/**
 * Get the path to the charts directory
 */
export function getChartsDir(): string {
  return join(getDataDir(), "charts");
}
