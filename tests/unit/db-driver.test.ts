import pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { databaseDriver, directPgConnection, pgConnection } from '@/lib/infra/db-driver';

afterEach(() => vi.unstubAllEnvs());

describe('databaseDriver', () => {
  it.each([undefined, 'neon'])('DB_DRIVER=%j is Neon', (value) => {
    expect(databaseDriver({ DB_DRIVER: value })).toBe('neon');
  });

  it('pg is node-postgres', () => {
    expect(databaseDriver({ DB_DRIVER: 'pg' })).toBe('pg');
  });

  it.each(['', ' ', ' neon ', 'PG', 'postgres', 'node-postgres', 'neon,pg'])('refuses %j', (value) => {
    expect(() => databaseDriver({ DB_DRIVER: value })).toThrow(/^DB_DRIVER must be "neon" or "pg"; leave it unset for Neon$/);
  });

  it('never repeats the value, which could be a connection string', () => {
    let message = '';
    try {
      databaseDriver({ DB_DRIVER: 'postgres://u:s3cret@h/d' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/^DB_DRIVER must be/);
    expect(message).not.toContain('s3cret');
  });
});

describe('pgConnection', () => {
  it('takes the string apart', () => {
    expect(pgConnection('postgres://us%40er:p%2Fw%25@127.0.0.1:5555/my%20db')).toEqual({ host: '127.0.0.1', port: 5555, user: 'us@er', password: 'p/w%', database: 'my db', ssl: false });
    expect(pgConnection('postgresql://u:p@[::1]/d')).toMatchObject({ host: '::1', port: 5432 });
  });

  it.each(['require', 'verify-ca', 'verify-full'])('sslmode=%s always checks the certificate', (mode) => {
    expect(pgConnection(`postgres://u:p@db.example/d?sslmode=${mode}`).ssl).toEqual({ rejectUnauthorized: true });
    expect(pgConnection(`postgres://u:p@localhost/d?sslmode=${mode}`).ssl).toEqual({ rejectUnauthorized: true });
  });

  it('turns TLS off elsewhere only when told to', () => {
    expect(() => pgConnection('postgres://u:p@postgres/d')).toThrow('must say sslmode');
    expect(pgConnection('postgres://u:p@postgres/d?sslmode=disable').ssl).toBe(false);
  });

  it.each([
    ['a mode that skips the checks', '?sslmode=no-verify', 'sslmode that is not supported'],
    ['a mode that may not encrypt', '?sslmode=prefer', 'sslmode that is not supported'],
    ['an empty mode', '?sslmode=', 'sslmode that is not supported'],
    ['two modes', '?sslmode=verify-full&sslmode=disable', 'sslmode more than once'],
    ['another host', '?host=elsewhere.example', 'parameter that is not supported; only sslmode is'],
    ['weaker libpq rules', '?sslmode=require&uselibpqcompat=true', 'parameter that is not supported; only sslmode is'],
    ['ssl=0', '?ssl=0', 'parameter that is not supported; only sslmode is'],
    ['channel binding, which it would not enforce', '?sslmode=require&channel_binding=require', 'parameter that is not supported; only sslmode is'],
  ])('refuses %s', (_, query, problem) => {
    expect(() => pgConnection(`postgres://u:p@127.0.0.1/d${query}`)).toThrow(problem);
  });

  it.each(['postgres://127.0.0.1/d', 'postgres://u@127.0.0.1/d', 'postgres://u:p@127.0.0.1', 'postgres://u:p@127.0.0.1/', 'postgres:///d', 'mysql://u:p@h/d', 'nonsense', ''])('refuses %j, which is not complete', (value) => {
    expect(() => pgConnection(value)).toThrow(/^DB_DRIVER=pg: DATABASE_URL /);
  });

  it('never repeats the string, which holds a password', () => {
    for (const value of ['postgres://u:s3cret@db.example/d', 'postgres://u:s3cret@127.0.0.1/d?host=x', 'postgres://u:s3cret%@127.0.0.1/d', 'postgres://u:s3cret@127.0.0.1/d?sslmode=s3cret', 'u:s3cret@h', 'postgres://u:s3cret@127.0.0.1/d#x']) {
      let message = '';
      try {
        pgConnection(value);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/^DB_DRIVER=pg: /);
      expect(message).not.toContain('s3cret');
    }
  });

  it('never repeats a parameter, which can be part of a password with "@", "/" and "?" in it', () => {
    let message = '';
    try {
      pgConnection('postgres://u:A@B/C?TAIL@db.example/re0');
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe('DB_DRIVER=pg: DATABASE_URL has a parameter that is not supported; only sslmode is. Percent-encode special characters in the password');
    expect(message).not.toMatch(/TAIL|db\.example/);
  });

  it.each(['postgres://u:p@127.0.0.1:0/d', 'postgres://u:p@127.0.0.1:00/d', 'postgres://u:p@db.example:0/d?sslmode=require'])('refuses %j, whose port pg would take from PGPORT', (value) => {
    vi.stubEnv('PGPORT', '6000');
    expect(() => pgConnection(value)).toThrow('has port 0');
  });

  describe.each(['PGOPTIONS', 'PGREPLICATION', 'PGAPPNAME', 'PGSSLNEGOTIATION', 'NODE_PG_FORCE_NATIVE'])('%s, which pg reads by itself', (name) => {
    it.each([
      ['an app address', pgConnection],
      ['a direct address', directPgConnection],
    ])('is refused by name, never by value (%s)', (_, connection) => {
      vi.stubEnv(name, 's3cret');
      let message = '';
      try {
        connection('postgres://u:p@127.0.0.1/d');
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toBe(`DB_DRIVER=pg: unset ${name}; it can change the connection`);
    });

    it.each(['', undefined])('may be %j', (value) => {
      vi.stubEnv(name, value);
      expect(pgConnection('postgres://u:p@127.0.0.1/d').host).toBe('127.0.0.1');
    });
  });

  it('leaves nothing for PG* variables to fill in or turn off', () => {
    for (const [name, value] of Object.entries({ PGHOST: 'env.example', PGPORT: '6000', PGUSER: 'env', PGPASSWORD: 'env', PGDATABASE: 'env', PGSSLMODE: 'no-verify' })) vi.stubEnv(name, value);
    const seen = (url: string) => {
      const client = new pg.Client(pgConnection(url));
      const { host, port, user, password, database, ssl } = client as unknown as Record<string, unknown>;
      return { host, port, user, password, database, ssl };
    };
    expect(seen('postgres://u:p@127.0.0.1/d')).toEqual({ host: '127.0.0.1', port: 5432, user: 'u', password: 'p', database: 'd', ssl: false });
    expect(seen('postgres://u:p@db.example/d?sslmode=require').ssl).toMatchObject({ rejectUnauthorized: true });
  });
});

describe('directPgConnection', () => {
  it('refuses a pooler, and takes the direct address', () => {
    expect(() => directPgConnection('postgres://u:p@ep-x-pooler.example/d?sslmode=require')).toThrow('set DATABASE_URL_UNPOOLED to the direct address');
    expect(directPgConnection('postgres://u:p@ep-x.example/d?sslmode=require').host).toBe('ep-x.example');
  });

  it.each(['ep-x-POOLER.example', 'EP-X-Pooler.Example'])('refuses the pooler %s, whatever its case', (host) => {
    expect(() => directPgConnection(`postgres://u:p@${host}/d?sslmode=require`)).toThrow('goes through a connection pooler');
  });
});
