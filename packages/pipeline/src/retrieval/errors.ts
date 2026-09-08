// Reliability rule 6 (docs/03-engineering/reliability.md): every external-call error
// names its class. No guessed causes in copy (FM-7).
import type { ErrorClass } from "@egm/shared";

export class RetrievalError extends Error {
  readonly class: ErrorClass;
  readonly status?: number;

  constructor(errorClass: ErrorClass, message: string, status?: number) {
    super(message);
    this.name = "RetrievalError";
    this.class = errorClass;
    if (status !== undefined) {
      this.status = status;
    }
  }
}

export function isRetrievalError(err: unknown): err is RetrievalError {
  return err instanceof RetrievalError;
}
