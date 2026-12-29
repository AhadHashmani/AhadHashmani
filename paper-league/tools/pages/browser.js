// Use guest seats only. Never request credentials on the public static preview.
export const findByToken = () => null;
export const recordMatch = () => null;
export const join = (...parts) => parts.join('/');
export const rename = () => {};
export const randomUUID = () => crypto.randomUUID();
export class JsonStore {
  constructor(file, value) { this.cache = value; }
  async load() { return this.cache; }
  async save() {}
}

// The screen owns both transports. Upgrade only an already-paired peer.
export class WebSocketServer {
  handleUpgrade(req, socket, head, done) { done(socket); }
}
