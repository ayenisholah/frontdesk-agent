import { z } from "zod";
type State = { current: string; pending: string | undefined; exists: boolean };
type Ports = {
  inspect(id: string): Promise<State>;
  healthy(): Promise<void>;
  prepare(id: string): Promise<void>;
  probe(id: string): Promise<boolean>;
  rotate(id: string): Promise<void>;
  promote(id: string, previous: string): Promise<void>;
  replace(): Promise<void>;
  retire(id: string): Promise<void>;
  finish(id: string): Promise<void>;
  record(value: { version: 1; rotationId: string; status: string }): void;
};
type Record = (status: string) => void;
export async function rotateRedis(input: string, ports: Ports) {
  const id = z.uuid().parse(input);
  const record: Record = (status) => ports.record({ version: 1, rotationId: id, status });
  try {
    record("inspecting");
    const state = assertResumable(await ports.inspect(id), id);
    await ports.healthy();
    if (!state.pending && state.current === id) {
      await verified(ports, id);
      record("succeeded");
      return;
    }
    await establish(ports, state, id, record);
    await cutOver(ports, id, record);
    record("succeeded");
  } catch {
    record("interrupted");
    throw new Error("Rotation interrupted; inspect state and resume the same rotation ID");
  }
}
function assertResumable(state: State, id: string) {
  if (state.pending && state.pending !== id) throw new Error("Another rotation is pending");
  if (!state.pending && state.exists && state.current !== id) throw new Error("Stale rotation ID");
  return state;
}
/** Makes the new token accepted by the cache and current in Secrets Manager. */
async function establish(ports: Ports, state: State, id: string, record: Record) {
  if (!state.exists) {
    record("preparing");
    await ports.prepare(id);
  }
  record("verifying-pending");
  if (!(await ports.probe(id))) {
    if (state.current === id) throw new Error("Current credential is not accepted");
    record("rotating");
    await ports.rotate(id);
    await verified(ports, id);
  }
  if (state.current !== id) {
    record("promoting");
    await ports.promote(id, state.current);
  }
}
/** Moves consumers to the new token, then retires the old one. */
async function cutOver(ports: Ports, id: string, record: Record) {
  record("replacing-consumers");
  await ports.replace();
  await ports.healthy();
  await verified(ports, id);
  record("retiring-previous");
  await ports.retire(id);
  await verified(ports, id);
  await ports.finish(id);
}
async function verified(ports: Ports, id: string) {
  if (!(await ports.probe(id))) throw new Error("Credential verification failed");
}
