# Hamsket to Ferdium service converter

Turns the service backup of Hamsket into a file that Ferdium's import page
accepts. Python 3.11 or newer, standard library only, no network access; runs
unchanged on Windows, Linux and Termux.

```
python hamsket_to_ferdium.py hamsket-backup.json -o export.ferdium-data \
    [--map extra-map.json] [--report report.txt] [--seed N]
```

| Option | Meaning |
|---|---|
| `-o`, `--output` | file to write (default `export.ferdium-data`) |
| `--map FILE` | extra or overriding type to recipe pairs, see below |
| `--report FILE` | write the report to a file (default: print it) |
| `--seed N` | make the generated service ids reproducible (tests) |

Exit codes: `0` done, `2` the input or the map file is malformed (nothing is
written), `1` an output file could not be written.

## Steps

1. In Hamsket click **Backup** in the top bar (the disk icon). It saves
   `hamsket-backup.json`, a JSON array with one object per service
   (`app/ux/FileBackup.js`). Hamsket's own **Restore** reads the same file.
2. Run the converter. Read the report: it lists, per service, everything
   that could not be carried over.
3. In Ferdium open **Help > Import/Export Configuration Data**. This opens the
   local server's page in your browser. The address is
   `http://localhost:<port>/token/<token>`: the port starts at 46569 (the next
   free one up to 46579 when that is taken) and the token is random per start
   of Ferdium, which is why the menu entry is the way in; the token also sets
   the cookie the page needs. The page works only when Ferdium runs with its
   built-in local server ("Ferdium without a server").
4. On that page choose the generated `export.ferdium-data` under *Import data*
   and press **Import data** (it posts to `/transfer`). Imported services are
   added next to the existing ones; the importer gives every service a new id.
   Remove services you do not want twice before you import.
5. Restart or reload Ferdium and sign in again in every service.
6. Paste the custom code by hand, see below.

## What is converted

| Hamsket | Ferdium setting |
|---|---|
| `type` | recipe id through the built-in table (58 of the 76 Hamsket types); otherwise the custom website recipe `franz-custom-website` |
| `name` | `name` |
| `url` differing from the type's default | `customUrl` when the recipe has a custom URL option (Mattermost, Element, Mastodon, Zulip, Rocket.Chat, ...); `team` for Slack (`https://<team>.slack.com`); a custom website with that URL when the recipe cannot take it |
| `position` | `order`, 0 based, gap free; equal positions keep their input order |
| `muted` | `isMuted` |
| `notifications` | `isNotificationEnabled` |
| `enabled` | `isEnabled` |
| `displayTabUnreadCounter` | `isBadgeEnabled` |
| `userAgent` (when not empty) | `userAgentPref` |

The output has the shape of Ferdium's own export:
`{"username", "mail", "services": [{"serviceId", "name", "recipeId", "settings"}], "workspaces": []}`
with `settings` as a JSON string, as the server stores it. Every `serviceId`
is a fresh uuid4.

## What is not carried

- Logins, cookies and sessions: Hamsket keeps them in its own browser
  partitions. Sign in again.
- `custom_js` and `custom_css`: written to `<output>.custom/<order>-<name>.js`
  and `.css`. Ferdium has no field for them in the import file. Paste them
  into the service by hand: the service's edit form has the buttons
  **Open user.js** and **Open user.css**; Ferdium inserts those files into the
  service's page. Hamsket's snippets were written for Hamsket and may need
  adjusting.
- `js_unread` (Ferdium recipes count unread messages themselves), `align`,
  `zoomLevel`, `tabname`, `includeInGlobalUnreadCounter`, `trust`,
  `passive_event_listeners`, `slowed_timers`, `os_override`, `chrome_version`,
  `custom_css_complex`, and the icon of a custom service. Each non-default
  value is named in the report.
- Unknown keys in the backup are listed in the report and ignored.
- Workspaces: the file has an empty list.

## Adding a mapping

Hamsket types without a built-in recipe (for example `signal`, `aol`,
`hushmail`) become custom websites. To change that, or to correct a recipe,
make a JSON file and pass it with `--map`:

```json
{
    "signal": "signal-web",
    "myservice": {"recipeId": "my-recipe", "hasCustomUrl": true}
}
```

Keys are Hamsket types (case does not matter). The value is a recipe id, which
must be the folder name of a recipe Ferdium knows (a custom recipe you
installed counts). The object form can say that the recipe accepts a custom
URL (`hasCustomUrl`) or a team name (`teamSuffix`, e.g. `".slack.com"`); with the
plain string form a changed URL is written as `customUrl`, which Ferdium
ignores when the recipe has no such option. To change the built-in table
permanently edit `HAMSKET_TYPES` (and `RECIPE_URL_OPTIONS` for recipes that take
a custom URL or team) in `hamsket_to_ferdium.py`.

## Tests

```
python -I -B test_hamsket_to_ferdium.py
```

Set `FERDIUM_RECIPES_DIR` to the recipes folder (the `recipes/recipes`
directory of the Ferdium recipes repository, a git submodule that is often not
checked out) to also check every recipe id in the table against the folder
names; without it that test is skipped with a note. `HAMSKET_SERVICES_LIST`
may point to Hamsket's `app/store/ServicesList.js` to check the table's type
list against it. The fixtures in `fixtures/` are synthetic.
