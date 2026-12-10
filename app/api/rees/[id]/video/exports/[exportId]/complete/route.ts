import { videoRetired } from '@/lib/http/video';

/** Retired: completing an export. One still open is cancelled, or released by `/api/cron/abandon-exports`. */
export { videoRetired as POST };
