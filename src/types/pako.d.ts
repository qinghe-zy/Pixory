declare module 'pako' {
  export function inflate(data: Uint8Array, options?: Record<string, unknown>): Uint8Array;
  export function inflateRaw(data: Uint8Array, options?: Record<string, unknown>): Uint8Array;
  export function deflate(data: Uint8Array, options?: Record<string, unknown>): Uint8Array;
  export function deflateRaw(data: Uint8Array, options?: Record<string, unknown>): Uint8Array;
  export function gzip(data: Uint8Array, options?: Record<string, unknown>): Uint8Array;
  export function ungzip(data: Uint8Array, options?: Record<string, unknown>): Uint8Array;
  const pako: {
    inflate: typeof inflate;
    inflateRaw: typeof inflateRaw;
    deflate: typeof deflate;
    deflateRaw: typeof deflateRaw;
    gzip: typeof gzip;
    ungzip: typeof ungzip;
  };
  export default pako;
}
