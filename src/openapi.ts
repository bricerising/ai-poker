type OpenApiSpec = {
  openapi: string;
  info: {
    title: string;
    version: string;
    description: string;
  };
  servers: Array<{ url: string }>;
  paths: Record<string, Record<string, unknown>>;
  components?: Record<string, unknown>;
  security?: Array<Record<string, unknown>>;
};

type Schema = {
  type: string;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  nullable?: boolean;
};

const JSON_CONTENT = { "application/json": { schema: { type: "object" } } };

function objectSchema(properties: Record<string, Schema>, required?: string[]): Schema {
  return { type: "object", properties, required };
}

function arraySchema(items: Schema): Schema {
  return { type: "array", items };
}

export function buildOpenApiSpec(baseUrl: string): OpenApiSpec {
  const gameIdParam = {
    name: "gameId",
    in: "path",
    required: true,
    schema: { type: "integer" },
  };

  const errorResponse = {
    description: "Error response",
    content: {
      "application/json": {
        schema: objectSchema(
          {
            ok: { type: "boolean" },
            error: { type: "string" },
          },
          ["ok", "error"]
        ),
      },
    },
  };

  const gameSchema = objectSchema(
    {
      players: arraySchema(
        objectSchema(
          {
            id: { type: "integer" },
            name: { type: "string" },
            seat: { type: "integer" },
            cards: { ...arraySchema({ type: "string" }), nullable: true },
            chips: { type: "integer" },
            currentBet: { type: "integer" },
            status: { type: "string" },
          },
          ["id", "name", "seat", "chips", "currentBet", "status"]
        )
      ),
      deckCount: { type: "integer" },
      community: arraySchema({ type: "string" }),
      stage: { type: "string" },
      currentTurnSeat: { type: "integer", nullable: true },
      dealerSeat: { type: "integer", nullable: true },
      smallBlindSeat: { type: "integer", nullable: true },
      bigBlindSeat: { type: "integer", nullable: true },
      pot: { type: "integer" },
      currentBet: { type: "integer" },
      minRaise: { type: "integer" },
      lastAggressorSeat: { type: "integer", nullable: true },
      lastWinners: arraySchema({ type: "integer" }),
      handId: { type: "integer" },
      isCreator: { type: "boolean" },
    },
    [
      "players",
      "deckCount",
      "community",
      "stage",
      "currentTurnSeat",
      "dealerSeat",
      "smallBlindSeat",
      "bigBlindSeat",
      "pot",
      "currentBet",
      "minRaise",
      "lastAggressorSeat",
      "lastWinners",
      "handId",
      "isCreator",
    ]
  );

  return {
    openapi: "3.0.3",
    info: {
      title: "AI Poker Engine API",
      version: "1.0.0",
      description: "HTTP API for managing Texas Hold'em games.",
    },
    servers: [{ url: baseUrl }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
        },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: {
      "/health": {
        get: {
          summary: "Health check",
          security: [],
          responses: {
            "200": {
              description: "OK",
              content: {
                "application/json": {
                  schema: objectSchema({ ok: { type: "boolean" } }, ["ok"]),
                },
              },
            },
          },
        },
      },
      "/openapi.json": {
        get: {
          summary: "OpenAPI specification",
          security: [],
          responses: {
            "200": {
              description: "OpenAPI JSON",
              content: JSON_CONTENT,
            },
          },
        },
      },
      "/games": {
        get: {
          summary: "List games",
          responses: {
            "200": {
              description: "Games list",
              content: {
                "application/json": {
                  schema: objectSchema(
                    {
                      ok: { type: "boolean" },
                      games: arraySchema(
                        objectSchema(
                          {
                            id: { type: "integer" },
                            createdAt: { type: "string" },
                            createdBy: { type: "string", nullable: true },
                            smallBlind: { type: "integer" },
                            bigBlind: { type: "integer" },
                            ante: { type: "integer" },
                            startingStack: { type: "integer" },
                          },
                          ["id", "createdAt", "createdBy", "smallBlind", "bigBlind", "ante", "startingStack"]
                        )
                      ),
                    },
                    ["ok", "games"]
                  ),
                },
              },
            },
            "500": errorResponse,
          },
        },
        post: {
          summary: "Create a new game",
          responses: {
            "201": {
              description: "Game created",
              content: {
                "application/json": {
                  schema: objectSchema(
                    {
                      ok: { type: "boolean" },
                      gameId: { type: "integer" },
                    },
                    ["ok", "gameId"]
                  ),
                },
              },
            },
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}": {
        get: {
          summary: "Get game state",
          parameters: [gameIdParam],
          responses: {
            "200": {
              description: "Game state",
              content: {
                "application/json": {
                  schema: objectSchema(
                    {
                      ok: { type: "boolean" },
                      game: gameSchema,
                    },
                    ["ok", "game"]
                  ),
                },
              },
            },
            "400": errorResponse,
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}/players": {
        post: {
          summary: "Add a player to a game",
          parameters: [gameIdParam],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: objectSchema(
                  {
                    name: { type: "string" },
                    seat: { type: "integer" },
                  },
                  ["name"]
                ),
              },
            },
          },
          responses: {
            "201": {
              description: "Player added",
              content: {
                "application/json": {
                  schema: objectSchema(
                    {
                      ok: { type: "boolean" },
                      playerId: { type: "integer" },
                    },
                    ["ok", "playerId"]
                  ),
                },
              },
            },
            "400": errorResponse,
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}/players/me": {
        post: {
          summary: "Join a game as the authenticated user",
          parameters: [gameIdParam],
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: objectSchema(
                  {
                    name: { type: "string" },
                    seat: { type: "integer" },
                  },
                  []
                ),
              },
            },
          },
          responses: {
            "201": {
              description: "Player joined",
              content: {
                "application/json": {
                  schema: objectSchema(
                    {
                      ok: { type: "boolean" },
                      playerId: { type: "integer" },
                    },
                    ["ok", "playerId"]
                  ),
                },
              },
            },
            "400": errorResponse,
            "401": errorResponse,
            "500": errorResponse,
          },
        },
        get: {
          summary: "Get the current player's seat",
          parameters: [gameIdParam],
          responses: {
            "200": {
              description: "Player seat",
              content: {
                "application/json": {
                  schema: objectSchema(
                    {
                      ok: { type: "boolean" },
                      player: objectSchema(
                        {
                          id: { type: "integer" },
                          name: { type: "string" },
                          seat: { type: "integer" },
                        },
                        ["id", "name", "seat"]
                      ),
                    },
                    ["ok", "player"]
                  ),
                },
              },
            },
            "401": errorResponse,
            "404": errorResponse,
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}/start": {
        post: {
          summary: "Start a game and assign the initial dealer",
          parameters: [gameIdParam],
          responses: {
            "200": {
              description: "Game started",
              content: JSON_CONTENT,
            },
            "400": errorResponse,
            "401": errorResponse,
            "403": errorResponse,
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}/stream": {
        get: {
          summary: "Server-sent events stream for game updates",
          parameters: [
            gameIdParam,
            {
              name: "token",
              in: "query",
              required: false,
              schema: { type: "string" },
            },
          ],
          responses: {
            "200": {
              description: "Event stream",
            },
            "401": errorResponse,
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}/players/{playerId}/action": {
        post: {
          summary: "Record a player action (turn-based)",
          parameters: [
            gameIdParam,
            {
              name: "playerId",
              in: "path",
              required: true,
              schema: { type: "integer" },
            },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: objectSchema(
                  {
                    action: { type: "string" },
                    amount: { type: "integer" },
                  },
                  ["action"]
                ),
              },
            },
          },
          responses: {
            "200": { description: "Action recorded", content: JSON_CONTENT },
            "400": errorResponse,
            "401": errorResponse,
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}/deal": {
        post: {
          summary: "Deal player hands",
          parameters: [gameIdParam],
          responses: {
            "200": {
              description: "Hands dealt",
              content: JSON_CONTENT,
            },
            "400": errorResponse,
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}/flop": {
        post: {
          summary: "Deal the flop",
          parameters: [gameIdParam],
          responses: {
            "200": { description: "Flop dealt", content: JSON_CONTENT },
            "400": errorResponse,
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}/turn": {
        post: {
          summary: "Deal the turn",
          parameters: [gameIdParam],
          responses: {
            "200": { description: "Turn dealt", content: JSON_CONTENT },
            "400": errorResponse,
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}/river": {
        post: {
          summary: "Deal the river",
          parameters: [gameIdParam],
          responses: {
            "200": { description: "River dealt", content: JSON_CONTENT },
            "400": errorResponse,
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}/showdown": {
        post: {
          summary: "Advance to showdown",
          parameters: [gameIdParam],
          responses: {
            "200": { description: "Showdown reached", content: JSON_CONTENT },
            "400": errorResponse,
            "500": errorResponse,
          },
        },
      },
      "/games/{gameId}/reset": {
        post: {
          summary: "Reset hand state",
          parameters: [gameIdParam],
          responses: {
            "200": { description: "Hand reset", content: JSON_CONTENT },
            "400": errorResponse,
            "500": errorResponse,
          },
        },
      },
    },
  };
}
