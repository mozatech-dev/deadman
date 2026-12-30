import { role, serve } from "./common";

switch (role) {
  case "agent": {
    const { agentModule } = await import("./agent");
    const m = agentModule(); serve(m.handle, m.close); break;
  }
  case "kernel": {
    const { kernelModule } = await import("./kernel");
    const m = kernelModule(); serve(m.handle, m.close); break;
  }
  case "target": {
    const { targetModule } = await import("./target");
    serve(targetModule()); break;
  }
  case "verifier": {
    const { verifierModule } = await import("./verifier");
    const m = verifierModule(); serve(m.handle, m.close); break;
  }
  case "recovery": {
    const { recoveryModule } = await import("./recovery");
    serve(recoveryModule()); break;
  }
  default: throw new Error("SERVICE_ROLE must be agent/kernel/target/verifier/recovery");
}
