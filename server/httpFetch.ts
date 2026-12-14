export type ServerFetchFn = (input: string | URL, init?: RequestInit) => Promise<Response>;

let activeFetch: ServerFetchFn = (input, init) => globalThis.fetch(input, init);

export function setServerFetch(fn: ServerFetchFn): void {
  activeFetch = fn;
}

export function serverFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  return activeFetch(input, init);
}
