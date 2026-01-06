import http from "node:http";
import { PokerGameService } from "../poker";
import { GameRepository } from "../repository";
import { isGameCreator, maskCardsForSubject } from "./auth-helpers";
import { JsonObject } from "./types";

type StreamClient = {
  res: http.ServerResponse;
  subject: string | null;
};

export class StreamManager {
  private clients = new Map<number, Set<StreamClient>>();

  handleStreamRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    gameId: number,
    subject: string | null,
    service: PokerGameService,
    repository: GameRepository
  ): void {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });

    const client = { res, subject };
    const clients = this.clients.get(gameId) ?? new Set();
    clients.add(client);
    this.clients.set(gameId, clients);

    void this.sendInitialState(gameId, client, service, repository);

    req.on("close", () => {
      const existing = this.clients.get(gameId);
      if (!existing) {
        return;
      }
      existing.delete(client);
      if (existing.size === 0) {
        this.clients.delete(gameId);
      }
    });
  }

  async publishGameUpdate(
    gameId: number,
    service: PokerGameService,
    repository: GameRepository
  ): Promise<void> {
    const clients = this.clients.get(gameId);
    if (!clients || clients.size === 0) {
      return;
    }
    const game = await service.showGame(gameId);
    await Promise.all(
      Array.from(clients).map(async (client) => {
        const masked = await maskCardsForSubject(repository, gameId, client.subject, game);
        const isCreator = await isGameCreator(
          repository,
          gameId,
          client.subject ? { sub: client.subject } : null
        );
        sendSse(client.res, "game", { game: { ...masked, isCreator } });
      })
    );
  }

  private async sendInitialState(
    gameId: number,
    client: StreamClient,
    service: PokerGameService,
    repository: GameRepository
  ): Promise<void> {
    const game = await service.showGame(gameId);
    const masked = await maskCardsForSubject(repository, gameId, client.subject, game);
    const isCreator = await isGameCreator(
      repository,
      gameId,
      client.subject ? { sub: client.subject } : null
    );
    sendSse(client.res, "game", { game: { ...masked, isCreator } });
  }
}

function sendSse(res: http.ServerResponse, event: string, payload: JsonObject): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}
