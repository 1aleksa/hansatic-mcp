#!/usr/bin/env node
// Hansatic MCP server — truck & container load optimization for AI agents.
//
// A thin stdio wrapper over the public Hansatic packing API (async jobs):
// pack_cargo submits and polls internally so the agent gets one call → one
// finished layout. Auth via HANSATIC_API_KEY (get one at hansatic.com →
// settings → API; the free sandbox tier needs no subscription).
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const BASE = (process.env.HANSATIC_BASE_URL ?? 'https://hansatic.com/api/v1').replace(/\/$/, '');
const KEY = process.env.HANSATIC_API_KEY;

const server = new McpServer({ name: 'hansatic', version: '1.0.0' });

function textResult(data) {
	return { content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] };
}
function errorResult(message) {
	return { content: [{ type: 'text', text: message }], isError: true };
}

async function api(path, init = {}) {
	if (!KEY && !path.startsWith('/vehicles')) {
		throw new Error(
			'HANSATIC_API_KEY is not set. Get a free key at https://hansatic.com → sign in → click your name → API → Generate key, then add it to this MCP server\'s env.',
		);
	}
	const res = await fetch(`${BASE}${path}`, {
		...init,
		headers: {
			...(KEY ? { Authorization: `Bearer ${KEY}` } : {}),
			'content-type': 'application/json',
			...(init.headers ?? {}),
		},
	});
	const body = await res.json().catch(() => null);
	if (!res.ok) {
		const e = body?.error;
		throw new Error(e ? `${e.code}: ${e.message}` : `HTTP ${res.status}`);
	}
	return body;
}

const itemSchema = z.object({
	name: z.string().optional().describe('Label shown in the plan'),
	length: z.number().positive().describe('Length (mm by default, inches when units=imperial)'),
	width: z.number().positive().describe('Width'),
	height: z.number().positive().describe('Height'),
	weight: z.number().nonnegative().describe('Weight (kg by default, lb when units=imperial)'),
	quantity: z.number().int().min(1).optional().describe('How many identical units (default 1)'),
	stackable: z.boolean().optional().describe('May other cargo rest on top (default true)'),
	max_stack: z.number().optional().describe('Max weight this item can bear on top'),
	fragile: z.boolean().optional().describe('Fragile items go on top layers only (default false)'),
	tiltable: z.boolean().optional().describe('May the item be laid on its side (default true)'),
	destination_stop: z.number().int().min(1).optional().describe('Delivery stop for multi-stop LIFO loading (default 1)'),
});

server.tool(
	'pack_cargo',
	'Optimize how cargo is loaded into a truck, trailer or shipping container. Returns a physically valid layout (placements with x/y/z and rotation, respecting stacking, fragility, weight and axle constraints) plus the freight billing metrics: LDM (loading meters), linear feet, EUR pallet positions and total weight. Submits an async job and waits for the result — typically 5-30 seconds. Use list_vehicles first if you are unsure of the vehicle code.',
	{
		vehicle: z.string().describe('Vehicle code, e.g. CURTAINSIDER_136 (13.6m curtainsider) or 40HC (40ft high-cube container). Get valid codes from list_vehicles.'),
		items: z.array(itemSchema).min(1).describe('The cargo manifest'),
		objective: z.enum(['ldm', 'pallets']).optional().describe('Minimize loading meters (default) or billed pallet positions'),
		units: z.enum(['metric', 'imperial']).optional().describe('How item numbers are read AND returned: mm/kg (default) or in/lb'),
		sandbox: z.boolean().optional().describe('Force sandbox mode (nothing persisted). Omit to let the account tier decide: enterprise accounts create a real plan with a shareable link, others sandbox automatically.'),
		name: z.string().optional().describe('Plan name (production mode)'),
		ldm_limit_m: z.number().optional().describe('Restrict the load to the first N loading meters (trucks)'),
	},
	async ({ vehicle, items, objective, units, sandbox, name, ldm_limit_m }) => {
		try {
			const submit = await api('/pack', {
				method: 'POST',
				body: JSON.stringify({ vehicle, items, objective, units, sandbox, name, ldm_limit_m }),
			});
			const deadline = Date.now() + 360_000;
			while (Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 2_000));
				const job = await api(`/jobs/${submit.job_id}`);
				if (job.status === 'done') {
					const r = job.result;
					const summary = [
						`Packed ${r.placed_count}/${r.placed_count + r.unplaced_count} items into ${r.vehicle}.`,
						`LDM: ${r.metrics.ldm_m} m (${r.metrics.linear_ft} linear ft) · EUR pallet positions: ${r.metrics.pallet_positions_eur ?? 'n/a'} · weight: ${r.metrics.total_weight_kg} kg.`,
						r.plan_url ? `View & edit the 3D layout: ${r.plan_url}` : 'Sandbox result (nothing persisted).',
					].join('\n');
					return textResult(`${summary}\n\nFull result:\n${JSON.stringify(r, null, 2)}`);
				}
				if (job.status === 'failed') {
					return errorResult(`Packing failed: ${JSON.stringify(job.error)}`);
				}
			}
			return errorResult(`Job ${submit.job_id} is still running — check later with check_job.`);
		} catch (e) {
			return errorResult(String(e?.message ?? e));
		}
	},
);

server.tool(
	'list_vehicles',
	'List all available trucks, trailers and shipping containers with their interior dimensions (mm) and max payload (kg). Use the returned codes as the "vehicle" argument of pack_cargo.',
	{},
	async () => {
		try {
			const data = await api('/vehicles');
			return textResult(data);
		} catch (e) {
			return errorResult(String(e?.message ?? e));
		}
	},
);

server.tool(
	'check_job',
	'Check the status/result of a packing job by id (only needed if pack_cargo timed out on a very large manifest).',
	{ job_id: z.string().describe('The job id returned by pack_cargo') },
	async ({ job_id }) => {
		try {
			return textResult(await api(`/jobs/${job_id}`));
		} catch (e) {
			return errorResult(String(e?.message ?? e));
		}
	},
);

const transport = new StdioServerTransport();
await server.connect(transport);
