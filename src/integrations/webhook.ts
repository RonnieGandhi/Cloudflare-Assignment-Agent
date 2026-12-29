import { getAgentByName } from "agents";
import { registry } from "../registry/incident-registry";
import { readSignedAlert } from "./alerts";

/** `POST /webhooks/alerts`. Disabled unless a WEBHOOK_SECRET is configured. */
export async function handleAlertWebhook(request: Request, env: Env) {
  if (!env.WEBHOOK_SECRET) return new Response("Not found", { status: 404 });
  const alert = await readSignedAlert(request, env.WEBHOOK_SECRET);
  if (alert instanceof Response) return alert;

  // The incident is chosen from the signed payload only, never from the URL.
  const route = await registry(env).routeAlert(alert.id, alert.alertKey, alert.status);
  if (route.action !== "deliver") return Response.json({ status: route.action }, { status: 200 });

  const agent = await getAgentByName(env.IncidentAgent, route.incidentId);
  await agent.queueAlert(alert);
  // Recorded only after the agent accepted it, so a failed delivery can be retried.
  await registry(env).confirmDelivery(alert.id);
  return Response.json({ status: "accepted", incidentId: route.incidentId }, { status: 202 });
}
