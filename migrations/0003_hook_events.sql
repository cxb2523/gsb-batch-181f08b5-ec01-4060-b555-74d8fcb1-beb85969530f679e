CREATE TABLE hook_events (
	source TEXT NOT NULL,
	id TEXT NOT NULL,
	payload TEXT NOT NULL,
	received_at TEXT NOT NULL,
	attempts INTEGER NOT NULL DEFAULT 1,
	processed_at TEXT,
	PRIMARY KEY (source, id)
);
