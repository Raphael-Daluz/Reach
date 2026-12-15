const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

test("host checks validate input and invoke ping without a shell", async () => {
  const filename = path.join(__dirname, "..", "server.js");
  const localRequire = createRequire(filename);
  const calls = [];
  let failure = false;
  let launchError = false;
  const moduleObject = { exports: {} };
  const sandbox = {
    module: moduleObject, __dirname: path.dirname(filename), process, console,
    require: (name) => name === "child_process" ? {
      execFile(file, args, options, done) {
        calls.push({ file, args, options });
        if (launchError) throw Object.assign(new Error("spawn EPERM"), { code: "EPERM" });
        done(failure ? new Error("timeout") : null,
          failure ? "" : "1 received, time=1 ms", failure ? "no reply" : "");
      }
    } : localRequire(name)
  };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), sandbox, { filename });
  const { app, isValidHost } = moduleObject.exports;
  for (const host of ["example.com", "shop-printer.club", "localhost", "example.com.", "127.0.0.1", "::1"]) {
    assert.equal(isValidHost(host), true, host);
  }
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const submit = (host) => fetch(base, { method: "POST", body: new URLSearchParams({ host }) });
  try {
    for (const host of ["", "-help", "bad;host", "bad|host", "bad&host", "two hosts", "bad\nhost", "https://example.com", "a".repeat(64) + ".com"]) {
      const response = await submit(host);
      assert.equal(response.status, 400, host);
    }
    assert.equal(calls.length, 0, "invalid inputs must never start a process");
    const up = await submit("127.0.0.1");
    assert.equal(up.status, 200);
    assert.match(await up.text(), /class="status">up/);
    assert.equal(calls[0].file, "ping");
    assert.deepEqual(Array.from(calls[0].args), ["-c", "1", "-W", "2", "--", "127.0.0.1"]);
    assert.equal(calls[0].options.shell, false);
    assert.equal(calls[0].options.timeout, 4000);
    failure = true;
    const down = await submit("example.com");
    assert.match(await down.text(), /class="status">down/);
    launchError = true;
    const denied = await submit("127.0.0.1");
    assert.equal(denied.status, 200);
    const deniedPage = await denied.text();
    assert.match(deniedPage, /class="status">error/);
    assert.match(deniedPage, /host was not checked/);
    assert.doesNotMatch(deniedPage, /spawn EPERM/);
    assert.deepEqual(await (await fetch(base + "/health")).json(), { ok: true });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
