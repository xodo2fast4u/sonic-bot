export type SqliteValue = string | number | bigint | Uint8Array | null;

export interface SqliteStatement {
  run(...params: SqliteValue[]): { changes: number; lastInsertRowid: number | bigint };
  get<Result = unknown>(...params: SqliteValue[]): Result | undefined;
  all<Result = unknown>(...params: SqliteValue[]): Result[];
  iterate<Result = unknown>(...params: SqliteValue[]): IterableIterator<Result>;
}

export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): SqliteDatabase;
  pragma(source: string): void;
  transaction<Args extends unknown[], Result>(
    fn: (...args: Args) => Result,
  ): (...args: Args) => Result;
  close(): void;
  readonly isTransaction: boolean;
}
