import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { MAX_BODY, isLocalHost, readBody } from "../request.mjs";

test("isLocalHost only accepts this server's own address", () => {
  assert.equal(isLocalHost("127.0.0.1:8888", 8888), true);
  assert.equal(isLocalHost("localhost:8888", 8888), true);
  assert.equal(isLocalHost("LocalHost:8888", 8888), true);
  for (const host of ["evil.example:8888", "127.0.0.1:8889", "127.0.0.1", "localhost", "127.0.0.1.evil.example:8888", "", undefined]) {
    assert.equal(isLocalHost(host, 8888), false, String(host));
  }
});

test("readBody reads a ride-sized body", async () => {
  const body = "x".repeat(300_000);
  assert.equal(await readBody(Readable.from([Buffer.from(body.slice(0, 1000)), Buffer.from(body.slice(1000))])), body);
});

test("readBody refuses a body over the cap with 413 and stops reading", async () => {
  assert.ok(MAX_BODY >= 5 * 1024 * 1024);
  let pulled = 0;
  const stream = Readable.from(
    (function* () {
      for (let i = 0; i < 100; i++) {
        pulled++;
        yield Buffer.alloc(1000);
      }
    })(),
  );
  await assert.rejects(readBody(stream, 5000), (err) => err.status === 413);
  assert.ok(pulled < 100, `read ${pulled} chunks`);
});

test("readBody refuses an oversized Content-Length without reading", async () => {
  const stream = Readable.from([Buffer.alloc(10)]);
  stream.headers = { "content-length": "999999999" };
  await assert.rejects(readBody(stream, 5000), (err) => err.status === 413);
});
