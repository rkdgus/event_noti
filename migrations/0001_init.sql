CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL CHECK(source IN ('tourapi','admin','submission','news')),
  external_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','hidden')),
  title TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  weekdays TEXT,
  time_text TEXT,
  place_name TEXT,
  address TEXT,
  region TEXT,
  category TEXT,
  fee_text TEXT,
  description TEXT,
  image_url TEXT,
  link_url TEXT,
  submitter_contact TEXT,
  admin_edited INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT,
  source_removed INTEGER NOT NULL DEFAULT 0,
  news_item_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(source, external_id)
);
CREATE INDEX idx_events_status_end ON events(status, end_date);

CREATE TABLE news_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  rss_url TEXT NOT NULL UNIQUE,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fetched_at TEXT,
  last_error TEXT
);

CREATE TABLE news_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id INTEGER REFERENCES news_sources(id),
  url TEXT NOT NULL UNIQUE,
  title TEXT,
  published_at TEXT,
  state TEXT NOT NULL CHECK(state IN ('new','excluded','converted','failed')),
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO news_sources (name, rss_url) VALUES
  ('제주의소리', 'https://www.jejusori.net/rss/allArticle.xml'),
  ('한라일보', 'https://www.ihalla.com/rss/allArticle.xml'),
  ('제주일보', 'https://www.jejunews.com/rss/allArticle.xml'),
  ('헤드라인제주', 'https://www.headlinejeju.co.kr/rss/allArticle.xml'),
  ('제주투데이', 'https://www.jejutoday.com/rss/allArticle.xml'),
  ('미디어제주', 'https://www.mediajeju.com/rss/allArticle.xml'),
  ('제주도민일보', 'https://www.jejudomin.co.kr/rss/allArticle.xml');
