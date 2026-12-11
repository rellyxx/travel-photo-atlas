CREATE TABLE IF NOT EXISTS photos (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  request_key TEXT NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL,
  created INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','ready')),
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  has_thumb INTEGER NOT NULL CHECK (has_thumb IN (0,1)),
  title TEXT NOT NULL,
  taken TEXT NOT NULL,
  place_name TEXT NOT NULL,
  country TEXT NOT NULL,
  region TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS photos_visible ON photos(state, seq DESC);
CREATE INDEX IF NOT EXISTS photos_created ON photos(created);
CREATE INDEX IF NOT EXISTS photos_pending ON photos(created) WHERE state = 'pending';
