// A network switch for one world: an HTTP proxy on 127.0.0.1 that the app is given as its system
// proxy (HTTPS_PROXY, HTTP_PROXY), with this machine's own loopback left direct (NO_PROXY), so
// the fixture provider and the app's own window stay reachable while the internet is cut. Open,
// it passes every connection on (through this machine's own proxy when it has one); blocked, it
// refuses each one as a network that is down does. It counts both, so a case can tell that the
// app's downloads really went through it (INST-006).
import { createServer, request as httpRequest } from 'node:http';
import { connect } from 'node:net';

/** Where this machine's own proxy is (the world's upstream), or null for a direct connection. */
function upstream(env) {
  const value = env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy;
  if (!value) return null;
  try { const url = new URL(value); return { host: url.hostname, port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)) }; } catch { return null; }
}

/** Whether this machine's own NO_PROXY sends a host direct (names, .suffixes, *.suffixes; address ranges are not matched). */
function direct(host, list) {
  const name = String(host).replace(/^\[|\]$/g, '').toLowerCase();
  return list.some(item => {
    const entry = item.toLowerCase().replace(/^\*\./, '.');
    if (entry === '*') return true;
    if (entry.startsWith('.')) return name.endsWith(entry) || name === entry.slice(1);
    return name === entry;
  });
}

/** Start the switch. Answers { url, env(extra), set(blocked), state(), close() }. */
export async function startNetworkSwitch({ blocked = false, env = process.env } = {}) {
  const machineProxy = upstream(env);
  // Hosts this machine reaches without its proxy keep doing so, through the switch: the app's own
  // NO_PROXY is loopback only, so nothing on the internet goes around the switch.
  const machineDirect = (env.NO_PROXY ?? env.no_proxy ?? '').split(',').map(item => item.trim()).filter(Boolean);
  const route = host => (machineProxy && !direct(host, machineDirect) ? machineProxy : null);
  const state = { blocked, refused: 0, passed: 0, hosts: [] };
  const seen = host => { if (!state.hosts.includes(host) && state.hosts.length < 50) state.hosts.push(host); };
  const server = createServer((request, response) => {
    // A plain HTTP request with an absolute address.
    let target;
    try { target = new URL(request.url); } catch { response.writeHead(400).end(); return; }
    seen(target.host);
    if (state.blocked) { state.refused += 1; request.socket.destroy(); return; }
    state.passed += 1;
    const via = route(target.hostname);
    const options = via
      ? { host: via.host, port: via.port, method: request.method, path: request.url, headers: request.headers }
      : { host: target.hostname, port: Number(target.port || 80), method: request.method, path: `${target.pathname}${target.search}`, headers: request.headers };
    const onward = httpRequest(options, answer => { response.writeHead(answer.statusCode ?? 502, answer.headers); answer.pipe(response); });
    onward.on('error', () => { try { response.writeHead(502).end(); } catch { request.socket.destroy(); } });
    request.pipe(onward);
  });
  // Open tunnels, so that closing the switch also ends them.
  const tunnels = new Set();
  server.on('connect', (request, socket, head) => {
    tunnels.add(socket);
    socket.on('close', () => tunnels.delete(socket));
    const [host, port] = String(request.url).split(':');
    seen(String(request.url));
    if (state.blocked) { state.refused += 1; socket.destroy(); return; }
    state.passed += 1;
    const via = route(host);
    const onward = via ? connect(via.port, via.host) : connect(Number(port || 443), host);
    tunnels.add(onward);
    onward.on('close', () => tunnels.delete(onward));
    onward.on('error', () => socket.destroy());
    socket.on('error', () => onward.destroy());
    onward.on('connect', () => {
      if (via) {
        // This machine's own proxy gets the same CONNECT, with the headers the app sent.
        const lines = [`CONNECT ${request.url} HTTP/1.1`, ...Object.entries(request.headers).map(([name, value]) => `${name}: ${value}`), '', ''];
        onward.write(lines.join('\r\n'));
      } else socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) onward.write(head);
      onward.pipe(socket);
      socket.pipe(onward);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const noProxy = '127.0.0.1,localhost,::1';
  return {
    url,
    env: { HTTPS_PROXY: url, https_proxy: url, HTTP_PROXY: url, http_proxy: url, NO_PROXY: noProxy, no_proxy: noProxy },
    set(value) { state.blocked = Boolean(value); return { ...state }; },
    state: () => ({ ...state }),
    close: () => new Promise(resolve => { for (const socket of tunnels) socket.destroy(); server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}
