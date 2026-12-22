import assert from "node:assert/strict";
import test from "node:test";
import { GroupHealth } from "../src/runtime";

test("la disponibilité Kafka expire sans battement puis revient après reprise", () => {
  const group = new GroupHealth();
  assert.equal(group.ready(0), false);
  group.contact(1000);
  assert.equal(group.ready(6000), true);
  group.contact(7000);
  assert.equal(group.ready(13000), true);
  assert.equal(group.ready(19000), false);
  group.contact(22000);
  assert.equal(group.ready(22000), true);
  group.reset();
  assert.equal(group.ready(22001), false);
});
