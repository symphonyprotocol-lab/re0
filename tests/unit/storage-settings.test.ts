import { describe, expect, it } from 'vitest';
import { assertStorageWritable, s3Settings, StorageConfigError, storageDriver, storageReadOnly, StorageReadOnlyError } from '@/lib/infra/storage-settings';

const s3 = {
  STORAGE_DRIVER: 's3',
  S3_ENDPOINT: 'https://files.example.test',
  S3_REGION: 'us-east-1',
  S3_BUCKET: 'test-bucket',
  S3_ACCESS_KEY_ID: 'made-up-id',
  S3_SECRET_ACCESS_KEY: 'made-up-secret',
  S3_FORCE_PATH_STYLE: 'true',
};

describe('STORAGE_DRIVER', () => {
  it('is Vercel Blob when unset', () => {
    expect(storageDriver({})).toBe('vercel');
    expect(storageDriver({ STORAGE_DRIVER: 'vercel' })).toBe('vercel');
    expect(storageDriver({ STORAGE_DRIVER: 's3' })).toBe('s3');
  });

  it('refuses anything else, whatever other settings are there, without repeating it', () => {
    for (const value of ['', ' ', 'S3', 's3 ', 'blob', 'secret-in-the-wrong-place']) {
      const refused = () => storageDriver({ ...s3, BLOB_READ_WRITE_TOKEN: 'made-up', STORAGE_DRIVER: value });
      expect(refused).toThrow(StorageConfigError);
      expect(refused).not.toThrow(/secret-in/);
    }
  });
});

describe('STORAGE_READ_ONLY', () => {
  it('is on only when it says "true", and wrong values are errors rather than off', () => {
    expect(storageReadOnly({})).toBe(false);
    expect(storageReadOnly({ STORAGE_READ_ONLY: 'false' })).toBe(false);
    expect(storageReadOnly({ STORAGE_READ_ONLY: 'true' })).toBe(true);
    for (const value of ['', '1', 'yes', 'TRUE', 'true ']) expect(() => storageReadOnly({ STORAGE_READ_ONLY: value })).toThrow(StorageConfigError);
  });

  it('stops changes with either driver', () => {
    expect(() => assertStorageWritable({})).not.toThrow();
    expect(() => assertStorageWritable({ STORAGE_READ_ONLY: 'true' })).toThrow(StorageReadOnlyError);
    expect(() => assertStorageWritable({ ...s3, STORAGE_READ_ONLY: 'true' })).toThrow(StorageReadOnlyError);
    expect(() => assertStorageWritable({ STORAGE_READ_ONLY: 'yes' })).toThrow(StorageConfigError);
    expect(() => assertStorageWritable({ STORAGE_DRIVER: '' })).toThrow(StorageConfigError);
  });

  it('is the only thing that keeps S3 from being changed', () => {
    expect(() => assertStorageWritable(s3)).not.toThrow();
    expect(() => assertStorageWritable({ ...s3, STORAGE_READ_ONLY: 'false' })).not.toThrow();
    expect(() => assertStorageWritable({ ...s3, STORAGE_READ_ONLY: 'true' })).toThrow(StorageReadOnlyError);
  });
});

describe('S3 settings', () => {
  it('are taken as they are', () => {
    expect(s3Settings(s3)).toEqual({
      endpoint: 'https://files.example.test',
      region: 'us-east-1',
      bucket: 'test-bucket',
      accessKeyId: 'made-up-id',
      secretAccessKey: 'made-up-secret',
      forcePathStyle: true,
    });
    expect(s3Settings({ ...s3, S3_FORCE_PATH_STYLE: 'false', S3_ENDPOINT: 'https://files.example.test:9443/' })).toMatchObject({ endpoint: 'https://files.example.test:9443', forcePathStyle: false });
  });

  it('are all required, and AWS_* fills none in', () => {
    const aws = { AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'other', AWS_SECRET_ACCESS_KEY: 'other', AWS_ENDPOINT_URL_S3: 'https://other.test' };
    for (const name of Object.keys(s3).filter((key) => key.startsWith('S3_'))) {
      for (const value of [undefined, '']) expect(() => s3Settings({ ...aws, ...s3, [name]: value }), `${name}=${value}`).toThrow(StorageConfigError);
    }
  });

  it('are checked, and never repeated', () => {
    const wrong: Record<string, string[]> = {
      S3_ENDPOINT: ['files.example.test', 'ftp://files.example.test', 'https://user:hunter2@files.example.test', 'https://files.example.test/hunter2', 'https://files.example.test?hunter2', 'https://files.example.test#hunter2', ' https://files.example.test', 'https://files.example.test:99999', 'https:\\\\files.example.test'],
      S3_REGION: ['us east', 'US-EAST-1', 'hunter2/'],
      S3_BUCKET: ['ab', 'Test', 'a/hunter2', 'a..b', '-ab', 'arn:aws:s3:::hunter2', 'mine--x-s3', 'mine-s3alias'],
      S3_ACCESS_KEY_ID: ['hunter2 ', 'hunter2\n'],
      S3_SECRET_ACCESS_KEY: ['hunter2 ', 'hunter2\r\n', '密钥hunter2'],
      S3_FORCE_PATH_STYLE: ['1', 'hunter2'],
      S3_ALLOW_HTTP: ['', '1', 'hunter2'],
    };
    for (const [name, values] of Object.entries(wrong)) {
      for (const value of values) {
        const refused = () => s3Settings({ ...s3, [name]: value });
        expect(refused, `${name}=${JSON.stringify(value)}`).toThrow(StorageConfigError);
        expect(refused).toThrow(name);
        expect(refused).not.toThrow(/hunter2/);
      }
    }
  });

  it('allow plain HTTP only when that is set, and only to a private host', () => {
    const hosts = ['http://storage:9000', 'http://storage.internal', 'http://127.0.0.1:9000', 'http://10.1.2.3', 'http://172.16.0.1', 'http://172.31.0.1', 'http://192.168.1.1', 'http://[::1]:9000', 'http://[fd00::1]'];
    for (const S3_ENDPOINT of hosts) {
      expect(() => s3Settings({ ...s3, S3_ENDPOINT }), S3_ENDPOINT).toThrow(/S3_ALLOW_HTTP/);
      expect(() => s3Settings({ ...s3, S3_ENDPOINT, S3_ALLOW_HTTP: 'false' }), S3_ENDPOINT).toThrow(/S3_ALLOW_HTTP/);
      expect(() => s3Settings({ ...s3, S3_ENDPOINT, S3_ALLOW_HTTP: 'true' }), S3_ENDPOINT).not.toThrow();
    }
    for (const S3_ENDPOINT of ['http://files.example.test', 'http://8.8.8.8', 'http://172.32.0.1', 'http://172.15.0.1', 'http://[2001:db8::1]', 'http://10.example.test', 'http://internal.example.test', 'http://169.254.169.254']) {
      expect(() => s3Settings({ ...s3, S3_ENDPOINT, S3_ALLOW_HTTP: 'true' }), S3_ENDPOINT).toThrow(/private host/);
    }
  });
});
