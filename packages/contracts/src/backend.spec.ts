import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { contractValidator } from "./index";

const examples = JSON.parse(
  readFileSync(resolve(__dirname, "../fixtures/backend-validation.json"), "utf8"),
) as { name: string; schema: string; valid: boolean; payload: unknown }[];
examples.push(
  ...JSON.parse(readFileSync(resolve(__dirname, "../fixtures/dialogue-validation.json"), "utf8")),
);
test.each(examples)("backend wire contract: $name", ({ schema, valid, payload }) => {
  expect(contractValidator(schema)(payload)).toBe(valid);
});
const retrieval = JSON.parse(
  readFileSync(resolve(__dirname, "../fixtures/retrieval-validation.json"), "utf8"),
) as typeof examples;
test.each(retrieval)("retrieval wire contract: $name", ({ schema, valid, payload }) => {
  expect(contractValidator(schema)(payload)).toBe(valid);
});
