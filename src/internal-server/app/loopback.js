// The internal server is for this app on this machine only. It listens on the
// IPv4 loopback address, and a request is served only when it names exactly
// that address and port as its host, which keeps out requests that reach the
// socket under another name (DNS rebinding). A request that carries a web
// origin must come from the server's own pages; the app's window is loaded
// from a file and sends 'file://' or 'null', and plain requests send none.

const LOOPBACK_HOST = '127.0.0.1';

const isAllowedHost = (host, port) => host === `${LOOPBACK_HOST}:${port}`;

const isAllowedOrigin = (origin, port) =>
  origin === undefined ||
  origin === '' ||
  origin === 'null' ||
  origin === 'file://' ||
  origin === `http://${LOOPBACK_HOST}:${port}`;

const isAllowedLocalRequest = ({ host, origin, port }) =>
  Boolean(port) && isAllowedHost(host, port) && isAllowedOrigin(origin, port);

module.exports = {
  LOOPBACK_HOST,
  isAllowedHost,
  isAllowedOrigin,
  isAllowedLocalRequest,
};
