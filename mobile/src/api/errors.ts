/** Romanian error carrying the server's refusal reason (§7.6, §14.5). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
