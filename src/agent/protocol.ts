import { z } from "zod";

export const MAX_MESSAGE_CHARS = 4000;

/** Everything a browser may send. Anything else is rejected. */
export const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("chat"),
    text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS, `Keep messages under ${MAX_MESSAGE_CHARS} characters.`)
  }),
  z.object({ type: z.literal("postmortem") }),
  z.object({
    type: z.literal("review"),
    decision: z.enum(["approve", "reject", "revise"]),
    feedback: z.string().trim().max(2000).optional()
  }),
  z.object({ type: z.literal("remove_event"), id: z.string() }),
  z.object({ type: z.literal("set_status"), status: z.enum(["open", "resolved"]) }),
  z.object({ type: z.literal("reset") })
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
