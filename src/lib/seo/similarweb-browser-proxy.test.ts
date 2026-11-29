import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "node:net";
import { createSimilarwebBrowserProxy } from "./similarweb-browser-proxy.server";

test("private SOCKS bridge requires authentication, rejects internal destinations and closes sockets", async () => {
  // No actual upstream connection should be made for any of these requests.
  const transport = await createSimilarwebBrowserProxy("socks5://test:secret@127.0.0.1:1");
  const proxy = transport.proxy!;
  const target = new URL(proxy.server);
  async function request(destination: string, authenticate: boolean) {
    return new Promise<string>((resolve, reject) => {
      const socket = connect(Number(target.port), target.hostname);
      socket.setTimeout(2000, () => { socket.destroy(); reject(new Error("timeout")); });
      socket.on("error", reject);
      socket.once("connect", () => socket.write(`CONNECT ${destination} HTTP/1.1\r\nHost: ${destination}\r\n${authenticate ? `Proxy-Authorization: Basic ${Buffer.from(`${proxy.username}:${proxy.password}`).toString("base64")}\r\n` : ""}\r\n`));
      socket.once("data", data => { socket.destroy(); resolve(data.toString()); });
    });
  }
  try {
    assert.match(await request("pro.similarweb.com:443", false), /407 Proxy Authentication Required/);
    assert.match(await request("127.0.0.1:3002", true), /403 Forbidden/);
    assert.match(await request("similarweb.com.evil.test:443", true), /403 Forbidden/);
    assert.match(await request("pro.similarweb.com:80", true), /403 Forbidden/);
    assert.match(await request("pro.similarweb.com:443", true), /502 Bad Gateway/);
  } finally { await transport.close(); }
});

test("HTTP proxy credentials stay outside the server URL; unsupported protocols fail", async () => {
  const transport = await createSimilarwebBrowserProxy("https://user:p%40ss@example.test:8443");
  assert.equal(transport.proxy?.server, "https://example.test:8443");
  assert.equal(transport.proxy?.password, "p@ss");
  await transport.close();
  await assert.rejects(createSimilarwebBrowserProxy("ftp://example.test"), /Unsupported/);
});
