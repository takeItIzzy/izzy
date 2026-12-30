export function appendServerTiming(headers: Headers, metric: string, durMs: number): void {
  const entry = `${metric};dur=${Math.max(0, durMs).toFixed(1)}`;
  const existing = headers.get('server-timing');
  headers.set('Server-Timing', existing ? `${existing}, ${entry}` : entry);
}
