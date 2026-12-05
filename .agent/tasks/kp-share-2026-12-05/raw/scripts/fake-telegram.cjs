// Fake Telegram Bot API for the local KP check: records every bot call (JSON and multipart),
// answers like Telegram, and renders the calls as a chat at GET /log for a screenshot.
const http = require("http");
const fs = require("fs");
const path = require("path");
const OUT = process.argv[2];
const PORT = Number(process.argv[3] || 8081);
const NAMES = JSON.parse(process.argv[4] || "{}");
fs.mkdirSync(OUT, { recursive: true });
const LOG = path.join(OUT, "telegram-requests.jsonl");
const records = [];
let messageId = 100;

function parseMultipart(buffer, boundary) {
  const fields = {};
  const files = [];
  for (const chunk of buffer.toString("latin1").split("--" + boundary)) {
    const headerEnd = chunk.indexOf("\r\n\r\n");
    if (headerEnd === -1) continue;
    const header = chunk.slice(0, headerEnd);
    let body = chunk.slice(headerEnd + 4);
    if (body.endsWith("\r\n")) body = body.slice(0, -2);
    const name = /name="([^"]+)"/.exec(header)?.[1];
    // grammY writes `filename=<name>` without quotes; others quote it.
    const filename = /filename=(?:"([^"]*)"|([^\r\n;]*))/.exec(header)?.slice(1).find((value) => value !== undefined);
    if (!name) continue;
    if (filename !== undefined) {
      files.push({ field: name, filename: Buffer.from(filename, "latin1").toString("utf8"), bytes: body.length, isPdf: body.startsWith("%PDF") });
    } else fields[name] = Buffer.from(body, "latin1").toString("utf8");
  }
  return { fields, files };
}

const esc = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Telegram HTML subset → safe HTML: escape everything, then restore <b>, <strong>, <i>, <a href>.
function telegramHtml(text) {
  return esc(text)
    .replace(/&lt;(\/?)(b|strong|i|em)&gt;/g, "<$1$2>")
    .replace(/&lt;a href=&quot;([^&]*)&quot;&gt;/g, '<a href="$1">')
    .replace(/&lt;\/a&gt;/g, "</a>")
    .replace(/\n/g, "<br>");
}

