import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  consumeStatusEvent,
  handleStatusEvent,
  STATUS_DLQ_TOPIC,
  type StatusEventPublisher,
  type StatusEventRequests,
} from "../src/status-event";

class FakeRequests implements StatusEventRequests {
  calls: unknown[] = [];
  failures: unknown[] = [];

  async applyTaskStatusChange(input: unknown): Promise<unknown> {
    this.calls.push(input);
    const failure = this.failures.shift();
    if (failure) throw failure;
    return null;
  }
}

class FakePublisher implements StatusEventPublisher {
  events: Array<{ topic: string; key: string; value: Record<string, unknown> }> = [];
  failures: unknown[] = [];

  async publish(
    topic: string,
    key: string,
    value: Record<string, unknown>,
  ): Promise<void> {
    const failure = this.failures.shift();
    if (failure) throw failure;
    this.events.push({ topic, key, value });
  }
}

function statusEvent(data: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: randomUUID(),
    type: "requete.statut_change",
    version: 1,
    source: "traitement",
    time: new Date().toISOString(),
    correlationId: randomUUID(),
    data: {
      requestId: randomUUID(),
      task: "summary",
      status: "in_progress",
      ...data,
    },
  };
}

test("valid status events are applied without a dead letter", async () => {
  const requests = new FakeRequests();
  const publisher = new FakePublisher();
  const event = statusEvent();

  const result = await handleStatusEvent(
    JSON.stringify(event),
    requests,
    publisher,
  );

  assert.deepEqual(result, { outcome: "processed" });
  assert.equal(requests.calls.length, 1);
  assert.deepEqual(requests.calls[0], event.data);
  assert.equal(publisher.events.length, 0);
});

test("invalid envelopes and payloads are dead-lettered after publication", async () => {
  const requests = new FakeRequests();
  const publisher = new FakePublisher();

  const malformed = await handleStatusEvent("{not-json", requests, publisher);
  assert.equal(malformed.outcome, "dead_letter");
  assert.equal(requests.calls.length, 0);
  assert.equal(publisher.events.length, 1);
  assert.equal(publisher.events[0].topic, STATUS_DLQ_TOPIC);
  assert.equal(publisher.events[0].key, "invalid");
  assert.equal(publisher.events[0].value.errorCode, "INVALID_STATUS_EVENT");
  assert.equal(publisher.events[0].value.original, "{not-json");

  const event = statusEvent({ status: "completed" });
  const eventData = event.data as Record<string, unknown>;
  const invalidPayload = await handleStatusEvent(
    JSON.stringify(event),
    requests,
    publisher,
  );
  assert.equal(invalidPayload.outcome, "dead_letter");
  assert.equal(requests.calls.length, 0);
  assert.equal(publisher.events.length, 2);
  assert.equal(publisher.events[1].topic, STATUS_DLQ_TOPIC);
  assert.equal(publisher.events[1].key, eventData.requestId);
  assert.equal(publisher.events[1].value.type, "requete.statut_change");
  assert.equal(publisher.events[1].value.errorCode, "INVALID_STATUS_EVENT");
});

test("transient failures are retried and the offset is committed only after success", async () => {
  const requests = new FakeRequests();
  requests.failures = [new Error("PostgreSQL is unavailable"), new Error("still down")];
  const publisher = new FakePublisher();
  let commits = 0;
  const event = statusEvent();

  const outcome = await consumeStatusEvent({
    raw: JSON.stringify(event),
    requests,
    publisher,
    commit: async () => {
      commits += 1;
    },
    isStopping: () => false,
    sleep: async () => undefined,
    retryDelaysMs: [1],
  });

  assert.equal(outcome, "processed");
  assert.equal(requests.calls.length, 3);
  assert.equal(commits, 1);
  assert.equal(publisher.events.length, 0);
});

test("invalid events are committed only after the DLQ publication is confirmed", async () => {
  const requests = new FakeRequests();
  const publisher = new FakePublisher();
  let commits = 0;

  const outcome = await consumeStatusEvent({
    raw: "{not-json",
    requests,
    publisher,
    commit: async () => {
      commits += 1;
    },
    isStopping: () => false,
    sleep: async () => undefined,
    retryDelaysMs: [1],
  });

  assert.equal(outcome, "dead_letter");
  assert.equal(commits, 1);
  assert.equal(requests.calls.length, 0);
  assert.equal(publisher.events.length, 1);
});

test("a DLQ publication failure prevents the offset from being committed", async () => {
  const requests = new FakeRequests();
  const publisher = new FakePublisher();
  publisher.failures = [new Error("Kafka is unavailable")];
  let commits = 0;
  let attempts = 0;

  const outcome = await consumeStatusEvent({
    raw: "{not-json",
    requests,
    publisher,
    commit: async () => {
      commits += 1;
    },
    isStopping: () => false,
    sleep: async () => {
      attempts += 1;
      publisher.failures = [];
    },
    retryDelaysMs: [1],
  });

  assert.equal(outcome, "dead_letter");
  assert.equal(attempts, 1);
  assert.equal(commits, 1);
  assert.equal(publisher.events.length, 1);
});
