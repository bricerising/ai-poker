import Database from "better-sqlite3";

export type DbRow = Record<string, unknown>;

export class PokerDb {
  private db: Database.Database;

  constructor(filePath: string) {
    this.db = new Database(filePath);
  }

  async initSchema(): Promise<void> {
    await this.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        created_by TEXT,
        small_blind INTEGER NOT NULL DEFAULT 1,
        big_blind INTEGER NOT NULL DEFAULT 2,
        ante INTEGER NOT NULL DEFAULT 0,
        starting_stack INTEGER NOT NULL DEFAULT 1000
      );
      CREATE TABLE IF NOT EXISTS players (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        seat INTEGER NOT NULL,
        auth_subject TEXT,
        chips INTEGER NOT NULL DEFAULT 1000,
        UNIQUE(game_id, seat),
        FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS hands (
        player_id INTEGER PRIMARY KEY,
        cards TEXT NOT NULL,
        FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS deck (
        game_id INTEGER PRIMARY KEY,
        cards TEXT NOT NULL,
        FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS community (
        game_id INTEGER PRIMARY KEY,
        cards TEXT NOT NULL,
        FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS game_state (
        game_id INTEGER PRIMARY KEY,
        stage TEXT NOT NULL,
        pot INTEGER NOT NULL DEFAULT 0,
        current_bet INTEGER NOT NULL DEFAULT 0,
        min_raise INTEGER NOT NULL DEFAULT 0,
        last_aggressor_seat INTEGER,
        last_winners TEXT NOT NULL DEFAULT '[]',
        FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS turn_state (
        game_id INTEGER PRIMARY KEY,
        current_seat INTEGER,
        dealer_seat INTEGER,
        small_blind_seat INTEGER,
        big_blind_seat INTEGER,
        hand_id INTEGER,
        FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS player_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id INTEGER NOT NULL,
        player_id INTEGER NOT NULL,
        action TEXT NOT NULL,
        amount INTEGER NOT NULL DEFAULT 0,
        stage TEXT NOT NULL,
        hand_id INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
        FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
      );
    `);
    await this.tryExec("ALTER TABLE players ADD COLUMN auth_subject TEXT");
    await this.tryExec("ALTER TABLE players ADD COLUMN chips INTEGER NOT NULL DEFAULT 1000");
    await this.tryExec("ALTER TABLE games ADD COLUMN created_by TEXT");
    await this.tryExec("ALTER TABLE games ADD COLUMN small_blind INTEGER NOT NULL DEFAULT 1");
    await this.tryExec("ALTER TABLE games ADD COLUMN big_blind INTEGER NOT NULL DEFAULT 2");
    await this.tryExec("ALTER TABLE games ADD COLUMN ante INTEGER NOT NULL DEFAULT 0");
    await this.tryExec("ALTER TABLE games ADD COLUMN starting_stack INTEGER NOT NULL DEFAULT 1000");
    await this.tryExec("ALTER TABLE turn_state ADD COLUMN dealer_seat INTEGER");
    await this.tryExec("ALTER TABLE turn_state ADD COLUMN small_blind_seat INTEGER");
    await this.tryExec("ALTER TABLE turn_state ADD COLUMN big_blind_seat INTEGER");
    await this.tryExec("ALTER TABLE turn_state ADD COLUMN hand_id INTEGER");
    await this.tryExec("ALTER TABLE player_actions ADD COLUMN stage TEXT");
    await this.tryExec("ALTER TABLE player_actions ADD COLUMN hand_id INTEGER");
    await this.tryExec("ALTER TABLE player_actions ADD COLUMN amount INTEGER NOT NULL DEFAULT 0");
    await this.tryExec("ALTER TABLE game_state ADD COLUMN pot INTEGER NOT NULL DEFAULT 0");
    await this.tryExec("ALTER TABLE game_state ADD COLUMN current_bet INTEGER NOT NULL DEFAULT 0");
    await this.tryExec("ALTER TABLE game_state ADD COLUMN min_raise INTEGER NOT NULL DEFAULT 0");
    await this.tryExec("ALTER TABLE game_state ADD COLUMN last_aggressor_seat INTEGER");
    await this.tryExec("ALTER TABLE game_state ADD COLUMN last_winners TEXT NOT NULL DEFAULT '[]'");
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async tryExec(sql: string): Promise<void> {
    try {
      this.db.exec(sql);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (message.includes("duplicate column name")) {
        return;
      }
      throw err;
    }
  }

  async run(sql: string, params: unknown[] = []): Promise<{ lastID: number }> {
    const stmt = this.db.prepare(sql);
    const result = stmt.run(params);
    return { lastID: Number(result.lastInsertRowid) };
  }

  async get<T extends DbRow>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const stmt = this.db.prepare(sql);
    return stmt.get(params) as T | undefined;
  }

  async all<T extends DbRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    return stmt.all(params) as T[];
  }
}
