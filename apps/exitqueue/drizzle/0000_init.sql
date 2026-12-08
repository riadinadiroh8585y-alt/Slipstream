CREATE TABLE `accuracy_samples` (
	`trade_tx` text PRIMARY KEY NOT NULL,
	`pool` text NOT NULL,
	`mint` text NOT NULL,
	`dex` text NOT NULL,
	`at` text NOT NULL,
	`size_usd` real NOT NULL,
	`predicted_pct` real NOT NULL,
	`actual_pct` real NOT NULL
);
--> statement-breakpoint
CREATE INDEX `accuracy_at` ON `accuracy_samples` (`at`);--> statement-breakpoint
CREATE TABLE `auth_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`wallet` text NOT NULL,
	`message` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer
);
--> statement-breakpoint
CREATE TABLE `guard_events` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_id` text NOT NULL,
	`at` text NOT NULL,
	`wallet` text NOT NULL,
	`label` text,
	`sold_usd` real NOT NULL,
	`pnl_pct` real,
	`action` text NOT NULL,
	`trade_tx` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `guard_events_trade` ON `guard_events` (`plan_id`,`trade_tx`);--> statement-breakpoint
CREATE INDEX `guard_events_plan` ON `guard_events` (`plan_id`,`at`);--> statement-breakpoint
CREATE TABLE `job_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`ok` integer,
	`error` text,
	`stats_json` text
);
--> statement-breakpoint
CREATE INDEX `job_runs_job` ON `job_runs` (`job`,`started_at`);--> statement-breakpoint
CREATE TABLE `orders` (
	`id` text PRIMARY KEY NOT NULL,
	`plan_id` text NOT NULL,
	`kind` text NOT NULL,
	`trigger_price_usd` real,
	`sell_pct` real NOT NULL,
	`status` text NOT NULL,
	`expected_fill_usd` real,
	`filled_price_usd` real,
	`filled_usd` real,
	`filled_at` text,
	`tx` text,
	`request_id` text,
	`built_tx` text,
	`note` text,
	`seq` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `orders_plan` ON `orders` (`plan_id`,`seq`);--> statement-breakpoint
CREATE TABLE `paper_accounts` (
	`wallet` text PRIMARY KEY NOT NULL,
	`cash_usd` real NOT NULL,
	`realized_pnl_usd` real DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `plans` (
	`id` text PRIMARY KEY NOT NULL,
	`wallet` text NOT NULL,
	`mint` text NOT NULL,
	`symbol` text NOT NULL,
	`decimals` integer,
	`mode` text NOT NULL,
	`status` text NOT NULL,
	`size_usd` real NOT NULL,
	`max_loss_pct` real NOT NULL,
	`sl_trigger_pct` real NOT NULL,
	`sl_price_usd` real,
	`entry_price_usd` real,
	`tokens` real,
	`tokens_raw` text,
	`last_price_usd` real,
	`realized_usd` real DEFAULT 0 NOT NULL,
	`pools_json` text DEFAULT '[]' NOT NULL,
	`sim_json` text,
	`created_at` text NOT NULL,
	`activated_at` text,
	`closed_at` text
);
--> statement-breakpoint
CREATE INDEX `plans_wallet` ON `plans` (`wallet`,`created_at`);--> statement-breakpoint
CREATE INDEX `plans_status` ON `plans` (`status`);--> statement-breakpoint
CREATE TABLE `rate_limits` (
	`key` text NOT NULL,
	`window_start` integer NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`key`, `window_start`)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id_hash` text PRIMARY KEY NOT NULL,
	`actor_id` text NOT NULL,
	`wallet` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
