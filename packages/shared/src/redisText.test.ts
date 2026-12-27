import { assert, it } from "@effect/vitest";

import { showReply, splitArguments } from "./redisText.ts";

it.each([
  [`set key "a \\"b\\" \\x41\\n" 'c d'`, ["set", "key", 'a "b" A\n', "c d"]],
  ["  get  a  ", ["get", "a"]],
  [`set a ""`, ["set", "a", ""]],
  [`get "a`, null],
])("splits %s", (line, expected) => {
  assert.deepEqual(splitArguments(line), expected);
});

it("shows replies as redis-cli does", () => {
  assert.equal(
    showReply(["a", 1, null, ["b", "c"], []]),
    "1) a\n2) (integer) 1\n3) (nil)\n4) 1) b\n   2) c\n5) (empty)",
  );
});
