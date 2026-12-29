import app from "../src/index";
import { IncidentAgent as RealAgent } from "../src/agent";
import { PostmortemWorkflow as RealWorkflow } from "../src/workflow";
import { mockAI } from "./mock-ai";

const withMock = (env: Env) => ({ ...env, AI: mockAI }) as unknown as Env;

export class IncidentAgent extends RealAgent {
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
