import { z } from "zod";

export const extractionSchema = z.object({
  title: z.string().max(120).optional(),
  severity: z.enum(["SEV1", "SEV2", "SEV3", "unknown"]).optional(),
  events: z.array(z.object({ time: z.string().max(40), description: z.string().min(1).max(300) })).max(10)
});

export const draftSchema = z.object({
  summary: z.string().min(1),
  rootCause: z.string().min(1),
  actionItems: z.string().min(1)
});

export const groundingSchema = z.object({
  unsupportedClaims: z.array(z.string().max(300)).max(8)
});

export type Draft = z.infer<typeof draftSchema>;
