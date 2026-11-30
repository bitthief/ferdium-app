const { isAllowedLocalRequest } = require('../loopback');

class OnlyLoopback {
  async handle({ request, response }, next) {
    const allowed = isAllowedLocalRequest({
      host: request.header('host'),
      origin: request.header('origin'),
      port: process.env.PORT,
    });
    if (!allowed) {
      // A body is needed: the server ends a request inside its server level
      // middleware only when a response with content was made
      response.status(403).send('Forbidden');
      return;
    }

    await next();
  }
}

module.exports = OnlyLoopback;
