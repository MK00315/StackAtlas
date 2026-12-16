// Explicit failure handling takes precedence over an inferred tuning task.
export function resolveFocus(task: string, proposed?: string) {
  if (/\b(reliability|resilien(?:ce|cy|t)|retr(?:y|ies|ying)|backoff|unavailable|outages?|failover|idempoten(?:cy|t)|error handling|fault tolerance|dead[- ]letter)\b/i.test(task)) {
    return 'reliability';
  }
  return proposed;
}
