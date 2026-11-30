import { LOCAL_HOSTNAME } from '../../src/config';
import {
  LOOPBACK_HOST,
  isAllowedLocalRequest,
} from '../../src/internal-server/app/loopback';

describe('internal server loopback check', () => {
  const port = '46569';

  it('uses the address the app addresses the server by', () => {
    expect(LOOPBACK_HOST).toBe('127.0.0.1');
    expect(LOCAL_HOSTNAME).toBe(LOOPBACK_HOST);
  });

  it('accepts the loopback host with the server port', () => {
    expect(isAllowedLocalRequest({ host: '127.0.0.1:46569', port })).toBe(true);
  });

  it.each([
    'localhost:46569',
    '[::1]:46569',
    '127.0.0.1',
    '127.0.0.1:46570',
    '127.0.0.1.example.com:46569',
    'example.com:46569',
    undefined,
  ])('refuses the host %s', host => {
    expect(isAllowedLocalRequest({ host, port })).toBe(false);
  });

  it.each([undefined, '', 'null', 'file://', 'http://127.0.0.1:46569'])(
    'accepts the origin %s',
    origin => {
      expect(
        isAllowedLocalRequest({ host: '127.0.0.1:46569', origin, port }),
      ).toBe(true);
    },
  );

  it.each([
    'http://localhost:46569',
    'https://127.0.0.1:46569',
    'http://127.0.0.1:46570',
    'https://example.com',
  ])('refuses the origin %s', origin => {
    expect(
      isAllowedLocalRequest({ host: '127.0.0.1:46569', origin, port }),
    ).toBe(false);
  });

  it('refuses everything while the port is unknown', () => {
    expect(
      isAllowedLocalRequest({ host: '127.0.0.1:46569', port: undefined }),
    ).toBe(false);
  });
});
