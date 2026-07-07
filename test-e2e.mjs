// E2E: real MCP client -> stdio -> hansatic-mcp server -> the packing API.
// Usage: HANSATIC_API_KEY=hk_live_... [HANSATIC_BASE_URL=...] node test-e2e.mjs
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['C:/Users/aleks/Desktop/Development/hansatic-website/mcp/server.js'],
  env: { ...process.env, HANSATIC_API_KEY: process.env.HANSATIC_API_KEY, HANSATIC_BASE_URL: process.env.HANSATIC_BASE_URL ?? 'http://localhost:5173/api/v1' },
});
const client = new Client({ name: 'e2e-test', version: '1.0.0' });
await client.connect(transport);

const tools = await client.listTools();
console.log('tools:', tools.tools.map(t => t.name).join(', '));

const vehicles = await client.callTool({ name: 'list_vehicles', arguments: {} });
const vtext = vehicles.content[0].text;
console.log('list_vehicles:', JSON.parse(vtext).vehicles.length, 'vehicles');

console.log('packing (live production API, sandbox)...');
const pack = await client.callTool({
  name: 'pack_cargo',
  arguments: {
    vehicle: 'CURTAINSIDER_136',
    sandbox: true,
    items: [{ name: 'Crate', length: 2300, width: 750, height: 1400, weight: 300, quantity: 7, stackable: false, tiltable: false }],
  },
});
console.log('--- pack_cargo result (first 5 lines) ---');
console.log(pack.content[0].text.split('\n').slice(0, 4).join('\n'));
console.log('isError:', pack.isError ?? false);

await client.close();
console.log('MCP E2E DONE');
