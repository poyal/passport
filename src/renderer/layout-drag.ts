import type { DragEvent } from "react";
import type { Layout } from "../shared/model";
export const dragMime = "application/x-passport-layout";
export const dragGroupMime = "application/x-passport-group";
export const dragWorkspaceMime = (id: string) =>
  `application/x-passport-workspace-${id}`;
export const dragNodeMime = (id: string) => `application/x-passport-node-${id}`;
export function startLayoutDrag(
  transfer: DataTransfer,
  workspace: string,
  node: Layout,
) {
  transfer.setData(dragMime, JSON.stringify({ workspace, node: node.id }));
  // Payloads are unreadable during native dragover; types remain available.
  transfer.setData(dragWorkspaceMime(workspace), "1");
  transfer.setData(dragNodeMime(node.id), "1");
  if (node.kind === "split") transfer.setData(dragGroupMime, "1");
  transfer.effectAllowed = "move";
}
export type Edge = "left" | "right" | "top" | "bottom";
export const dropEdge = (event: DragEvent): Edge => {
  const r = event.currentTarget.getBoundingClientRect(),
    x = (event.clientX - r.left) / r.width,
    y = (event.clientY - r.top) / r.height;
  return Math.min(x, 1 - x) < Math.min(y, 1 - y)
    ? x < 0.5
      ? "left"
      : "right"
    : y < 0.5
      ? "top"
      : "bottom";
};
