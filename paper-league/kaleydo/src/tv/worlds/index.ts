import type { WorldDef } from './base';
import { PARK } from './park';
import { PLAZA } from './plaza';
import { INKWELL } from './ink';
import { NEON } from './neon';
import { PIXEL } from './pixel';
import { PAPER } from './paper';
import { CLAY } from './clay';
import { AQUARELLE } from './water';
import { STARFALL } from './cosmic';

// (Paper League: Neon (dark, scanlines), Pixel (deliberately low-resolution) and Aquarelle (soft watercolour blur) are hard to read on a TV, so they're
// out of the rotation; their modules stay for anything that names them)
export const WORLDS: WorldDef[] = [PARK, PLAZA, INKWELL, PAPER, CLAY, STARFALL];
export const RETIRED_WORLDS: WorldDef[] = [NEON, PIXEL, AQUARELLE];

export function worldDef(id: string) {
  // a retired world (an old saved pick) falls back to the first one
  return WORLDS.find((w) => w.id === id) ?? WORLDS[0];
}
