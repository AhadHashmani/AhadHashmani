/**
 * The small amount of presentation logic shared by the TV locker and the
 * phone's achievement shelf. The server owns the truth; this only turns a
 * progress pair into a human-readable line.
 */
import { ACHIEVEMENTS } from '/AhadHashmani/shared/achievements.js';

export const ACHIEVEMENT_TOTAL = ACHIEVEMENTS.length;
export function achievementProgressText(a) {
  const current = Math.max(0, Number(a.current) || 0);
  const target = Math.max(1, Number(a.target) || 1);
  if (a.unit === 'metres') {
    return `${(current / 1000).toFixed(current >= 100000 ? 0 : 1)} / ${Math.round(target / 1000)} km`;
  }
  if (a.unit === 'seconds') {
    return `${(current / 3600).toFixed(1)} / ${Math.round(target / 3600)} h`;
  }
  if (a.unit === 'coins') return `${current.toLocaleString()} / ${target.toLocaleString()} coins`;
  return `${Math.min(current, target)} / ${target} ${a.unit}`;
}

export function achievementPercent(a) {
  return Math.max(0, Math.min(100, Math.round((Number(a.current) || 0) / Math.max(1, Number(a.target) || 1) * 100)));
}

export function achievementCountLabel(profile) {
  const total = profile?.achievements?.length || ACHIEVEMENT_TOTAL;
  return `${profile?.achievementCount || 0}/${total}`;
}
