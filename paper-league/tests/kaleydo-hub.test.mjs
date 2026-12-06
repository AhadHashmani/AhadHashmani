import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import WebSocket from 'ws';
import { attachKaleydoHub } from '../lib/kaleydo-hub.js';

const listen = (server) => new Promise((resolve) => {
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});

const open = (url, origin) => new Promise((resolve, reject) => {
  const socket = new WebSocket(url, origin ? { origin } : undefined);
  socket.messages = [];
  socket.on('message', (raw) => {
    try { socket.messages.push(JSON.parse(raw.toString())); } catch {}
  });
  socket.once('open', () => resolve(socket));
  socket.once('error', reject);
  socket.once('unexpected-response', (_req, res) => {
    socket.terminate();
    reject(new Error(`HTTP ${res.statusCode}`));
  });
});

const waitFor = (socket, predicate) => {
  const buffered = socket.messages.find(predicate);
  if (buffered) return Promise.resolve(buffered);
  return new Promise((resolve) => {
    const onMessage = (raw) => {
      const message = JSON.parse(raw.toString());
      if (!predicate(message)) return;
      socket.off('message', onMessage);
      resolve(message);
    };
    socket.on('message', onMessage);
  });
};

const close = async (server) => {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
};

test('a TV on one listener and a pad on another share one hub', async () => {
  const httpServer = createServer();
  const httpsLikeServer = createServer();
  attachKaleydoHub([httpServer, httpsLikeServer], { fallbackOrigin: 'https://paper.test' });
  const [httpPort, otherPort] = await Promise.all([listen(httpServer), listen(httpsLikeServer)]);
  const tvOrigin = `http://127.0.0.1:${httpPort}`;
  const padOrigin = `http://127.0.0.1:${otherPort}`;
  const tv = await open(`ws://127.0.0.1:${httpPort}/ws?role=tv`, tvOrigin);
  const hello = await waitFor(tv, (m) => m.type === 'hello');
  assert.equal(hello.joinUrl, 'https://paper.test/kaleydo/controller.html');

  const joinedPromise = waitFor(tv, (m) => m.type === 'pad-join');
  const pad = await open(`ws://127.0.0.1:${otherPort}/ws?role=pad&pid=abc123&name=Tester`, padOrigin);
  const joined = await joinedPromise;
  assert.equal(joined.pid, 'abc123');
  assert.equal(joined.name, 'Tester');

  const forwardedPromise = waitFor(tv, (m) => m.type === 'pad');
  pad.send(JSON.stringify({ type: 'hello', name: 'Tester' }));
  const forwarded = await forwardedPromise;
  assert.equal(forwarded.pid, 'abc123');
  assert.equal(forwarded.msg.type, 'hello');

  const replyPromise = waitFor(pad, (m) => m.type === 'turn');
  tv.send(JSON.stringify({ type: 'to-pad', pid: 'abc123', msg: { type: 'turn' } }));
  await replyPromise;

  tv.terminate();
  pad.terminate();
  await Promise.all([close(httpServer), close(httpsLikeServer)]);
});

test('a cloud-preview origin is allowed when the proxy forwards to a private host', async (t) => {
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((address) => address && address.family === 'IPv4' && !address.internal)?.address;
  if (!lan) return t.skip('No private IPv4 interface on this host.');

  const server = createServer();
  attachKaleydoHub(server);
  const port = await new Promise((resolve) => {
    server.listen(0, '0.0.0.0', () => resolve(server.address().port));
  });
  // This mirrors the cloud preview proxy: Host is the VM's private address,
  // while Origin is the public preview host the browser loaded.
  const tv = await open(`ws://${lan}:${port}/ws?role=tv`, 'https://pv-test.freebuff.site');
  const hello = await waitFor(tv, (m) => m.type === 'hello');
  assert.equal(hello.type, 'hello');
  tv.terminate();
  await close(server);
});

test('a browser origin that does not match the request host is refused', async () => {
  const server = createServer();
  attachKaleydoHub(server);
  const port = await listen(server);
  await assert.rejects(
    open(`ws://127.0.0.1:${port}/ws?role=tv`, 'https://evil.example'),
    /HTTP 403/,
  );
  await close(server);
});
