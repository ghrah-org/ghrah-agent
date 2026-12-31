import type { ObserverHost } from "@ghrah/observer-web/host";
import type { RoomBlock } from "../room/attachment-data.ts";

function record(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}

export async function sendMessage(host: ObserverHost, body: {
  project_id: string; room_id: string; agent_id: string; client_request_id: string; branch_id?: string;
} & ({ text: string } | { blocks: RoomBlock[] }), signal: AbortSignal) {
  const { client_request_id: id, agent_id, branch_id } = body;
  const receipt = await host.request("/api/project-room/messages", "POST", { body, signal });
  if (!record(receipt) || receipt.client_request_id !== id || typeof receipt.message_id !== "string"
      || !Array.isArray(receipt.deliveries) || receipt.deliveries.length !== 1
      || !receipt.deliveries.some((delivery: unknown) => record(delivery)
        && delivery.agent_id === agent_id && (!branch_id || delivery.branch_id === branch_id)
        && typeof delivery.delivery_id === "string"
        && (delivery.turn_id === null || typeof delivery.turn_id === "string"))) {
    throw new TypeError("无法确认 Room 投递回执");
  }
  const target = receipt.branch_head;
  if (!record(target) || typeof target.branch_id !== "string"
      || typeof target.head_node_id !== "string" || !target.head_node_id
      || !receipt.deliveries.some((delivery: unknown) => record(delivery)
        && delivery.branch_id === target.branch_id)) {
    throw new TypeError("无法核对 Core 返回的投递链头");
  }
  return { branch_id: target.branch_id, head_node_id: target.head_node_id };
}
