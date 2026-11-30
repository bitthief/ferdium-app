import { LOCAL_SERVER } from '../config';

// Credentials are ignored by the local server but the client requires them
export const LOCAL_SERVER_CREDENTIALS = {
  email: 'ferdium@localhost',
  password: 'FERDIUM_',
};

export default function serverlessLogin(actions) {
  // Use local server for user
  actions.settings.update({
    type: 'app',
    data: {
      server: LOCAL_SERVER,
    },
  });

  // Log into local server
  actions.user.login(LOCAL_SERVER_CREDENTIALS);
}
