// The real app with Workers AI swapped for the scripted stand-in.
import type { Transcriber, TranscriberSessionOptions } from "agents/voice";
import app from "../src/index";
import { DictationAgent as RealDictation } from "../src/agent/dictation-agent";
import { IncidentAgent as RealAgent } from "../src/agent/incident-agent";
import { IncidentRegistry as RealRegistry } from "../src/registry/incident-registry";
import { PostmortemWorkflow as RealWorkflow } from "../src/workflow/postmortem";
import { mockAI } from "./ai";

const withMock = (env: Env) => ({ ...env, AI: mockAI }) as unknown as Env;

export class IncidentAgent extends RealAgent {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, withMock(env));
  }
}

/** "Hears" a fixed sentence once it has received about a quarter second of audio. */
const mockTranscriber: Transcriber = {
  createSession(options?: TranscriberSessionOptions) {
    let bytes = 0;
    return {
      feed(chunk: ArrayBuffer) {
        const before = bytes;
        bytes += chunk.byteLength;
        if (before < 8000 && bytes >= 8000) options?.onUtterance?.("checkout errors are rising");
      },
      close() {}
    };
  }
};

export class DictationAgent extends RealDictation {
  createTranscriber() {
    return mockTranscriber;
  }
}

export class IncidentRegistry extends RealRegistry {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, withMock(env));
  }
}

export class PostmortemWorkflow extends RealWorkflow {
  constructor(ctx: ExecutionContext, env: Env) {
    super(ctx, withMock(env));
  }

  // AgentWorkflow only initialises `this.agent` for a run() declared on the instantiated class.
  run(...args: Parameters<RealWorkflow["run"]>) {
    return super.run(...args);
  }
}

export default app;
