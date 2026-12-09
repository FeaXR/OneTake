import { existsSync } from 'node:fs';
import { codedError } from '../shared/i18n/index.ts';

/**
 * The drive letter of a Windows path, such as "Z:", when this process cannot see that drive;
 * null otherwise, and always on other systems. A mapped network drive or an rclone mount exists
 * only for the sign-in it was made in, and a program started with administrator rights (by a
 * Task Scheduler task with "Run with highest privileges", say) has a sign-in of its own. File
 * Explorer then shows the drive while One Take gets ENOENT for every path on it.
 */
export function unavailableDrive(
  path: string,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
): string | null {
  if (platform !== 'win32') return null;
  const m = /^([a-z]):(?:[\\/]|$)/i.exec(path);
  if (!m) return null;
  const drive = `${m[1].toUpperCase()}:`;
  return exists(`${drive}\\`) ? null : drive;
}

/** Throws the "drive not available" error for the first path on a drive this process cannot see. */
export function assertDrivesAvailable(paths: Iterable<string>): void {
  for (const path of paths) {
    const drive = unavailableDrive(path);
    if (drive) throw codedError('err.driveUnavailable', { drive });
  }
}
