import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { config } from "./config";
import { logger } from "./lib/logger";
import { type AccessClaims, verifyAccessToken } from "./services/tokens";

// WebSocket layer (socket.io). Private rooms are joined automatically from the access token;
// public rooms (departure boards, live trip status, parcel tracking) can be subscribed to freely.

let io: Server | null = null;

export const rooms = {
  account: (id: string) => `account:${id}`,
  company: (id: string) => `company:${id}`,
  station: (id: string) => `station:${id}`,
  admin: () => "admin",
  board: (stationId: string) => `board:${stationId}`,
  trip: (tripId: string) => `trip:${tripId}`,
  parcel: (code: string) => `parcel:${code}`,
};

const PUBLIC_ROOM = /^(board:[\w-]{1,64}|trip:[\w-]{1,64}|parcel:FP-[0-9A-Z]{8})$/;

export function initRealtime(server: HttpServer): Server {
  io = new Server(server, {
    cors: { origin: config.corsOrigins, credentials: true },
    path: "/socket.io",
    serveClient: false,
  });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (token) {
      const claims = await verifyAccessToken(token);
      if (claims) socket.data.claims = claims;
    }
    next();
  });

  io.on("connection", (socket: Socket) => {
    const claims = socket.data.claims as AccessClaims | undefined;
    if (claims) {
      socket.join(rooms.account(claims.sub));
      if (claims.cid) socket.join(rooms.company(claims.cid));
      if (claims.sid) socket.join(rooms.station(claims.sid));
      if (claims.typ === "admin") socket.join(rooms.admin());
    }
    socket.on("subscribe", (room: unknown) => {
      if (typeof room === "string" && PUBLIC_ROOM.test(room)) socket.join(room);
    });
    socket.on("unsubscribe", (room: unknown) => {
      if (typeof room === "string") socket.leave(room);
    });
  });

  logger.info("Realtime (socket.io) ready");
  return io;
}

export function emit(room: string | string[], event: string, payload: unknown): void {
  if (!io) return;
  io.to(room).emit(event, payload);
}

export async function closeRealtime(): Promise<void> {
  if (io) {
    await io.close();
    io = null;
  }
}
