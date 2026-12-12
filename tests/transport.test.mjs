// node --no-warnings tests/transport.test.mjs
import assert from "node:assert/strict";
import { createTransport } from "../app/js/lib/transport/index.js";
import { createServerPool } from "../app/js/lib/wisp.js";

// the server pool persists its list in localStorage
const data = new Map();
globalThis.localStorage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), removeItem: (key) => data.delete(key) };
globalThis.window = Object.assign(new EventTarget(), globalThis.window);

const PLAIN = [["content-type", "text/plain; charset=utf-8"], ["content-security-policy", "sandbox"], ["etag", "x"]];
const url = (href) => new URL(href);
const type = (response) => response.headers.find(([name]) => name === "content-type")[1];

class Fake {
    constructor(options) { this.wisp = options?.wisp; }
    inits = 0;
    dead = false;
    failures = [];
    calls = 0;
    async init() { this.inits += 1; this.dead = false; }
    async request() {
        this.calls += 1;
        if (this.dead || this.wisp === "wss://down") throw new Error("Hyper client: Wisp(MuxTaskEnded)");
        const failure = this.failures.shift();
        if (failure) throw new Error(failure);
        return { status: 200, headers: PLAIN };
    }
}
const make = (Base = Fake, pool) => new (createTransport(Base, pool))();

// a dropped Wisp socket is rebuilt once, however many requests hit it
const wisp = make();
await wisp.init();
wisp.dead = true;
const results = await Promise.all([1, 2, 3].map(() => wisp.request(url("https://example.com/a.js"))));
assert.deepEqual(results.map((r) => r.status), [200, 200, 200]);
assert.equal(wisp.inits, 2, "three failures share one reconnect");

// a flaky TLS handshake is retried and the page still loads
const flaky = make();
flaky.failures = ["Hyper client: Connect, Io(UnexpectedEof, tls handshake eof)", "tls handshake eof"];
assert.equal((await flaky.request(url("https://example.com/"))).status, 200);
assert.equal(flaky.calls, 3, "two failures, then success");

// a site that never completes the handshake gets an error page, not an exception
const down = make();
down.failures = Array(10).fill("Hyper client: Connect, Io(UnexpectedEof, tls handshake eof)");
const page = await down.request(url("https://down.example/"));
assert.equal(page.status, 502);
assert.match(await new Response(page.body).text(), /couldn&#39;t connect to down\.example/);
assert.equal(down.calls, 3, "retries are bounded");

// requests with a body are never repeated
const posting = make();
posting.failures = ["tls handshake eof"];
assert.equal((await posting.request(url("https://example.com/"), "POST", "data")).status, 502);
assert.equal(posting.calls, 1);

// real bugs are not hidden
class Broken extends Fake { async request() { throw new TypeError("bad header"); } }
await assert.rejects(make(Broken).request(url("https://example.com/")), /bad header/);

// jsDelivr html is served as a page; everything else is untouched
const game = await make().request(url("https://cdn.jsdelivr.net/gh/freebuisness/html@main/66-fix2.html"));
assert.match(type(game), /^text\/html/);
assert.ok(!game.headers.some(([name]) => name === "content-security-policy"), "the sandbox CSP is dropped");
assert.ok(game.headers.some(([name]) => name === "etag"), "other headers survive");
assert.match(type(await make().request(url("https://cdn.jsdelivr.net/gh/x/y@main/readme.txt"))), /^text\/plain/);
assert.match(type(await make().request(url("https://example.com/page.html"))), /^text\/plain/);

// when the server itself is gone, requests move to the next server (once, however many are in flight)
let failovers = 0;
const pool = { async failover() { failovers += 1; return "wss://up"; } };
const moving = new (createTransport(Fake, pool))({ wisp: "wss://down" });
const moved = await Promise.all([1, 2, 3].map(() => moving.request(url("https://example.com/"))));
assert.deepEqual(moved.map((r) => r.status), [200, 200, 200]);
assert.equal(failovers, 1, "one failover for three requests");
assert.equal(moving.wisp, "wss://up");

// with no server left, the error page appears instead of a crash
const stranded = new (createTransport(Fake, { async failover() { return null; } }))({ wisp: "wss://down" });
assert.equal((await stranded.request(url("https://example.com/"))).status, 502);

// the server pool picks the fastest working server and skips dead ones on failover
const fake = (table) => async (address) => table[address] ?? { ok: false, error: "down" };
const servers = createServerPool({ connect: fake({ "wss://b": { ok: true, ms: 40 }, "wss://c": { ok: true, ms: 90 } }) });
servers.setList(["wss://a", "wss://b", "wss://c"]);
assert.equal(await servers.select(), "wss://b", "first server to answer wins");
const switched = [];
servers.onSwitch((to, from) => switched.push([from, to]));
assert.equal(await servers.failover(), "wss://c", "skips the dead one and the current one");
assert.deepEqual(switched, [["wss://b", "wss://c"]]);
assert.equal(servers.status.get("wss://b").ok, false, "the dropped server is marked down");
const none = createServerPool({ connect: fake({}) });
none.setList(["wss://a"]);
assert.equal(await none.select(), "wss://a", "falls back to the first listed when none answer");
assert.equal(await none.failover(), null);

console.log("transport: ok");
