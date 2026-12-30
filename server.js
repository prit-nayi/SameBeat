const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const UPLOADS = path.join(__dirname, "uploads");
const MAX = 100 * 1024 * 1024; // 100 MB per file
fs.mkdirSync(UPLOADS, { recursive: true });

const TYPES = {
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

const rooms = new Map();
function room(code) {
  if (!rooms.has(code))
    rooms.set(code, {
      queue: [],
      current: null,
      playing: false,
      position: 0,
      at: Date.now(),
      clients: new Set(),
      chat: [],
    });
  return rooms.get(code);
}
const now = (r) =>
  r.playing ? r.position + (Date.now() - r.at) / 1000 : r.position;
function broadcast(r) {
  const msg = JSON.stringify({
    type: "state",
    queue: r.queue,
    current: r.current,
    playing: r.playing,
    position: now(r),
    sentAt: Date.now(),
    people: [...r.clients].map((c) => c.userName),
  });
  r.clients.forEach((c) => c.readyState === 1 && c.send(msg));
}
function select(r, id, playing) {
  r.current = id;
  r.position = 0;
  r.at = Date.now();
  r.playing = playing;
}
function step(r, dir) {
  const i = r.queue.findIndex((t) => t.id === r.current) + dir;
  if (r.queue[i]) select(r, r.queue[i].id, true);
  else {
    r.position = 0;
    r.at = Date.now();
    r.playing = false;
  }
}
function addTrack(r, track) {
  r.queue.push(track);
  if (!r.current) select(r, track.id, false);
  broadcast(r);
}

async function parseLink(url) {
  let u;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  let yt = null;
  if (host === "youtu.be") yt = u.pathname.slice(1);
  if (host === "youtube.com")
    yt =
      u.searchParams.get("v") ||
      (u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/) || [])[1];
  if (yt && /^[\w-]{11}$/.test(yt)) {
    const title = await oembed(
      "https://www.youtube.com/oembed?format=json&url=" +
        encodeURIComponent("https://youtu.be/" + yt),
    );
    return { kind: "youtube", src: yt, title: title || "YouTube video" };
  }
  const sp =
    host === "open.spotify.com" &&
    u.pathname.match(/\/(track|episode)\/([A-Za-z0-9]+)/);
  if (sp) {
    const title = await oembed(
      "https://open.spotify.com/oembed?url=" +
        encodeURIComponent(`https://open.spotify.com/${sp[1]}/${sp[2]}`),
    );
    return {
      kind: "spotify",
      src: `spotify:${sp[1]}:${sp[2]}`,
      title: title || "Spotify song",
    };
  }
  return null;
}
async function oembed(url) {
  try {
    return (
      await (await fetch(url, { signal: AbortSignal.timeout(4000) })).json()
    ).title;
  } catch {
    return null;
  }
}

function upload(req, res, q) {
  const r = rooms.get(q.get("room"));
  const name = (q.get("name") || "").slice(0, 150);
  const ext = path.extname(name).toLowerCase();
  if (!r || !TYPES[ext])
    return res
      .writeHead(400)
      .end("Use an mp3, m4a, aac, wav, ogg, flac, mp4 or webm file.");
  if (Number(req.headers["content-length"]) > MAX)
    return res.writeHead(413).end("File is over 100 MB.");
  const file = crypto.randomUUID() + ext;
  const full = path.join(UPLOADS, file);
  const out = fs.createWriteStream(full);
  let size = 0;
  req.on("data", (d) => {
    size += d.length;
    if (size > MAX) req.destroy();
  });
  req.on("aborted", () => {
    out.destroy();
    fs.rm(full, () => {});
  });
  req.pipe(out);
  out.on("finish", () => {
    addTrack(r, {
      id: crypto.randomUUID(),
      kind: "file",
      src: "/media/" + file,
      title: path.basename(name, ext),
      by: (q.get("by") || "Friend").slice(0, 20),
    });
    res.end("ok");
  });
}

function media(req, res, file) {
  const full = path.join(UPLOADS, path.basename(file));
  fs.stat(full, (err, st) => {
    if (err) return res.writeHead(404).end();
    const head = {
      "Content-Type": TYPES[path.extname(full)],
      "Accept-Ranges": "bytes",
    };
    const m = (req.headers.range || "").match(/bytes=(\d*)-(\d*)/);
    let start = 0,
      end = st.size - 1,
      code = 200;
    if (m && (m[1] || m[2])) {
      if (m[1]) {
        start = +m[1];
        if (m[2]) end = Math.min(+m[2], end);
      } else start = Math.max(0, st.size - +m[2]);
      if (start > end)
        return res
          .writeHead(416, { "Content-Range": `bytes */${st.size}` })
          .end();
      code = 206;
      head["Content-Range"] = `bytes ${start}-${end}/${st.size}`;
    }
    head["Content-Length"] = end - start + 1;
    res.writeHead(code, head);
    fs.createReadStream(full, { start, end }).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "POST" && url.pathname === "/upload")
    return upload(req, res, url.searchParams);
  if (url.pathname.startsWith("/media/"))
    return media(req, res, url.pathname.slice(7));
  if (url.pathname === "/") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
    return fs
      .createReadStream(path.join(__dirname, "public", "index.html"))
      .pipe(res);
  }
  res.writeHead(404).end();
});

new WebSocketServer({ server, maxPayload: 4096 }).on("connection", (ws) => {
  let r = null;
  ws.on("message", async (raw) => {
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m) return;
    if (m.type === "join" && !r) {
      const code = String(m.room || "")
        .toLowerCase()
        .slice(0, 30);
      if (!code) return;
      ws.userName = String(m.name || "Friend").slice(0, 20);
      r = room(code);
      r.clients.add(ws);
      ws.send(JSON.stringify({ type: "history", chat: r.chat }));
      return broadcast(r);
    }
    if (!r) return;
    if (m.type === "chat") {
      const text = String(m.text || "")
        .trim()
        .slice(0, 500);
      if (!text) return;
      const line = { type: "chat", name: ws.userName, text };
      r.chat.push(line);
      if (r.chat.length > 50) r.chat.shift();
      const out = JSON.stringify(line);
      return r.clients.forEach((c) => c.readyState === 1 && c.send(out));
    }
    if (m.type === "add") {
      const t = await parseLink(String(m.url || ""));
      if (!t)
        return ws.send(
          JSON.stringify({
            type: "error",
            text: "Paste a full YouTube video link or a Spotify song link (open.spotify.com/track/...).",
          }),
        );
      return addTrack(r, { ...t, id: crypto.randomUUID(), by: ws.userName });
    }
    if (m.type === "play" || m.type === "pause") {
      if (!r.current) return;
      r.position = now(r);
      r.at = Date.now();
      r.playing = m.type === "play";
    } else if (m.type === "seek") {
      r.position = Math.max(0, Number(m.position) || 0);
      r.at = Date.now();
    } else if (m.type === "select" && r.queue.some((t) => t.id === m.id))
      select(r, m.id, true);
    else if (m.type === "next") step(r, 1);
    else if (m.type === "prev") step(r, -1);
    else if (m.type === "ended" && m.id === r.current)
      step(r, 1); // both devices report it; only the first counts
    else if (m.type === "remove") {
      if (m.id === r.current) return;
      r.queue = r.queue.filter((t) => t.id !== m.id);
    } else return;
    broadcast(r);
  });
  ws.on("close", () => {
    if (r) {
      r.clients.delete(ws);
      broadcast(r);
    }
  });
});

server.listen(PORT, () => console.log(`Open http://localhost:${PORT}`));
