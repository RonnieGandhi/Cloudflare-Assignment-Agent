export const RUNBOOKS = [
  {
    id: "runbook:5xx-after-deploy",
    title: "Runbook: elevated 5xx errors after a deploy",
    text: "HTTP 500 502 503 errors that start right after a release or deploy. Compare the error start time with the deploy time. Roll back first, diagnose second. Check new configuration, missing secrets and database migrations."
  },
  {
    id: "runbook:db-connections",
    title: "Runbook: database connection pool exhaustion",
    text: "Timeouts acquiring a database connection, too many clients errors. Check active and idle connection counts, long running transactions and connection leaks. Restarting the application frees leaked connections but does not fix the leak."
  },
  {
    id: "runbook:latency",
    title: "Runbook: high latency and slow queries",
    text: "Slow responses, p99 latency increase, request timeouts. Look for slow query log entries, missing indexes, lock contention, cache hit ratio drops and saturated CPU."
  },
  {
    id: "runbook:oom",
    title: "Runbook: memory leak and out of memory restarts",
    text: "Processes killed with OOM, memory growing steadily, containers restarting. Capture a heap snapshot before restarting. Check for unbounded caches and large payloads."
  },
  {
    id: "runbook:dependency-outage",
    title: "Runbook: third party dependency outage",
    text: "A payment provider, email service or external API is failing or timing out. Check the vendor status page, enable circuit breakers, queue retries with backoff and degrade the feature gracefully."
  },
  {
    id: "runbook:certificate",
    title: "Runbook: expired TLS certificate",
    text: "TLS handshake failures, certificate has expired errors. Check certificate expiry dates, renew and redeploy, then add expiry monitoring."
  }
];
