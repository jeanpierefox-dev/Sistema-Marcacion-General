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

  app.get("/api/sync/score/:code", (req, res) => {
    const code = String(req.params.code || "").replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase();
    if (!code || !syncRooms.score[code]) {
      return res.status(404).json({ error: "Sync code not found" });
    }
    res.json(syncRooms.score[code]);
  });

  app.post("/api/sync/score/:code", (req, res) => {
    const code = String(req.params.code || "").replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase();
    if (!code) return res.status(400).json({ error: "Invalid code" });
    syncRooms.score[code] = req.body;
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

  app.post("/api/sync/roulette/:code", (req, res) => {
    const code = String(req.params.code || "").replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase();
    if (!code) return res.status(400).json({ error: "Invalid code" });
    syncRooms.roulette[code] = req.body;
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ type: 'SYNC_ROULETTE', code, data: req.body }));
      }
    });
    res.json({ ok: true, code });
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
