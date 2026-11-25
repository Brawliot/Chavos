-- Jugadores: identidad sencilla por token (sin cuentas todavía). Un jugador está en una partida.
CREATE TABLE players (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token uuid NOT NULL UNIQUE,
  name text NOT NULL,
  game_id uuid,
  nation_id text,
  ready boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario text NOT NULL,
  -- Modo, velocidad o ticks por turno y plazo, maxTick y semilla.
  config jsonb NOT NULL,
  -- Estado completo. `json` y no `jsonb`: jsonb reordena las claves de los objetos, y el motor
  -- recorre naciones, provincias y ejércitos en el orden de sus claves (el resultado depende de él).
  state json NOT NULL,
  -- Personalidad y memoria de cada nación que lleva un bot.
  bots jsonb NOT NULL DEFAULT '{}',
  tick integer NOT NULL DEFAULT 0,
  last_advance_at timestamptz,
  turn_deadline timestamptz,
  status text NOT NULL DEFAULT 'lobby' CHECK (status IN ('lobby', 'running', 'finished')),
  creator_id uuid NOT NULL REFERENCES players (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE players ADD FOREIGN KEY (game_id) REFERENCES games (id) ON DELETE SET NULL;
CREATE UNIQUE INDEX players_game_nation ON players (game_id, nation_id) WHERE nation_id IS NOT NULL;
CREATE INDEX games_status ON games (status);

-- Registro completo de órdenes (también las rechazadas): sirve para reproducir una partida.
CREATE TABLE orders (
  id bigserial PRIMARY KEY,
  game_id uuid NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  player_id uuid NOT NULL REFERENCES players (id),
  nation_id text NOT NULL,
  -- Tick de la partida al recibirla; se aplica antes del tick siguiente.
  tick integer NOT NULL,
  order_data jsonb NOT NULL,
  -- Resultado de validateOrder al recibirla: { ok } o { ok: false, reason }.
  validation jsonb NOT NULL,
  -- Tick de la partida en el que se aplicó (null: pendiente o rechazada).
  applied_tick integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_pending ON orders (game_id, id) WHERE applied_tick IS NULL;

-- Chat diplomático. to_nation null: para todos.
CREATE TABLE messages (
  id bigserial PRIMARY KEY,
  game_id uuid NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  from_nation text NOT NULL,
  to_nation text,
  text text NOT NULL,
  tick integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_game ON messages (game_id, id);
