import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { contractValidator } from "./index";

const examples = JSON.parse(
  readFileSync(resolve(__dirname, "../fixtures/turn-validation.json"), "utf8"),
) as {
  valid: unknown[];
  invalid: { name: string; payload: unknown }[];
};

describe("canonical turn contract", () => {
  const validate = contractValidator("TurnRequest");
  test.each(examples.valid)("accepts a valid wire request", (payload) => {
    expect(validate(payload)).toBe(true);
  });
  test.each(examples.invalid)("rejects $name without repairing input", ({ payload }) => {
    const before = JSON.stringify(payload);
    expect(validate(payload)).toBe(false);
    expect(JSON.stringify(payload)).toBe(before);
  });
  test("rejects schema path traversal", () => {
    expect(() => contractValidator("../package")).toThrow("Unknown contract");
  });
});
