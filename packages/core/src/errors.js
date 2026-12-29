export class AppError extends Error {
  constructor(message, { code = 'APP_ERROR', cause } = {}) {
    super(message, { cause });
    this.name = this.constructor.name;
    this.code = code;
  }
}

/** Bad input from the user — safe to show them the message. */
export class ValidationError extends AppError {
  constructor(message) {
    super(message, { code: 'VALIDATION_ERROR' });
  }
}

export class NotFoundError extends AppError {
  constructor(what) {
    super(`${what} not found`, { code: 'NOT_FOUND' });
  }
}

/** Failure talking to a publishing provider. `retryable` decides whether the queue retries. */
export class ProviderError extends AppError {
  constructor(message, { provider, retryable = false, status, response } = {}) {
    super(message, { code: 'PROVIDER_ERROR' });
    this.provider = provider;
    this.retryable = retryable;
    this.status = status;
    this.response = response;
  }
}

/** 429 and 5xx are temporary; 4xx are our fault and retrying won't help. */
export function isRetryableHttpStatus(status) {
  return status === 408 || status === 429 || (status >= 500 && status < 600);
}
