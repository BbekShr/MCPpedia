/**
 * The data half of a Supabase client. Query results are deliberately untyped:
 * there are no generated schema types, so rows are cast at the call site (the
 * previous @supabase/ssr clients also resolved to `any`).
 */
export interface DataClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from(table: string): any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rpc(fn: string, args?: Record<string, unknown>, options?: Record<string, unknown>): any
}
