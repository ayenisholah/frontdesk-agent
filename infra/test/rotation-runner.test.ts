import { expect, it, vi } from "vitest";
import { rotateRedis } from "../src/rotation/runner";
const id = "11111111-1111-4111-8111-111111111111";
function fixture(current = "old", pending?: string) {
  const calls: string[] = [];
  const ports = {
    inspect: vi.fn(async () => ({ current, pending, exists: pending === id || current === id })),
    healthy: vi.fn(async () => {
      calls.push("healthy");
    }),
    prepare: vi.fn(async () => {
      calls.push("prepare");
    }),
    probe: vi.fn(async () => {
      calls.push("probe");
      return true;
    }),
    rotate: vi.fn(async () => {
      calls.push("rotate");
    }),
    promote: vi.fn(async () => {
      calls.push("promote");
    }),
    replace: vi.fn(async () => {
      calls.push("replace");
    }),
    retire: vi.fn(async () => {
      calls.push("retire");
    }),
    finish: vi.fn(async () => {
      calls.push("finish");
    }),
    record: vi.fn(),
  };
  return { ports, calls };
}
it("verifies pending credentials and replaced consumers before retiring the old token", async () => {
  const { ports, calls } = fixture();
  ports.probe.mockImplementationOnce(async () => {
    calls.push("probe");
    return false;
  });
  await rotateRedis(id, ports);
  expect(calls).toEqual([
    "healthy",
    "prepare",
    "probe",
    "rotate",
    "probe",
    "promote",
    "replace",
    "healthy",
    "probe",
    "retire",
    "probe",
    "finish",
  ]);
  expect(ports.record).toHaveBeenLastCalledWith({
    version: 1,
    rotationId: id,
    status: "succeeded",
  });
});
it("resumes from AWS labels without issuing another credential or repeating ROTATE", async () => {
  const { ports, calls } = fixture(id, id);
  await rotateRedis(id, ports);
  expect(calls).not.toContain("prepare");
  expect(calls).not.toContain("rotate");
  expect(calls).not.toContain("promote");
  expect(calls).toContain("replace");
  const completed = fixture(id);
  await rotateRedis(id, completed.ports);
  expect(completed.calls).toEqual(["healthy", "probe"]);
});
it("rejects foreign rotations, old IDs and invalid input without mutation", async () => {
  for (const test of [fixture("old", "foreign"), fixture()]) {
    test.ports.inspect.mockResolvedValueOnce({ current: "old", pending: "foreign", exists: true });
    await expect(rotateRedis(id, test.ports)).rejects.toThrow();
    expect(test.ports.prepare).not.toHaveBeenCalled();
  }
  const test = fixture();
  test.ports.inspect.mockResolvedValueOnce({ current: "old", pending: undefined, exists: true });
  await expect(rotateRedis(id, test.ports)).rejects.toThrow();
  await expect(rotateRedis("bad", test.ports)).rejects.toThrow();
});
it("stops safely at failures and never finalizes an unverified rotation", async () => {
  for (const method of [
    "healthy",
    "prepare",
    "rotate",
    "promote",
    "replace",
    "retire",
    "finish",
  ] as const) {
    const { ports } = fixture();
    ports.probe.mockResolvedValueOnce(false);
    ports[method].mockRejectedValueOnce(new Error("private"));
    await expect(rotateRedis(id, ports)).rejects.toThrow("Rotation interrupted");
    expect(JSON.stringify(ports.record.mock.calls)).not.toContain("private");
    if (!["retire", "finish"].includes(method)) expect(ports.retire).not.toHaveBeenCalled();
  }
  const test = fixture();
  test.ports.probe.mockResolvedValue(false);
  await expect(rotateRedis(id, test.ports)).rejects.toThrow("Rotation interrupted");
  expect(test.ports.promote).not.toHaveBeenCalled();
});
it("refuses to continue when the promoted credential is no longer accepted", async () => {
  const { ports } = fixture(id, id);
  ports.probe.mockResolvedValueOnce(false);
  await expect(rotateRedis(id, ports)).rejects.toThrow("Rotation interrupted");
  expect(ports.rotate).not.toHaveBeenCalled();
  expect(ports.replace).not.toHaveBeenCalled();
});
