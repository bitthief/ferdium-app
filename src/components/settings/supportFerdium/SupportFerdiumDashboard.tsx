import { defineMessages, useIntl } from 'react-intl';
import { FERDIUM_TRANSLATION } from '../../../config';
import { UPSTREAM_URL } from '../../../fork-identity';

const messages = defineMessages({
  headline: {
    id: 'settings.supportFerdium.headline',
    defaultMessage: 'About Ferdium',
  },
  aboutIntro: {
    id: 'settings.supportFerdium.aboutIntro',
    defaultMessage: 'Special thanks goes to these awesome people:',
  },
  about: {
    id: 'settings.supportFerdium.about',
    defaultMessage:
      'The development of Ferdium is done by contributors. People who use Ferdium like you. They maintain, fix, and improve Ferdium in their spare time.',
  },
});

const SupportFerdiumDashboard = () => {
  const intl = useIntl();

  return (
    <div className="settings__main">
      <div className="settings__header">
        <span className="settings__header-item">
          {intl.formatMessage(messages.headline)}
        </span>
      </div>
      <div className="settings__body">
        <div>
          {/* Plain links: the badges were images loaded from third-party servers */}
          <p className="settings__support-badges">
            <a
              href="https://twitter.com/ferdiumteam/"
              target="_blank"
              rel="noreferrer noopener"
            >
              Twitter
            </a>
            <a href={UPSTREAM_URL} target="_blank" rel="noreferrer noopener">
              GitHub
            </a>
            <a
              target="_blank"
              href={FERDIUM_TRANSLATION}
              rel="noreferrer noopener"
            >
              Crowdin
            </a>
            <a
              href="https://opencollective.com/ferdium#section-contributors"
              target="_blank"
              rel="noreferrer noopener"
            >
              Open Collective
            </a>
          </p>
          <p>{intl.formatMessage(messages.aboutIntro)}</p>
          <p>
            <a
              href={`${UPSTREAM_URL}#contributors-`}
              target="_blank"
              rel="noreferrer noopener"
            >
              {`${UPSTREAM_URL}#contributors-`}
            </a>
          </p>
          <p className="settings__message">
            {intl.formatMessage(messages.about)}
          </p>
        </div>
      </div>
    </div>
  );
};

export default SupportFerdiumDashboard;
