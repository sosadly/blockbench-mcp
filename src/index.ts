#!/usr/bin/env node
/**
 * BlockbenchMCP — Model Context Protocol server.
 *
 * Exposes Blockbench (3D model / texture / animation editor) to an AI client.
 * It forwards each tool call to the companion bridge plugin running inside
 * Blockbench over local HTTP. Start Blockbench, make sure the BlockbenchMCP
 * plugin is installed and its server is running, then point your MCP client
 * at this process (stdio transport).
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { tools } from "./tools.js";
import { BASE_URL } from "./client.js";

/** Sent to the client on connect: the workflow that turns tool calls into good models. */
const INSTRUCTIONS = [
  "BlockbenchMCP drives a live Blockbench. To get a good model instead of a pile of boxes, follow the loop the tools enforce:",
  "0. EVERY tool result ends with `progress` and `next`. `next` is the step that comes now for THIS model, worked out from its real state — do it. Results may also list `problems`: a model with problems listed is not finished, whatever the screenshot looks like.",
  "1. new_project, then plan_model {subject, kind, parts, materials, motifs} BEFORE the first cube. It returns the cube budget, the tool for each part and the playbook with worked calls for that kind of model (creature, character, armor, weapon, prop, mechanism, building).",
  "2. If the subject exists outside this chat (a named character, a franchise item, a real product), find_references first and build the palette from them with make_palette.",
  "3. BUILD IN PASSES, LOOKING BETWEEN THEM: main masses -> screenshot_views -> fix proportions -> second layer (plates, fur, cloth, 0.3-0.8 proud of the body) -> screenshot_views -> small details. More than 60 cubes in one add_cubes call is refused. Place parts with attach + mirror, not hand-computed corners; use the generators (extrude_chain, generate_array {on}, voxelize_matrix, add_hollow_volume, add_cylinder, add_flare, add_hair, add_wing) and bevel_cubes on the big masses. Name every cube after its plan part.",
  "4. The cube minimum is a floor, not the goal: build to the target. Then check_model until geometry_issues is 0, and audit_complexity.",
  "5. TEXTURE only after that: pack_uv -> create_texture -> detail_cubes (one material rule per part group, colours as '$palette_key') -> paint_face / paint_faces -> screenshot_views. detail_cubes refuses a blockout or a model nobody looked at.",
  "6. FINISH: request_review — a screenshot you took is not approval. Animate with create_rig / generate_animation (characters) or animate_mechanism.",
].join("\n");

const server = new Server(
  { name: "blockbench-mcp", version: "0.5.0" },
  { capabilities: { tools: {} }, instructions: INSTRUCTIONS }
);

const toolMap = new Map(tools.map((t) => [t.name, t]));

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const tool = toolMap.get(request.params.name);
  if (!tool) {
    return {
      isError: true,
      content: [{ type: "text", text: `Unknown tool: ${request.params.name}` }],
    };
  }
  try {
    const content = await tool.handler((request.params.arguments ?? {}) as Record<string, any>);
    return { content };
  } catch (err: any) {
    return {
      isError: true,
      content: [{ type: "text", text: `Error: ${err?.message ?? String(err)}` }],
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Logs go to stderr so they never corrupt the stdio protocol on stdout.
  console.error(`BlockbenchMCP server ready. Bridging to Blockbench at ${BASE_URL}`);
}

main().catch((err) => {
  console.error("Fatal error starting BlockbenchMCP server:", err);
  process.exit(1);
});