function page() {
  const chats = new Map();
  for (const record of records) {
    if (!["sendMessage", "sendDocument"].includes(record.method)) continue;
    const id = String(record.payload.chat_id);
    if (!chats.has(id)) chats.set(id, []);
    chats.get(id).push(record);
  }
  const bubbles = (list) =>
    list
      .map((record) => {
        const time = new Date(record.at).toLocaleTimeString("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit" });
        let markup = null;
        try {
          markup = record.payload.reply_markup ? (typeof record.payload.reply_markup === "string" ? JSON.parse(record.payload.reply_markup) : record.payload.reply_markup) : null;
        } catch {}
        const buttons = (markup?.inline_keyboard ?? []).flat().map((button) => `<div class="btn">${esc(button.text)}${button.url ? " ↗" : ""}</div>`).join("");
        if (record.method === "sendDocument") {
          const file = record.files[0] ?? { filename: "?", bytes: 0 };
          return `<div class="row"><div class="bubble"><div class="file"><div class="icon">PDF</div><div><div class="fname">${esc(file.filename)}</div><div class="meta">${Math.round(file.bytes / 1024)} КБ${file.isPdf ? " · %PDF" : ""}</div></div></div>${record.payload.caption ? `<div class="text">${telegramHtml(record.payload.caption)}</div>` : ""}<div class="time">${time} · sendDocument</div></div>${buttons ? `<div class="btns">${buttons}</div>` : ""}</div>`;
        }
        return `<div class="row"><div class="bubble"><div class="text">${record.payload.parse_mode === "HTML" ? telegramHtml(record.payload.text) : esc(record.payload.text)}</div><div class="time">${time} · sendMessage</div></div>${buttons ? `<div class="btns">${buttons}</div>` : ""}</div>`;
      })
      .join("");
  const sections = [...chats.entries()]
    .map(([id, list]) => `<section><h2>${esc(NAMES[id] || "chat " + id)} <span>chat_id ${esc(id)} · ${list.length} ${list.length === 1 ? "запрос" : "запроса"}</span></h2><div class="chat">${bubbles(list)}</div></section>`)
    .join("");
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Фейковый Telegram Bot API — журнал</title><style>
  body{margin:0;font:15px/1.45 -apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:#f4f4f6;color:#0b1024}
  header{padding:18px 24px;background:#fff}header h1{margin:0;font-size:18px}header p{margin:4px 0 0;color:#5f6170;font-size:13px}
  main{display:flex;flex-wrap:wrap;gap:20px;padding:20px 24px}section{flex:1 1 380px;max-width:520px;background:#fff;border-radius:16px;padding:14px}
  h2{font-size:15px;margin:2px 4px 10px}h2 span{display:block;font-weight:400;color:#6a6c7a;font-size:12px}
  .chat{background:#c9d8c3;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px}
  .row{display:flex;flex-direction:column;align-items:flex-start;max-width:92%}.bubble{background:#fff;border-radius:14px 14px 14px 4px;padding:8px 11px 6px;box-shadow:0 1px 1px rgba(0,0,0,.08)}
  .text{white-space:normal;word-break:break-word}.text a{color:#2f80c9}.time{text-align:right;color:#8a8c99;font-size:11px;margin-top:2px}
  .file{display:flex;gap:10px;align-items:center;margin-bottom:4px}.icon{width:42px;height:42px;border-radius:50%;background:#2f80c9;color:#fff;font-weight:700;font-size:12px;display:flex;align-items:center;justify-content:center}
  .fname{font-weight:600}.meta{color:#6a6c7a;font-size:12px}.btns{display:flex;gap:6px;margin-top:4px;width:100%}.btn{flex:1;text-align:center;background:rgba(255,255,255,.55);border-radius:10px;padding:7px 10px;font-weight:600;color:#1b4f7c}
  </style><header><h1>Фейковый Telegram Bot API (локальная проверка)</h1><p>Все вызовы бота WeSetup к TELEGRAM_API_ROOT=http://127.0.0.1:${PORT}: ${records.length} запрос(ов), сырые данные — telegram-requests.jsonl</p></header><main>${sections || "<p>Запросов пока нет</p>"}</main></html>`;
}

http
  .createServer((req, res) => {
    if (req.method === "GET" && req.url === "/log") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(page());
      return;
    }
    const match = /^\/bot([^/]+)\/(\w+)/.exec(req.url || "");
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const buffer = Buffer.concat(chunks);
      const type = req.headers["content-type"] || "";
      let payload = {};
      let files = [];
      if (type.startsWith("multipart/form-data")) {
        const parsed = parseMultipart(buffer, /boundary=([^;]+)/.exec(type)[1].replace(/"/g, ""));
        payload = parsed.fields;
        files = parsed.files;
      } else if (buffer.length) {
        try {
          payload = JSON.parse(buffer.toString("utf8"));
        } catch {
          payload = { raw: buffer.toString("utf8") };
        }
      }
      const method = match ? match[2] : "unknown";
      const record = { at: new Date().toISOString(), method, token: match ? (match[1] === "test" ? "test" : "other") : null, payload, files };
      records.push(record);
      fs.appendFileSync(LOG, JSON.stringify(record) + "\n");
      console.log(record.at, method, payload.chat_id ?? "", files.map((file) => `${file.filename} ${file.bytes}B`).join(" "));
      const chat = { id: Number(payload.chat_id) || payload.chat_id, type: "private" };
      const date = Math.floor(Date.now() / 1000);
      let result = true;
      if (method === "getMe") result = { id: 1, is_bot: true, first_name: "WeSetup", username: "wesetup_test_bot" };
      else if (method === "sendMessage") result = { message_id: ++messageId, date, chat, text: payload.text };
      else if (method === "sendDocument") result = { message_id: ++messageId, date, chat, document: { file_id: "doc" + messageId, file_unique_id: "u" + messageId, file_name: files[0]?.filename } };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, result }));
    });
  })
  .listen(PORT, "127.0.0.1", () => console.log("fake telegram on", PORT));
