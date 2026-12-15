-- Internal research only. No public API is granted access to these records.
CREATE TABLE IF NOT EXISTS research_backfill_attempts (
 period TEXT NOT NULL, cohort_hash TEXT NOT NULL, methodology TEXT NOT NULL,
 attempted_at INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('running','failed','success')),
 successful INTEGER NOT NULL DEFAULT 0, discovered INTEGER NOT NULL CHECK(discovered>0),
 PRIMARY KEY(period,cohort_hash,methodology)
);
CREATE TABLE IF NOT EXISTS research_backfill_guard (
 id INTEGER PRIMARY KEY CHECK(id=1),attempted_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS research_cohort_account_days (
 period TEXT NOT NULL,cohort_hash TEXT NOT NULL,methodology TEXT NOT NULL,captured_at INTEGER NOT NULL,
 accounts_json TEXT NOT NULL CHECK(json_valid(accounts_json)),
 PRIMARY KEY(period,cohort_hash,methodology)
);
CREATE TABLE IF NOT EXISTS research_project_classification (
 account_key TEXT NOT NULL CHECK(length(account_key)=64),
 effective_from TEXT NOT NULL CHECK(length(effective_from)=10),
 effective_to TEXT CHECK(effective_to IS NULL OR effective_to>effective_from),
 project_key TEXT NOT NULL CHECK(length(trim(project_key))>0),
 industry TEXT NOT NULL CHECK(length(trim(industry))>0),
 market_scope TEXT NOT NULL CHECK(length(trim(market_scope))>0),
 verified_at INTEGER NOT NULL, evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref))>0),
 PRIMARY KEY(account_key,effective_from)
);
CREATE TRIGGER IF NOT EXISTS research_classification_no_overlap_insert BEFORE INSERT ON research_project_classification
WHEN EXISTS(SELECT 1 FROM research_project_classification c WHERE c.account_key=NEW.account_key AND c.effective_from<coalesce(NEW.effective_to,'9999-12-31') AND NEW.effective_from<coalesce(c.effective_to,'9999-12-31'))
BEGIN SELECT RAISE(ABORT,'overlapping classification interval'); END;
CREATE TRIGGER IF NOT EXISTS research_classification_no_overlap_update BEFORE UPDATE ON research_project_classification
WHEN EXISTS(SELECT 1 FROM research_project_classification c WHERE c.account_key=NEW.account_key AND NOT(c.account_key=OLD.account_key AND c.effective_from=OLD.effective_from) AND c.effective_from<coalesce(NEW.effective_to,'9999-12-31') AND NEW.effective_from<coalesce(c.effective_to,'9999-12-31'))
BEGIN SELECT RAISE(ABORT,'overlapping classification interval'); END;
CREATE VIEW IF NOT EXISTS research_classified_daily AS
 SELECT s.period,s.cohort_hash,s.methodology,s.captured_at,
 json_extract(a.value,'$.accountKey') AS account_key,json_extract(d.value,'$.date') AS day,
 json_extract(d.value,'$.leads') AS leads,json_extract(d.value,'$.spendMicros') AS spend_usd_micros,
 json_extract(d.value,'$.closed') AS calendar_complete,
 c.project_key,c.industry,c.market_scope,CASE WHEN c.account_key IS NULL THEN 0 ELSE 1 END AS classified
 FROM research_cohort_account_days s,json_each(s.accounts_json) a,json_each(a.value,'$.days') d
 LEFT JOIN research_project_classification c ON c.account_key=json_extract(a.value,'$.accountKey')
 AND c.effective_from<=json_extract(d.value,'$.date') AND (c.effective_to IS NULL OR json_extract(d.value,'$.date')<c.effective_to);
