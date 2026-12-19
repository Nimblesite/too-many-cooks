/// Result type - replaces nadz package.

/** Success variant of Result. */
export type Success<T> = { readonly ok: true; readonly value: T };

/** Error variant of Result. */
export type Err<E> = { readonly ok: false; readonly error: E };

/** Discriminated union Result type. */
export type Result<T, E> = Err<E> | Success<T>;

/** Create a Success result. */
export const success = <T, E = never>(value: T): Result<T, E> => {return {
  ok: true,
  value,
}};

/** Create an Error result. */
export const error = <T = never, E = string>(err: E): Result<T, E> => {return {
  ok: false,
  error: err,
}};

/** Run `next` on a success; an error passes through unchanged. */
export const andThen = <T, TNext, E>(result: Result<T, E>, next: (value: T) => Result<TNext, E>): Result<TNext, E> =>
  result.ok ? next(result.value) : result;
