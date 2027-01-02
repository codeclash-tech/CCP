import mongoose from "mongoose";
import { WebSocket, WebSocketServer } from "ws";
import config from "../config/env.js";
import User from "../models/User.js";
import { verifyAccessToken } from "./tokenService.js";
import { getBattleRoomLeaderboard } from "./battleRoomLeaderboardService.js";

const SOCKET_PATH = "/api/battle-rooms/leaderboard-live";
const SNAPSHOT_INTERVAL_MS = 2000;
const AUTH_TIMEOUT_MS = 5000;

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (origin === "codeclash://app") return true;
  const allowedOrigins = new Set([config.CLIENT_URL]);
  if (config.NODE_ENV !== "production") {
    allowedOrigins.add("http://localhost:5173");
    allowedOrigins.add("http://127.0.0.1:5173");
  }
  try {
    const originUrl = new URL(origin);
    return [...allowedOrigins].some((allowed) => {
      try {
        return new URL(allowed).origin === originUrl.origin;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

function sendJson(socket, payload) {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

export function attachBattleRoomLeaderboardSocket(server) {
  const webSocketServer = new WebSocketServer({
    noServer: true,
    maxPayload: 4096,
    perMessageDeflate: false,
  });
  const rooms = new Map();
  let closed = false;

  const sendSnapshot = async (roomCode, channel) => {
    if (channel.loading || channel.clients.size === 0) return;
    channel.loading = true;
    try {
      const clientsByRole = new Map();
      for (const client of channel.clients) {
        const role = client.isCreator ? "creator" : "participant";
        const clients = clientsByRole.get(role) || [];
        clients.push(client);
        clientsByRole.set(role, clients);
      }

      const snapshots = await Promise.all(
        [...clientsByRole.entries()].map(async ([role, clients]) => {
          try {
            const data = await getBattleRoomLeaderboard(
              roomCode,
              clients[0].userId,
            );
            return { role, clients, data };
          } catch (error) {
            console.error(
              `[BattleRoomLeaderboardSocket] ${role} snapshot failed:`,
              error.message,
            );
            for (const client of clients) {
              sendJson(client, {
                type: "error",
                message: "The live leaderboard could not be refreshed.",
              });
            }
            return null;
          }
        }),
      );

      for (const snapshot of snapshots) {
        if (!snapshot) continue;
        const { clients, data } = snapshot;
        for (const client of clients) {
          sendJson(client, {
            type: "leaderboard",
            data: {
              ...data,
              leaderboard: data.leaderboard.map((row) => ({
                ...row,
                isCurrentUser: String(row.userId) === String(client.userId),
              })),
            },
          });
        }
      }
    } catch (error) {
      console.error("[BattleRoomLeaderboardSocket] Snapshot failed:", error.message);
      for (const client of channel.clients) {
        sendJson(client, {
          type: "error",
          message: "The live leaderboard could not be refreshed.",
        });
      }
    } finally {
      channel.loading = false;
    }
  };

  const removeClient = (client) => {
    clearTimeout(client.authTimer);
    clearTimeout(client.expiryTimer);
    if (!client.roomCode) return;
    const channel = rooms.get(client.roomCode);
    if (!channel) return;
    channel.clients.delete(client);
    if (channel.clients.size === 0) {
      clearInterval(channel.interval);
      rooms.delete(client.roomCode);
    }
  };

  server.on("upgrade", (request, socket, head) => {
    let requestUrl;
    try {
      requestUrl = new URL(request.url, "http://localhost");
    } catch {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    if (requestUrl.pathname !== SOCKET_PATH) {
      socket.destroy();
      return;
    }
    if (!isAllowedOrigin(request.headers.origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    webSocketServer.handleUpgrade(request, socket, head, (client) => {
      webSocketServer.emit("connection", client, request);
    });
  });

  webSocketServer.on("connection", (client) => {
    client.authTimer = setTimeout(() => client.close(1008, "Authentication required"), AUTH_TIMEOUT_MS);
    client.on("message", async (message) => {
      if (client.roomCode || client.authenticating) {
        client.close(1008, "Only one authentication message is allowed");
        return;
      }
      let payload;
      try {
        payload = JSON.parse(message.toString());
      } catch {
        client.close(1008, "Invalid authentication message");
        return;
      }
      if (
        payload?.type !== "authenticate" ||
        typeof payload.token !== "string" ||
        typeof payload.roomCode !== "string" ||
        !/^[A-Z0-9]{6}$/i.test(payload.roomCode)
      ) {
        client.close(1008, "Invalid authentication message");
        return;
      }

      client.authenticating = true;
      try {
        const token = verifyAccessToken(payload.token);
        const userId = token.userId;
        if (!mongoose.Types.ObjectId.isValid(userId)) {
          client.close(1008, "Invalid account");
          return;
        }
        const user = await User.findOne({
          _id: userId,
          isActive: true,
          isVerified: true,
        }).select("_id");
        if (!user) {
          client.close(1008, "Active verified account required");
          return;
        }
        const data = await getBattleRoomLeaderboard(payload.roomCode, userId);
        if (client.readyState !== WebSocket.OPEN) return;
        client.userId = String(userId);
        client.isCreator = data.isCreator;
        client.roomCode = payload.roomCode.toUpperCase();
        clearTimeout(client.authTimer);
        if (Number.isFinite(token.exp)) {
          client.expiryTimer = setTimeout(
            () => client.close(1008, "Authentication expired"),
            Math.max(0, token.exp * 1000 - Date.now()),
          );
        }

        let channel = rooms.get(client.roomCode);
        if (!channel) {
          channel = { clients: new Set(), interval: null, loading: false };
          rooms.set(client.roomCode, channel);
          channel.interval = setInterval(
            () => sendSnapshot(client.roomCode, channel),
            SNAPSHOT_INTERVAL_MS,
          );
        }
        channel.clients.add(client);
        sendSnapshot(client.roomCode, channel);
      } catch (error) {
        sendJson(client, {
          type: "error",
          message: error.status ? error.message : "Could not authenticate live leaderboard access.",
        });
        client.close(1008, "Not authorized");
      }
    });
    client.on("close", () => removeClient(client));
    client.on("error", (error) => {
      console.warn("[BattleRoomLeaderboardSocket] Client connection error:", error.message);
      removeClient(client);
    });
  });

  const close = () => {
    if (closed) return;
    closed = true;
    for (const channel of rooms.values()) clearInterval(channel.interval);
    rooms.clear();
    for (const client of webSocketServer.clients) client.close(1001, "Server shutting down");
    webSocketServer.close();
  };
  server.on("close", close);
  return close;
}
