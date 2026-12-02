import express from "express";
import { createServer as createViteServer } from "vite";
import { WebSocketServer, WebSocket } from "ws";
import http from "http";
import path from "path";

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Create HTTP server
  const server = http.createServer(app);

  // WebSocket Server
  const wss = new WebSocketServer({ server });

  // In-memory state
  let state: any = {
    users: [],
    teams: [],
    tournaments: [],
    liveMatch: null,
  };

  wss.on('connection', (ws) => {
    console.log('Client connected');

    // Send initial state
    ws.send(JSON.stringify({ type: 'INIT', data: state }));

    ws.on('message', (message) => {
      try {
        const parsed = JSON.parse(message.toString());
        
        if (parsed.type === 'UPDATE') {
          const { path, data } = parsed;
          // Update state
          state[path] = data;
          
          // Broadcast to all other clients
          wss.clients.forEach((client) => {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify({ type: 'UPDATE', path, data }));
            }
          });
        } else if (parsed.type === 'SYNC_REQUEST') {
             ws.send(JSON.stringify({ type: 'INIT', data: state }));
        }
      } catch (e) {
        console.error('Error processing message', e);
      }
    });
  });

  // API routes FIRST
  app.use(express.json({ limit: "1mb" }));

  // CORS for cross-page / external sync consumers
  app.use("/api/sync", (_req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type");
    if (_req.method === "OPTIONS") {
      return res.sendStatus(204);
    }
    next();
  });

  const syncRooms: { score: Record<string, any>; roulette: Record<string, any> } = {
    score: {},
    roulette: {},
  };
  const sseClients: { score: Record<string, Set<express.Response>>; roulette: Record<string, Set<express.Response>> } = {
    score: {},
    roulette: {},
  };

  const broadcastSse = (kind: 'score' | 'roulette', code: string, payload: any) => {
    const clients = sseClients[kind][code];
    if (!clients) return;
    const msg = `data: ${JSON.stringify(payload)}\n\n`;
    clients.forEach((res) => {
      try {
        res.write(msg);
      } catch {
        clients.delete(res);
      }
    });
  };

  app.get("/api/sync/score/:code", (req, res) => {
    const code = String(req.params.code || "").replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase();
    if (!code || !syncRooms.score[code]) {
      return res.status(404).json({ error: "Sync code not found" });
    }
    res.json(syncRooms.score[code]);
  });

  app.get("/api/sync/score/:code/stream", (req, res) => {
    const code = String(req.params.code || "").replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase();
    if (!code) return res.status(400).end();
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    if (!sseClients.score[code]) sseClients.score[code] = new Set();
    sseClients.score[code].add(res);
    if (syncRooms.score[code]) {
      res.write(`data: ${JSON.stringify(syncRooms.score[code])}\n\n`);
    }
    const keepAlive = setInterval(() => {
      try { res.write(": ping\n\n"); } catch {}
    }, 20000);
    req.on("close", () => {
      clearInterval(keepAlive);
      sseClients.score[code]?.delete(res);
    });
  });

  app.post("/api/sync/score/:code", (req, res) => {
    const code = String(req.params.code || "").replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase();
    if (!code) return res.status(400).json({ error: "Invalid code" });
    syncRooms.score[code] = req.body;
    broadcastSse('score', code, req.body);
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ type: 'SYNC_SCORE', code, data: req.body }));
      }
    });
    res.json({ ok: true, code });
  });

  app.get("/api/sync/roulette/:code", (req, res) => {
    const code = String(req.params.code || "").replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase();
    if (!code || !syncRooms.roulette[code]) {
      return res.status(404).json({ error: "Roulette code not found" });
    }
    res.json(syncRooms.roulette[code]);
  });

  app.get("/api/sync/roulette/:code/stream", (req, res) => {
    const code = String(req.params.code || "").replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase();
    if (!code) return res.status(400).end();
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();
    if (!sseClients.roulette[code]) sseClients.roulette[code] = new Set();
    sseClients.roulette[code].add(res);
    if (syncRooms.roulette[code]) {
      res.write(`data: ${JSON.stringify(syncRooms.roulette[code])}\n\n`);
    }
    const keepAlive = setInterval(() => {
      try { res.write(": ping\n\n"); } catch {}
    }, 20000);
    req.on("close", () => {
      clearInterval(keepAlive);
      sseClients.roulette[code]?.delete(res);
    });
  });

  app.post("/api/sync/roulette/:code", (req, res) => {
    const code = String(req.params.code || "").replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase();
    if (!code) return res.status(400).json({ error: "Invalid code" });
    syncRooms.roulette[code] = req.body;
    broadcastSse('roulette', code, req.body);
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ type: 'SYNC_ROULETTE', code, data: req.body }));
      }
    });
    res.json({ ok: true, code });
  });

  app.get("/api/sync/fetch-external", async (req, res) => {
    const target = String(req.query.url || "").trim();
    if (!/^https?:\/\//i.test(target)) {
      return res.status(400).json({ error: "Invalid URL" });
    }
    try {
      const parsed = new URL(target);
      if (["localhost", "127.0.0.1", "0.0.0.0"].includes(parsed.hostname)) {
        return res.status(400).json({ error: "Disallowed host" });
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      const resp = await fetch(target, {
        signal: controller.signal,
        headers: {
          "Accept": "application/json, text/html, image/*, */*",
          "User-Agent": "Mozilla/5.0 (compatible; JSportSync/1.0)"
        }
      });
      clearTimeout(timeout);

      const contentType = (resp.headers.get("content-type") || "").toLowerCase();
      const xfo = (resp.headers.get("x-frame-options") || "").toLowerCase();
      const csp = (resp.headers.get("content-security-policy") || "").toLowerCase();
      const frameBlockedByXfo = xfo.includes("deny") || xfo.includes("sameorigin");
      const frameAncestorsMatch = csp.match(/frame-ancestors\s+([^;]+)/i);
      const frameBlockedByCsp = Boolean(
        frameAncestorsMatch &&
        (frameAncestorsMatch[1].includes("'none'") || frameAncestorsMatch[1].includes("'self'")) &&
        !frameAncestorsMatch[1].includes("*")
      );
      const frameAllowed = !(frameBlockedByXfo || frameBlockedByCsp);

      const resolveUrl = (rawUrl?: string | null) => {
        if (!rawUrl) return undefined;
        try {
          return new URL(rawUrl, target).toString();
        } catch {
          return undefined;
        }
      };

      const extractItemsList = (obj: any): string[] => {
        const arr = Array.isArray(obj)
          ? obj
          : Array.isArray(obj?.items) ? obj.items
          : Array.isArray(obj?.options) ? obj.options
          : Array.isArray(obj?.opciones) ? obj.opciones
          : Array.isArray(obj?.entries) ? obj.entries
          : Array.isArray(obj?.segments) ? obj.segments
          : Array.isArray(obj?.values) ? obj.values
          : [];
        return arr
          .map((x: any) => (typeof x === "string" ? x : x?.label || x?.name || x?.text || x?.title || String(x)))
          .map((s: string) => s.trim())
          .filter(Boolean);
      };

      if (contentType.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(parsed.pathname)) {
        return res.json({
          ok: resp.ok,
          kind: "image",
          frameAllowed: true,
          imageUrl: target,
          items: [],
        });
      }

      const text = await resp.text();
      try {
        const jsonData = JSON.parse(text);
        const extractedImage = resolveUrl(
          jsonData?.imageUrl || jsonData?.image || jsonData?.wheelImage || jsonData?.imagen || jsonData?.logo || jsonData?.photo
        );
        const rawWinner = jsonData?.winner ?? jsonData?.ganador ?? null;
        const rawSelected = jsonData?.selected ?? jsonData?.elegido ?? jsonData?.current ?? jsonData?.picked ?? jsonData?.result ?? jsonData?.resultado ?? rawWinner ?? null;
        const rawEliminated = jsonData?.eliminated ?? jsonData?.eliminados ?? jsonData?.discarded ?? jsonData?.removed;
        const eliminatedList = Array.isArray(rawEliminated)
          ? rawEliminated.map((x: any) => (typeof x === "string" ? x : x?.name || x?.label || String(x))).map((s: string) => s.trim()).filter(Boolean)
          : undefined;
        const statusStr = String(jsonData?.status || jsonData?.tipo || jsonData?.resultType || "").toLowerCase();
        const selectedStatus =
          (jsonData?.isEliminated || jsonData?.eliminatedNow || statusStr.includes("elimin"))
            ? "eliminado"
            : (rawWinner || jsonData?.isWinner || statusStr.includes("win") || statusStr.includes("ganador"))
              ? "ganador"
              : null;
        return res.json({
          ok: resp.ok,
          kind: "json",
          frameAllowed,
          data: jsonData,
          title: jsonData?.title || jsonData?.name || jsonData?.titulo,
          imageUrl: extractedImage,
          winner: rawWinner !== null && rawWinner !== undefined ? String(rawWinner) : null,
          selectedPerson: rawSelected !== null && rawSelected !== undefined ? String(rawSelected) : null,
          selectedStatus,
          eliminated: eliminatedList,
          isSpinning: Boolean(jsonData?.isSpinning || jsonData?.spinning || jsonData?.girando),
          items: extractItemsList(jsonData),
        });
      } catch {
        // Parse lightweight HTML metadata (title, og:image, twitter:image, first image)
        const titleMatch = text.match(/<title[^>]*>([^<]+)<\/title>/i);
        const ogImageMatch =
          text.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
          text.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
          text.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i) ||
          text.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i);
        const imgTagMatch = text.match(/<img[^>]+src=["']([^"']+)["']/i);
        const rawImage = ogImageMatch?.[1] || imgTagMatch?.[1];
        const imageUrl = resolveUrl(rawImage);

        const winnerMatch = text.match(/"(?:winner|ganador|result|selected|elegido)"\s*:\s*"([^"]+)"/i);
        return res.json({
          ok: resp.ok,
          kind: "html",
          frameAllowed,
          title: titleMatch?.[1]?.trim(),
          imageUrl,
          winner: winnerMatch?.[1]?.trim() || null,
          selectedPerson: winnerMatch?.[1]?.trim() || null,
          items: [],
          status: resp.status,
        });
      }
    } catch (e: any) {
      return res.status(502).json({ ok: false, kind: "error", error: e?.message || "Fetch error" });
    }
  });

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Serve static files in production
    app.use(express.static('dist'));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist', 'index.html'));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
