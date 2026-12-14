import { z } from "zod";
import { workspaceColorSchema, workspaceIconSchema } from "./workspace-style";
import type { RemoteWorkspace } from "./remote";
import { panes } from "./layout";

const id = z.string().uuid();
const name = z.string().trim().min(1).max(256);
const snapshot = z
  .array(
    z.strictObject({
      id,
      generation: id.optional(),
      status: z.string().max(32).optional(),
    }),
  )
  .min(1)
  .max(16);

export const layoutCommand = z.strictObject({
  workspaceId: id,
  window: z.number().int().positive(),
  action: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("edit"),
      name,
      icon: workspaceIconSchema.optional(),
      color: workspaceColorSchema.optional(),
    }),
    z.strictObject({ kind: z.literal("order"), source: id }),
    z.strictObject({ kind: z.literal("detach"), id }),
    z.strictObject({
      kind: z.literal("move"),
      id,
      target: id,
      destination: id,
      edge: z.enum(["left", "right", "top", "bottom"]),
    }),
    z.strictObject({
      kind: z.literal("resize"),
      id,
      ratio: z.number().min(0.05).max(0.95),
    }),
    z.strictObject({ kind: z.literal("template"), name }),
    z.strictObject({ kind: z.literal("disconnect"), snapshot }),
    z.strictObject({ kind: z.literal("close"), snapshot }),
  ]),
});
export type LayoutAction = z.infer<typeof layoutCommand>["action"];
export type RemoteTab = RemoteWorkspace["tabs"][number];
export function tabSnapshot(
  tab: RemoteTab,
  sessions: RemoteWorkspace["sessions"],
) {
  return panes(tab.root).map(({ id }) => ({
    id,
    generation: sessions[id]?.generation,
    status: sessions[id]?.status,
  }));
}
