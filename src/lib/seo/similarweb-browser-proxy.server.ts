import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { Socket } from "node:net";
import { SocksClient } from "socks";
import { isSimilarwebBrowserUrl } from "./similarweb-browser-policy";

/** Chromium cannot authenticate a SOCKS proxy; a private loopback CONNECT bridge preserves browser TLS. */
export async function createSimilarwebBrowserProxy(raw?: string) {
  if (!raw) return { proxy: undefined, close: async () => {} };
  const url = new URL(raw);
  if (url.protocol === "http:" || url.protocol === "https:") {
    return { proxy: { server: `${url.protocol}//${url.host}`, username: decodeURIComponent(url.username), password: decodeURIComponent(url.password) }, close: async () => {} };
  }
  if (url.protocol !== "socks5:" && url.protocol !== "socks:") throw new Error("Unsupported browser proxy");
  const username = randomBytes(16).toString("hex");
  const password = randomBytes(24).toString("hex");
  const authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  const sockets = new Set<Socket>();
  let closed = false;
  const server = createServer((_req, res) => { res.writeHead(403); res.end(); });
  server.on("connection", (socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); socket.on("error", () => {}); });
  server.on("connect", async (req, stream, head) => {
    const client = stream as Socket;
    if (req.headers["proxy-authorization"] !== authorization) {
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Similarweb"\r\nConnection: close\r\n\r\n'); return;
    }
    if (closed || sockets.size > 64 || !isSimilarwebBrowserUrl(`https://${req.url}`)) { client.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
    try {
      const target = new URL(`https://${req.url}`);
      const { socket } = await SocksClient.createConnection({
        command: "connect", timeout: 15000,
        proxy: { host: url.hostname, port: Number(url.port || 1080), type: 5, userId: decodeURIComponent(url.username), password: decodeURIComponent(url.password) },
        destination: { host: target.hostname, port: 443 },
      });
      if (closed || client.destroyed) { socket.destroy(); return; }
      sockets.add(socket); socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => client.destroy()); client.on("error", () => socket.destroy());
      client.on("close", () => socket.destroy()); socket.on("close", () => client.destroy());
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) socket.write(head);
      client.pipe(socket); socket.pipe(client);
    } catch { client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); }
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Browser proxy unavailable");
  return {
    proxy: { server: `http://127.0.0.1:${address.port}`, username, password },
    close: async () => { closed = true; for (const socket of sockets) socket.destroy(); await new Promise<void>((resolve) => server.close(() => resolve())); },
  };
}
