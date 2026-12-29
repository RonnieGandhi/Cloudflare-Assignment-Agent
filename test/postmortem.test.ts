import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { open } from "./helpers";

const listed = () => env.REGISTRY.getByName("global").listIncidents();

describe("postmortem workflow", () => {
  it("publishes after approval and recalls it in a later incident", async () => {
    const a = await open("first-outage");
    await a.say("14:02 payment webhook signature verification failing after deploy");
    a.send({ type: "postmortem" });
    await a.untilReport("awaiting_approval");
    expect(a.state().report.markdown).toContain("## Root cause");
    expect(a.state().report.markdown).toContain("14:02");

    a.send({ type: "review", decision: "approve" });
    await a.untilReport("published");
    expect(a.state().status).toBe("resolved");
    await a.until(async () =>
      expect((await listed()).find((i) => i.id === "first-outage")?.status).toBe("resolved")
    );
    a.close();

    const b = await open("second-outage");
    await b.until(async () => {
      await b.say("payment webhook signature verification failing again after deploy?");
      expect(b.state().sources.map((s) => s.id)).toContain("first-outage");
    });
    b.close();
  });

  it("applies requested changes, then publishes the revision", async () => {
    const a = await open("revise");
    await a.say("11:00 search latency is high");
    a.send({ type: "postmortem" });
    await a.untilReport("awaiting_approval", 0);
    a.send({ type: "review", decision: "revise" });
    await a.untilError("what should change");
    a.send({ type: "review", decision: "revise", feedback: "Mention the index rebuild" });
    await a.untilReport("awaiting_approval", 1);
    expect(a.state().report.markdown).toContain("Mention the index rebuild");
    a.send({ type: "review", decision: "approve" });
    await a.untilReport("published");
    a.close();
  });

  it("surfaces claims the fact check flagged", async () => {
    const a = await open("factcheck");
    await a.say("12:00 orders missing [[unsupported]]");
    a.send({ type: "postmortem" });
    await a.untilReport("awaiting_approval");
    expect(a.state().report.warnings).toEqual(["Fact check revised: The database was corrupted"]);
    a.close();
  });

  it("keeps a discarded draft discarded and allows a new one", async () => {
    const a = await open("discard");
    await a.say("db is slow");
    a.send({ type: "postmortem" });
    await a.untilReport("awaiting_approval");
    a.send({ type: "review", decision: "reject" });
    await a.untilReport("rejected");
    a.send({ type: "postmortem" });
    await a.untilReport("awaiting_approval");
    a.close();
  });
});
