/* The container health check: /api/readyz on this container. Says nothing; the exit code is the answer. */
try {
  const response = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/readyz`, { signal: AbortSignal.timeout(4_000) });
  process.exit(response.ok ? 0 : 1);
} catch {
  process.exit(1);
}
