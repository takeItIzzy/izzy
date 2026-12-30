export const MAX_MCP_HOPS = 6;

export class McpCallGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpCallGuardError';
  }
}

export class McpCallGuard {
  private readonly edges = new Map<string, Set<string>>();
  private readonly sessionDepth = new Map<string, number>();

  constructor(private readonly maxHops = MAX_MCP_HOPS) {}

  enter(callerSessionId: string, targetSessionId: string): () => void {
    if (callerSessionId === targetSessionId) {
      throw new McpCallGuardError(`Self-call rejected: session "${callerSessionId}" cannot message itself`);
    }

    const callerDepth = this.sessionDepth.get(callerSessionId) ?? 0;
    const nextDepth = callerDepth + 1;
    if (nextDepth > this.maxHops) {
      throw new McpCallGuardError(
        `MCP send_to_session hop limit exceeded (${nextDepth} > max ${this.maxHops})`,
      );
    }

    if (this.canReach(targetSessionId, callerSessionId)) {
      throw new McpCallGuardError(
        `Cycle detected in send_to_session call chain (${callerSessionId} -> ${targetSessionId})`,
      );
    }

    let targets = this.edges.get(callerSessionId);
    if (!targets) {
      targets = new Set();
      this.edges.set(callerSessionId, targets);
    }
    const hadEdge = targets.has(targetSessionId);
    targets.add(targetSessionId);

    const prevTargetDepth = this.sessionDepth.get(targetSessionId);
    if (prevTargetDepth === undefined || nextDepth > prevTargetDepth) {
      this.sessionDepth.set(targetSessionId, nextDepth);
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;

      if (!hadEdge) {
        const set = this.edges.get(callerSessionId);
        if (set) {
          set.delete(targetSessionId);
          if (set.size === 0) this.edges.delete(callerSessionId);
        }
      }

      if (prevTargetDepth === undefined) {
        this.sessionDepth.delete(targetSessionId);
      } else {
        this.sessionDepth.set(targetSessionId, prevTargetDepth);
      }
    };
  }

  private canReach(startId: string, goalId: string): boolean {
    const visited = new Set<string>();
    const stack = [startId];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (curr === goalId) return true;
      if (visited.has(curr)) continue;
      visited.add(curr);
      const nexts = this.edges.get(curr);
      if (!nexts) continue;
      for (const nxt of nexts) {
        if (!visited.has(nxt)) stack.push(nxt);
      }
    }
    return false;
  }
}
