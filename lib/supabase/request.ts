const requestDeadline = 12_000;

export const boundedFetch: typeof fetch = (input, init) => {
  const deadline = AbortSignal.timeout(requestDeadline);
  const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
  return fetch(input, { ...init, signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
};

export class BillingConnectionError extends Error {
  constructor(message = "Bay53 could not reach the billing service. Check your connection and try again.") {
    super(message);
  }
}

export function isTemporaryFailure(status?: number, code?: string) {
  return status === 0 || status === 408 || status === 429 || (status !== undefined && status >= 500)
    || code === "57014" || code === "55P03";
}
