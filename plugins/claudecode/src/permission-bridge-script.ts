export const CLAUDE_PERMISSION_BRIDGE_SCRIPT = `
const http = require('node:http');
const readline = require('node:readline');
const url = process.env.DUREVCODE_PERMISSION_BRIDGE_URL || '';
const token = process.env.DUREVCODE_PERMISSION_BRIDGE_TOKEN || '';
const sessionId = process.env.DUREVCODE_PERMISSION_BRIDGE_SESSION || '';
const send = (message) => {
  process.stdout.write(JSON.stringify(message) + '\\n');
};
const tools = [{
  name: 'approve',
  description: 'Ask the DurevCode host to approve or deny a tool call.',
  inputSchema: {
    type: 'object',
    properties: {
      tool_name: { type: 'string' },
      input: { type: 'object' },
      tool_use_id: { type: 'string' }
    },
    required: ['tool_name'],
    additionalProperties: true
  }
}];
const deny = (message) => ({ behavior: 'deny', message });
const ask = (args) => new Promise((resolve) => {
  if (!url) {
    resolve(deny('Permission bridge is not configured'));
    return;
  }
  const payload = JSON.stringify({
    tool_name: String((args && (args.tool_name || args.toolName)) || 'tool'),
    input: (args && (args.input || args.tool_input)) || {},
    tool_use_id: String((args && (args.tool_use_id || args.toolUseId)) || '')
  });
  let target;
  try {
    target = new URL(url);
  } catch (error) {
    resolve(deny('Permission bridge URL is invalid'));
    return;
  }
  const req = http.request({
    hostname: target.hostname,
    port: target.port,
    path: '/permission',
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(payload),
      'x-durevcode-token': token,
      'x-durevcode-session': sessionId
    }
  }, (res) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => { data += chunk; });
    res.on('end', () => {
      try {
        const parsed = JSON.parse(data);
        if (parsed && (parsed.behavior === 'allow' || parsed.behavior === 'deny')) {
          resolve(parsed);
          return;
        }
        resolve(deny('Invalid permission response'));
      } catch (error) {
        resolve(deny('Permission response was not JSON'));
      }
    });
  });
  req.on('error', () => resolve(deny('Permission bridge request failed')));
  req.end(payload);
});
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('close', () => {
  process.exit(0);
});
rl.on('line', (line) => {
  const text = String(line || '').trim();
  if (!text) return;
  let message;
  try {
    message = JSON.parse(text);
  } catch (error) {
    return;
  }
  if (!message || typeof message !== 'object') return;
  const id = message.id;
  const method = String(message.method || '');
  const reply = (result) => {
    if (id !== undefined) send({ jsonrpc: '2.0', id: id, result: result });
  };
  const fail = (code, msg) => {
    if (id !== undefined) send({ jsonrpc: '2.0', id: id, error: { code: code, message: msg } });
  };
  if (method === 'initialize') {
    const params = message.params && typeof message.params === 'object' ? message.params : {};
    const version = params.protocolVersion ? String(params.protocolVersion) : '2025-06-18';
    reply({
      protocolVersion: version,
      capabilities: { tools: {} },
      serverInfo: { name: 'durevcode', version: '0.1.0' }
    });
    return;
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;
  if (method === 'ping') {
    reply({});
    return;
  }
  if (method === 'tools/list') {
    reply({ tools: tools });
    return;
  }
  if (method === 'resources/list') {
    reply({ resources: [] });
    return;
  }
  if (method === 'prompts/list') {
    reply({ prompts: [] });
    return;
  }
  if (method === 'tools/call') {
    const params = message.params && typeof message.params === 'object' ? message.params : {};
    if (String(params.name || '') !== 'approve') {
      fail(-32602, 'Unknown tool');
      return;
    }
    ask(params.arguments || {}).then((result) => {
      reply({ content: [{ type: 'text', text: JSON.stringify(result) }], isError: false });
    });
    return;
  }
  fail(-32601, 'Method not found');
});
`;
