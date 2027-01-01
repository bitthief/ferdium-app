/** @jsxRuntime automatic */
import { RouterStore } from '@superwf/mobx-react-router';
import { createMemoryHistory } from 'history';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  unstable_HistoryRouter as HistoryRouter,
  Outlet,
  Route,
  Routes,
  useParams,
} from 'react-router';

// The stores navigate through the router store; the routes have to follow the
// same history.
const Params = () => JSON.stringify(useParams());

const renderAfter = (link: string) => {
  const history = createMemoryHistory();
  const router = new RouterStore(history);
  router.push(link);
  // react-dom/server warns that layout effects do nothing there
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const html = renderToStaticMarkup(
    // @ts-expect-error the history package and the router type it differently
    <HistoryRouter history={history} useTransitions={false}>
      <Routes>
        <Route path="/" element={<Outlet />}>
          <Route path="/settings" element={<Outlet />}>
            <Route path="/settings/app" element="app" />
            <Route path="/settings/services" element="services" />
            <Route path="/settings/services/:action/:id" element={<Params />} />
          </Route>
        </Route>
      </Routes>
    </HistoryRouter>,
  ).replaceAll('&quot;', '"');
  error.mockRestore();
  warn.mockRestore();
  return { pathname: router.location.pathname, html };
};

describe('routes behind the router store', () => {
  it('renders the route of a pushed path', () => {
    expect(renderAfter('/settings/app')).toEqual({
      pathname: '/settings/app',
      html: 'app',
    });
  });

  it('prefers the exact route and hands the parameters over', () => {
    expect(renderAfter('/settings/services').html).toBe('services');
    expect(renderAfter('/settings/services/add/slack').html).toBe(
      '{"action":"add","id":"slack"}',
    );
  });

  it('renders nothing for an unknown path', () => {
    expect(renderAfter('/settings/unknown').html).toBe('');
    expect(renderAfter('/unknown').html).toBe('');
  });
});
