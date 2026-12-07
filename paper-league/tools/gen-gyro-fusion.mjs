// Regenerates shared/gyro-fusion.js (plain JS) from the Kaleydo TypeScript sensor stack.
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const orient = fs.readFileSync('kaleydo/src/pad/orient.ts', 'utf8');
const pipe = fs.readFileSync('kaleydo/src/pad/pipeline.ts', 'utf8');
const a = pipe.indexOf('export class MotionFront');
const b = pipe.search(/\/\*\*\r?\n \* What the sword/);
if (a < 0 || b < a) throw new Error('MotionFront not found');
const js = stripTypeScriptTypes(orient + '\n' + pipe.slice(a, b), { mode: 'strip' });
const head = `// GENERATED from kaleydo/src/pad/orient.ts + pipeline.ts (MotionFront): a plain-JS port so the
// legacy phone remote shares the Kaleydo sensor fusion. Edit the .ts, then run:
//   node tools/gen-gyro-fusion.mjs
`;
fs.writeFileSync('shared/gyro-fusion.js', head + js);
