// A fixture MCP server (stdio, JSON-RPC 2.0, one message per line) for MCP-001. Test-only: no
// network, no credentials. It offers one tool, qa_echo {text} (or the name given as its second
// argument), which answers "echo:<text>".
// It ends itself, as a server that stops does, once the file named by its first argument exists
// (the case creates it to stop the server); it then exits with code 1. Started again while the
// file exists, it exits at once, so a client that restarts it finds it still stopped.
//
//   node harness/e2e-runtime/fixture-mcp.mjs <stop file> [tool name]
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';

const stopFile = process.argv[2] ?? null;
const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const TOOL = {
  name: process.argv[3] || 'qa_echo',
  description: 'Test tool of the QA fixture MCP server: repeats the text it is given.',
  inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'The text to repeat.' } }, required: ['text'] },
};

if (stopFile && existsSync(stopFile)) process.exit(1);
if (stopFile) setInterval(() => { if (existsSync(stopFile)) process.exit(1); }, 200).unref?.();
// Keep running while stdin is open, as a stdio server does.
const keep = setInterval(() => {}, 60_000);

createInterface({ input: process.stdin }).on('line', line => {
  let request;
  try { request = JSON.parse(line); } catch { return; }
  if (request.id === undefined || request.id === null) return; // a notification
  if (request.method === 'initialize') {
    send({ id: request.id, result: { protocolVersion: request.params?.protocolVersion ?? '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'qa-fixture-mcp', version: '1.0.0' } } });
  } else if (request.method === 'tools/list') {
    send({ id: request.id, result: { tools: [TOOL] } });
  } else if (request.method === 'tools/call' && request.params?.name === TOOL.name) {
    send({ id: request.id, result: { content: [{ type: 'text', text: `echo:${request.params?.arguments?.text ?? ''}` }], isError: false } });
  } else if (request.method === 'ping') {
    send({ id: request.id, result: {} });
  } else {
    send({ id: request.id, error: { code: -32601, message: `method not found: ${request.method}` } });
  }
}).on('close', () => { clearInterval(keep); process.exit(0); });
