// Minimal local SMTP sink for the visual check: accepts any mail on 127.0.0.1 and saves it as .eml.
const net = require("net");
const fs = require("fs");
const path = require("path");
const OUT = process.argv[2];
const PORT = Number(process.argv[3] || 2525);
fs.mkdirSync(OUT, { recursive: true });
let count = 0;
net
  .createServer((socket) => {
    socket.setEncoding("utf8");
    let buffer = "";
    let inData = false;
    const reply = (line) => socket.write(line + "\r\n");
    reply("220 sink ESMTP");
    socket.on("data", (chunk) => {
      buffer += chunk;
      for (;;) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end === -1) return;
          const message = buffer.slice(0, end + 2).replace(/^\.\./gm, ".");
          buffer = buffer.slice(end + 5);
          inData = false;
          const file = path.join(OUT, `mail-${++count}.eml`);
          fs.writeFileSync(file, message);
          console.log("saved", file, message.length);
          reply("250 OK queued");
          continue;
        }
        const nl = buffer.indexOf("\r\n");
        if (nl === -1) return;
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 2);
        const verb = line.slice(0, 4).toUpperCase();
        if (verb === "EHLO") socket.write("250-sink\r\n250-8BITMIME\r\n250-SMTPUTF8\r\n250 SIZE 52428800\r\n");
        else if (verb === "HELO") reply("250 sink");
        else if (verb === "DATA") {
          inData = true;
          reply("354 End data with <CR><LF>.<CR><LF>");
        } else if (verb === "QUIT") {
          reply("221 Bye");
          socket.end();
          return;
        } else reply("250 OK");
      }
    });
    socket.on("error", () => undefined);
  })
  .listen(PORT, "127.0.0.1", () => console.log("smtp sink on", PORT));
