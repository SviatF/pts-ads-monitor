-- Private research storage. No client identifiers or raw campaign data.
CREATE TABLE IF NOT EXISTS research_month_snapshots (
 period TEXT NOT NULL CHECK(length(period)=7),
 cohort_hash TEXT NOT NULL CHECK(length(cohort_hash)=64),
 methodology TEXT NOT NULL,
 captured_at INTEGER NOT NULL,
 account_count INTEGER NOT NULL CHECK(account_count>0),
 through_date TEXT NOT NULL,
 days_json TEXT NOT NULL CHECK(json_valid(days_json)),
 PRIMARY KEY(period, cohort_hash, methodology)
);
CREATE VIEW IF NOT EXISTS research_daily AS
 SELECT s.period,s.cohort_hash,s.methodology,s.captured_at,s.account_count,
 json_extract(d.value,'$.date') AS day,
 json_extract(d.value,'$.leads') AS leads,
 json_extract(d.value,'$.spendMicros') AS spend_usd_micros,
 json_extract(d.value,'$.observed') AS observed_accounts,
 json_extract(d.value,'$.closed') AS closed_accounts,
 CASE WHEN json_extract(d.value,'$.closed')=s.account_count THEN 1 ELSE 0 END AS calendar_complete
 FROM research_month_snapshots s,json_each(s.days_json) d;
CREATE VIEW IF NOT EXISTS research_weekly AS
 SELECT date(day,'-6 days','weekday 1') AS week_start,cohort_hash,methodology,account_count,
 count(*) AS observed_days,sum(calendar_complete) AS complete_days,
 sum(CASE WHEN calendar_complete=1 THEN leads ELSE 0 END) AS complete_day_leads,
 sum(CASE WHEN calendar_complete=1 THEN spend_usd_micros ELSE 0 END) AS complete_day_spend_usd_micros
 FROM research_daily GROUP BY week_start,cohort_hash,methodology,account_count;
CREATE VIEW IF NOT EXISTS research_monthly AS
 SELECT period,cohort_hash,methodology,account_count,count(*) AS observed_days,sum(calendar_complete) AS complete_days,
 sum(CASE WHEN calendar_complete=1 THEN leads ELSE 0 END) AS complete_day_leads,
 sum(CASE WHEN calendar_complete=1 THEN spend_usd_micros ELSE 0 END) AS complete_day_spend_usd_micros
 FROM research_daily GROUP BY period,cohort_hash,methodology,account_count;
CREATE VIEW IF NOT EXISTS research_yearly AS
 SELECT substr(day,1,4) AS year,cohort_hash,methodology,account_count,count(*) AS observed_days,sum(calendar_complete) AS complete_days,
 sum(CASE WHEN calendar_complete=1 THEN leads ELSE 0 END) AS complete_day_leads,
 sum(CASE WHEN calendar_complete=1 THEN spend_usd_micros ELSE 0 END) AS complete_day_spend_usd_micros
 FROM research_daily GROUP BY year,cohort_hash,methodology,account_count;
