-- TrueDraft CAD production schema (orders, licenses, projects, AI trace logs, funnel analytics, refunds)

CREATE TABLE IF NOT EXISTS orders (
	id TEXT PRIMARY KEY,
	tier TEXT NOT NULL CHECK (tier IN ('single', 'pro', 'studio')),
	amount_cents INTEGER NOT NULL,
	currency TEXT NOT NULL DEFAULT 'usd',
	status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'refunded', 'expired')),
	stripe_session_id TEXT UNIQUE,
	stripe_payment_intent TEXT,
	customer_email TEXT,
	license_key TEXT,
	project_id TEXT,
	utm_source TEXT,
	utm_medium TEXT,
	utm_campaign TEXT,
	utm_term TEXT,
	gclid TEXT,
	landing_path TEXT,
	created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	paid_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_orders_email ON orders (customer_email);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status, created_at);

CREATE TABLE IF NOT EXISTS licenses (
	id TEXT PRIMARY KEY,
	email TEXT NOT NULL,
	tier TEXT NOT NULL CHECK (tier IN ('single', 'pro', 'studio')),
	status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
	order_id TEXT NOT NULL,
	allowed_project_id TEXT,
	ai_traces_limit INTEGER NOT NULL DEFAULT 5,
	ai_traces_used INTEGER NOT NULL DEFAULT 0,
	firm_name TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_licenses_email ON licenses (email);
CREATE INDEX IF NOT EXISTS idx_licenses_order ON licenses (order_id);

CREATE TABLE IF NOT EXISTS saved_projects (
	id TEXT PRIMARY KEY,
	owner_email TEXT,
	license_key TEXT,
	name TEXT NOT NULL,
	plan_json TEXT NOT NULL,
	updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_saved_projects_owner ON saved_projects (owner_email, updated_at);
CREATE INDEX IF NOT EXISTS idx_saved_projects_license ON saved_projects (license_key, updated_at);

CREATE TABLE IF NOT EXISTS ai_trace_logs (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	client_hash TEXT NOT NULL,
	license_key TEXT,
	status TEXT NOT NULL,
	wall_count INTEGER NOT NULL DEFAULT 0,
	model_used TEXT,
	created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_ai_trace_client ON ai_trace_logs (client_hash, created_at);

CREATE TABLE IF NOT EXISTS funnel_events (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	session_id TEXT NOT NULL,
	event_name TEXT NOT NULL,
	tier TEXT,
	value_cents INTEGER,
	utm_source TEXT,
	utm_campaign TEXT,
	utm_term TEXT,
	gclid TEXT,
	path TEXT,
	meta_json TEXT,
	created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_funnel_event_name ON funnel_events (event_name, created_at);
CREATE INDEX IF NOT EXISTS idx_funnel_session ON funnel_events (session_id);

CREATE TABLE IF NOT EXISTS refund_requests (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	email TEXT NOT NULL,
	license_key TEXT,
	order_id TEXT,
	reason TEXT,
	status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'refunded', 'resolved')),
	created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
