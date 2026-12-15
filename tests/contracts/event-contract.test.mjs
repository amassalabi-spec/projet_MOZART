import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const schemaUrl = new URL("../../docs/contracts/event.schema.json", import.meta.url);
const eventsUrl = new URL("../../docs/contracts/events.md", import.meta.url);
const schema = JSON.parse(await readFile(schemaUrl, "utf8"));
const eventDocs = await readFile(eventsUrl, "utf8");

test("submitted requests require a positive chapter number", () => {
  const requestSubmitted = schema.$defs.requestSubmitted;
  const requestData = requestSubmitted.allOf[1].properties.data;

  assert.deepEqual(requestData.required, [
    "requestId",
    "userId",
    "bookId",
    "chapterNumber",
    "task",
    "options",
  ]);
  assert.equal(requestData.properties.chapterNumber.minimum, 1);
  assert.match(
    eventDocs,
    /\| `requete\.soumise` \| `requetes` \| `requestId`, `userId`, `bookId`, `chapterNumber`, `task`, `options` \|/,
  );
});
