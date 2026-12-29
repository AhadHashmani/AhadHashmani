/** Short, authored side-lane routes. Positions below are relative to each tee. */
const WORKERS = {
  reception: [['Receptionist', 4.1, -5.8, 0], ['Mail Clerk', -4.6, -7.4, 2.0]],
  cubicles: [['Desk Clerk', 4.4, -5.7, 0], ['Analyst', -4.8, -8.2, 2.2]],
  breakroom: [['Coffee Runner', 4.1, -4.7, 2.0], ['Snack Committee', -4.8, -5.7, 0]],
  'going-up': [['Floor Attendant', 4.3, -8.7, 0], ['Late Intern', -4.1, -8.1, 1.9]],
  'copy-room': [['Print Technician', 4.6, -5.8, 0], ['Office Runner', -3.6, -6.7, 2.3]],
  filing: [['Archivist', 4.1, -5.7, 0], ['File Clerk', -4.7, -8.7, 2.0]],
  vent: [['Facilities Lead', 4.1, -6.3, 0], ['Window Inspector', -4.4, -7.8, 2.1]],
  boardroom: [['Meeting Host', 4.4, -7.3, 0], ['Note Taker', -4.6, -9.0, 2.0]],
  executive: [['Office Manager', 4.7, -6.4, 0], ['Executive Assistant', -4.8, -8.3, 2.1]],
};

export const WORKER_JOKES = [
  'Who approved this?', 'Please submit a ticket.', 'Can we circle back to this?',
  'I’m surrounded by paperwork. Literally.', 'This is going in the minutes.',
];

export function workerLayouts(hole) {
  return (WORKERS[hole.id] || []).map(([name, x, z, travel], i) => ({
    id: `${hole.id}:${i}`, name, x: hole.teeCentre.x + x, z: hole.teeCentre.z + z, travel,
  }));
}

export function workerPose(layout, t) {
  const phase = t * 1.05;
  return { x: layout.x, z: layout.z + Math.sin(phase) * layout.travel, yaw: layout.travel && Math.cos(phase) < 0 ? Math.PI : 0 };
}

export function workerReaction(workers, workerId, { shotId, zone, strength, now }) {
  if (strength < 1.65) return null;
  const worker = workers[workerId] ||= { marks: {}, hits: 0, lastShot: null, lastAt: -Infinity };
  if (worker.lastShot === shotId || now - worker.lastAt < 0.45) return null;
  worker.lastShot = shotId;
  worker.lastAt = now;
  worker.hits += 1;
  worker.marks[zone] = true;
  const stagger = zone === 'upper' && strength > 8;
  return { stagger, text: WORKER_JOKES[(worker.hits - 1) % WORKER_JOKES.length] };
}
