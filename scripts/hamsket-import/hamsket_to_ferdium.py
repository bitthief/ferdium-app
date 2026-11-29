#!/usr/bin/env python3
"""Convert a Hamsket service backup into a Ferdium import file.

Hamsket's "Backup" button writes a JSON array with one object per service
(see README.md). Ferdium's local server imports a ``*.ferdium-data`` file
through its ``/transfer`` page. This tool turns the first into the second.

Standard library only, Python 3.11+, no network access.
"""

from __future__ import annotations

import argparse
import json
import random
import re
import sys
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

CUSTOM_RECIPE = "franz-custom-website"

# Hamsket service type -> (Hamsket's default URL, Ferdium recipe id or None).
# None means Ferdium has no recipe for it: the service becomes a custom
# website. The type ids and default URLs are those of Hamsket's
# app/store/ServicesList.js; the recipe ids are directory names of the
# Ferdium recipes repository. "___" in a URL is Hamsket's placeholder for a
# part the user fills in (team name, host), so such a URL is never "default".
HAMSKET_TYPES: dict[str, tuple[str, str | None]] = {
    "whatsapp": ("https://web.whatsapp.com/", "whatsapp"),
    "slack": ("https://___.slack.com/", "slack"),
    "messenger": ("https://www.messenger.com", "messenger"),
    "skype": ("https://web.skype.com/", "skype"),
    "telegram": ("https://web.telegram.org/", "telegram"),
    "wechat": ("https://web.wechat.com/", "wechat"),
    "gmail": ("https://mail.google.com/mail/?labs=0", "gmail"),
    "chatwork": ("https://www.chatwork.com/login.php", "chatwork"),
    "groupme": ("https://web.groupme.com/signin", "groupme"),
    "gitter": ("https://gitter.im/", "gitter"),
    "steam": ("https://steamcommunity.com/chat", "steamchat"),
    "discord": ("https://discord.com/login", "discord"),
    "outlook": ("https://mail.live.com/", None),
    "outlook365": ("https://outlook.office.com/owa/", "office365-owa"),
    "yahoo": ("https://mail.yahoo.com/", "yahoo-mail"),
    "protonmail": ("https://account.proton.me/login", "proton-mail"),
    "tutanota": ("https://mail.tutanota.com/", "tutanota"),
    "hushmail": ("https://www.hushmail.com/hushmail/index.php", None),
    "missive": ("https://mail.missiveapp.com/login", None),
    "rocketchat": ("___", "rocketchat"),
    "wire": ("https://app.wire.com/", "wire"),
    "mattermost": ("___", "mattermost"),
    "dingtalk": ("https://im.dingtalk.com/", "dingtalk"),
    "mysms": ("https://app.mysms.com/", "mysms"),
    "threads": ("https://www.threads.net/", "threads"),
    "bluesky": ("https://bsky.app/", "bluesky"),
    "chatgpt": ("https://chatgpt.com/", "chatgpt"),
    "claude": ("https://claude.ai/", "claude-ai"),
    "gemini": ("https://gemini.google.com/", "google-gemini"),
    "notion": ("https://www.notion.so/", "notion"),
    "linear": ("https://linear.app/", "linear"),
    "figma": ("https://www.figma.com/", "figma"),
    "signal": ("https://signal.org/", None),
    "custom": ("___", None),
    "mightytext": ("https://mightytext.net/web/", "mightytext"),
    "roundcube": ("___", "roundcube"),
    "horde": ("___", None),
    "squirrelmail": ("___", None),
    "zohoemail": ("https://mail.zoho.___/", "zoho"),
    "zohochat": ("https://chat.zoho.___/", None),
    "aol": ("https://mail.aol.com/", None),
    "ringcentral": ("https://app.ringcentral.com/", "ring-central"),
    "yandex": ("https://mail.yandex.com/", "yandex-mail"),
    "irccloud": ("https://www.irccloud.com/", "irccloud"),
    "ryver": ("https://___.ryver.com/", None),
    "kiwi": ("https://kiwiirc.com/client", "kiwiirc"),
    "icloud": ("https://www.icloud.com/#mail", "icloud-mail"),
    "rainloop": ("___", "rainloop"),
    "hootsuite": ("https://hootsuite.com/dashboard", None),
    "zimbra": ("___", "zimbra"),
    "movim": ("https://___.movim.eu/", None),
    "pushbullet": ("https://www.pushbullet.com/", "pushbullet"),
    "element": ("https://app.element.io/", "element"),
    "webexteams": ("https://teams.webex.com/", "webex-teams"),
    "flock": ("https://web.flock.co/", "flock"),
    "crisp": ("https://app.crisp.chat/", None),
    "xing": ("https://www.xing.com/messages/conversations", "xing"),
    "threema": ("https://web.threema.ch/", "threema"),
    "workplace": ("https://___.facebook.com/", "workplace"),
    "teams": ("https://teams.microsoft.com", "msteams"),
    "lounge": ("___", "thelounge"),
    "linkedin": ("https://www.linkedin.com/messaging", "linkedin"),
    "fastmail": ("https://www.fastmail.com/mail/", "fastmail"),
    "jandi": ("https://___.jandi.com/", None),
    "messengerpages": ("https://facebook.com/___/inbox/", None),
    "messengerbusiness": ("https://business.facebook.com/___/inbox/", None),
    "vk": ("https://m.vk.com/im", "vk"),
    "mastodon": ("https://mastodon.social/auth/sign_in", "mastodon"),
    "teamworkchat": ("https://___/chat", None),
    "intercom": ("https://app.intercom.io", "intercom"),
    "googlevoice": ("https://voice.google.com", "google-voice"),
    "mailru": ("https://webagent.mail.ru/webim/agent/popup.html", None),
    "zulip": ("https://___.zulipchat.com/", "zulip"),
    "hangoutschat": ("https://chat.google.com/", "hangoutschat"),
    "androidmessages": ("https://messages.google.com/web", "android-messages"),
    "instagram": ("https://www.instagram.com", "instagram"),
}

# What a recipe lets the user change about its address, read from the
# "config" block of the recipe's package.json: hasCustomUrl -> "customUrl",
# hasTeamId -> "team" (the part in front of urlInputSuffix).
# recipe -> (has_custom_url, team_suffix or None)
RECIPE_URL_OPTIONS: dict[str, tuple[bool, str | None]] = {
    "slack": (False, ".slack.com"),
    "workplace": (False, ".workplace.com"),
    "rocketchat": (True, ".rocket.chat"),
    "office365-owa": (True, None),
    "mattermost": (True, None),
    "roundcube": (True, None),
    "rainloop": (True, None),
    "zimbra": (True, None),
    "element": (True, None),
    "thelounge": (True, None),
    "mastodon": (True, None),
    "zulip": (True, None),
}

# Hamsket field defaults (app/model/Service.js).
BOOL_DEFAULTS: dict[str, bool] = {
    "notifications": True,
    "muted": False,
    "tabname": True,
    "displayTabUnreadCounter": True,
    "includeInGlobalUnreadCounter": True,
    "trust": False,
    "enabled": True,
    "custom_css_complex": False,
    "passive_event_listeners": True,
    "slowed_timers": True,
}
STR_FIELDS = (
    "type", "logo", "name", "url", "align", "custom_js", "custom_css",
    "js_unread", "userAgent", "os_override", "chrome_version",
)
NUM_FIELDS = ("position", "zoomLevel")
KNOWN_KEYS = frozenset(BOOL_DEFAULTS) | set(STR_FIELDS) | set(NUM_FIELDS) | {"id"}

TEAM_LABEL = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$")


class InputError(Exception):
    """The input (or the extra map) is not what the tool expects."""


@dataclass
class Recipe:
    recipe_id: str
    has_custom_url: bool | None  # None: capabilities unknown (user map)
    team_suffix: str | None


@dataclass
class Result:
    export: dict
    report: str
    custom_files: dict[str, str]  # file name inside <output>.custom -> text
    services: list[dict] = field(default_factory=list)


def _load_json(path: Path, what: str):
    try:
        raw = path.read_bytes()
    except OSError as exc:
        raise InputError(f"cannot read {what} {path}: {exc.strerror or exc}") from exc
    try:
        return json.loads(raw.decode("utf-8-sig"))
    except UnicodeDecodeError as exc:
        raise InputError(f"{what} {path} is not valid UTF-8") from exc
    except (json.JSONDecodeError, RecursionError) as exc:
        raise InputError(f"{what} {path} is not valid JSON: {exc}") from exc


def load_extra_map(path: Path) -> dict[str, Recipe]:
    """Read --map: {"type": "recipe-id"} or {"type": {"recipeId": ..., ...}}."""
    data = _load_json(path, "map file")
    if not isinstance(data, dict):
        raise InputError("map file must be a JSON object of type -> recipe id")
    result: dict[str, Recipe] = {}
    for key, value in data.items():
        if isinstance(value, str) and value.strip():
            recipe = Recipe(value.strip(), None, None)
        elif isinstance(value, dict) and isinstance(value.get("recipeId"), str):
            custom = value.get("hasCustomUrl")
            suffix = value.get("teamSuffix")
            if custom is not None and not isinstance(custom, bool):
                raise InputError(f"map entry {key!r}: hasCustomUrl must be true/false")
            if suffix is not None and not isinstance(suffix, str):
                raise InputError(f"map entry {key!r}: teamSuffix must be a string")
            recipe = Recipe(value["recipeId"].strip(), custom, suffix)
        else:
            raise InputError(
                f"map entry {key!r}: expected a recipe id string or an object "
                'with "recipeId"'
            )
        if not recipe.recipe_id:
            raise InputError(f"map entry {key!r}: empty recipe id")
        result[key.strip().lower()] = recipe
    return result


def _field(item: dict, index: int, name: str):
    """Typed read of one Hamsket field, with the model's default."""
    where = f"service #{index + 1}"
    if name in BOOL_DEFAULTS:
        value = item.get(name, BOOL_DEFAULTS[name])
        if not isinstance(value, bool):
            raise InputError(f"{where}: field {name!r} must be true or false")
        return value
    if name in STR_FIELDS:
        value = item.get(name, "")
        if value is None:
            value = ""
        if not isinstance(value, str):
            raise InputError(f"{where}: field {name!r} must be a string")
        return value
    value = item.get(name)
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise InputError(f"{where}: field {name!r} must be a number")
    return value


def _norm_url(url: str) -> str:
    return url.strip().rstrip("/").lower()


def _team_from_url(url: str, suffix: str) -> str | None:
    host = urlsplit(url.strip()).hostname or ""
    if not host.lower().endswith(suffix):
        return None
    label = host[: -len(suffix)]
    return label if TEAM_LABEL.match(label) else None


def _safe_name(name: str) -> str:
    cleaned = re.sub(r"[^\w .-]", "_", name).strip(" .")
    return cleaned[:60].strip(" .") or "service"


def _new_uuid(rng: random.Random | None) -> str:
    if rng is None:
        return str(uuid.uuid4())
    return str(uuid.UUID(int=rng.getrandbits(128), version=4))


def _recipe_for(type_key: str, extra: dict[str, Recipe]):
    """Return (recipe or None, Hamsket default URL, where the answer came from)."""
    builtin = {k.lower(): v for k, v in HAMSKET_TYPES.items()}
    default_url = builtin.get(type_key, ("", None))[0]
    if type_key in extra:
        return extra[type_key], default_url, "map file"
    if type_key in builtin:
        rid = builtin[type_key][1]
        if rid is None:
            return None, default_url, "built-in table"
        has_custom, suffix = RECIPE_URL_OPTIONS.get(rid, (False, None))
        return Recipe(rid, has_custom, suffix), default_url, "built-in table"
    return None, default_url, "unknown type"


def _carry_url(recipe: Recipe, url: str, default_url: str, settings: dict,
               notes: list[str]) -> bool:
    """Put a customised URL into settings as the recipe allows. False: cannot."""
    if recipe.has_custom_url is None:
        settings["customUrl"] = url
        notes.append(
            f"recipe {recipe.recipe_id!r} comes from the map file without URL "
            "options: customUrl set, Ferdium ignores it unless the recipe allows it"
        )
        return True
    if recipe.has_custom_url:
        settings["customUrl"] = url
        return True
    if recipe.team_suffix:
        team = _team_from_url(url, recipe.team_suffix)
        if team:
            settings["team"] = team
            return True
    return False


def convert(
    data,
    extra_map: dict[str, Recipe] | None = None,
    seed: int | None = None,
    output_name: str = "export.ferdium-data",
    source_name: str = "backup.json",
) -> Result:
    """Convert the parsed backup into a Result; raise InputError if malformed."""
    if not isinstance(data, list):
        raise InputError(
            "a Hamsket backup is a JSON array of services; "
            f"got {type(data).__name__}"
        )
    for i, item in enumerate(data):
        if not isinstance(item, dict):
            raise InputError(f"service #{i + 1} is not a JSON object")
        if not isinstance(item.get("type"), str) or not item["type"].strip():
            raise InputError(f"service #{i + 1}: missing or empty 'type'")

    rng = random.Random(seed) if seed is not None else None
    extra = extra_map or {}

    # Stable order: by Hamsket position; ties and missing positions by input index.
    names = (*BOOL_DEFAULTS, *STR_FIELDS, *NUM_FIELDS)
    parsed = []
    for i, item in enumerate(data):
        values = {n: _field(item, i, n) for n in names}
        position = values["position"]
        parsed.append((position if position is not None else i, i, item, values))
    parsed.sort(key=lambda row: (row[0], row[1]))

    width = max(2, len(str(max(len(parsed) - 1, 0))))
    services: list[dict] = []
    custom_files: dict[str, str] = {}
    blocks: list[str] = []
    unknown_keys: dict[str, list[int]] = {}
    fallback_types: dict[str, int] = {}

    for order, (_pos, index, item, v) in enumerate(parsed):
        notes: list[str] = []
        for key in item:
            if key not in KNOWN_KEYS:
                unknown_keys.setdefault(key, []).append(order)

        type_key = v["type"].strip().lower()
        name = v["name"].strip() or v["type"].strip()
        url = v["url"].strip()
        recipe, default_url, origin = _recipe_for(type_key, extra)

        settings: dict = {}
        recipe_id = CUSTOM_RECIPE
        if recipe is None:
            settings["customUrl"] = url
            if type_key != "custom":
                fallback_types[v["type"]] = fallback_types.get(v["type"], 0) + 1
                notes.append(
                    f"type {v['type']!r} ({origin}) has no Ferdium recipe: "
                    "imported as a custom website"
                )
            if not url or "___" in url:
                notes.append(
                    f"URL {url!r} is empty or an unresolved placeholder: "
                    "set the address in Ferdium"
                )
        else:
            recipe_id = recipe.recipe_id
            has_placeholder = "___" in default_url
            is_default = (
                not url
                or (not has_placeholder and _norm_url(url) == _norm_url(default_url))
            )
            if not is_default and not _carry_url(recipe, url, default_url, settings, notes):
                recipe_id = CUSTOM_RECIPE
                settings["customUrl"] = url
                fallback_types[v["type"]] = fallback_types.get(v["type"], 0) + 1
                notes.append(
                    f"URL {url!r} differs from the default and recipe "
                    f"{recipe.recipe_id!r} cannot take it: imported as a custom website"
                )

        user_agent = v["userAgent"].strip()
        settings.update({
            "name": name,
            "recipeId": recipe_id,
            "isEnabled": v["enabled"],
            "isMuted": v["muted"],
            "isNotificationEnabled": v["notifications"],
            "isBadgeEnabled": v["displayTabUnreadCounter"],
            "order": order,
        })
        if user_agent:
            settings["userAgentPref"] = user_agent

        stem = f"{order:0{width}d}-{_safe_name(name)}"
        for key, ext in (("custom_js", "js"), ("custom_css", "css")):
            text = v[key]
            if text.strip():
                fname = f"{stem}.{ext}"
                custom_files[fname] = text.replace("\r\n", "\n").replace("\r", "\n")
                notes.append(
                    f"{key} ({len(text)} chars) not carried: written to "
                    f"{output_name}.custom/{fname}, paste it into Ferdium by hand"
                )
        if v["custom_css_complex"]:
            notes.append("custom_css_complex is set: no Ferdium equivalent")
        if v["js_unread"].strip():
            notes.append(
                f"js_unread ({len(v['js_unread'])} chars) not carried: "
                "Ferdium recipes count unread messages themselves"
            )
        if v["align"] not in ("", "left"):
            notes.append(f"align={v['align']!r} not carried (Ferdium has one sidebar)")
        if v["zoomLevel"] not in (None, 0):
            notes.append(f"zoomLevel={v['zoomLevel']} not carried")
        if not v["tabname"]:
            notes.append("tabname=false not carried")
        if not v["includeInGlobalUnreadCounter"]:
            notes.append("includeInGlobalUnreadCounter=false not carried")
        if v["trust"]:
            notes.append("trust=true not carried")
        if not v["passive_event_listeners"]:
            notes.append("passive_event_listeners=false not carried")
        if not v["slowed_timers"]:
            notes.append("slowed_timers=false not carried")
        if v["os_override"].strip():
            notes.append(f"os_override={v['os_override']!r} not carried")
        if v["chrome_version"].strip():
            notes.append(f"chrome_version={v['chrome_version']!r} not carried")
        if type_key == "custom" and v["logo"].strip():
            notes.append("custom icon (logo) not carried: set an icon in Ferdium")

        services.append({
            "serviceId": _new_uuid(rng),
            "name": name,
            "recipeId": recipe_id,
            "settings": json.dumps(settings, ensure_ascii=False, separators=(",", ":")),
        })
        head = f"[{order}] {name}  ({v['type']} -> {recipe_id}, input #{index + 1})"
        blocks.append(head + "".join(f"\n    - {n}" for n in notes))

    lines = [
        "Hamsket -> Ferdium conversion report",
        f"Input: {source_name}",
        (
            f"Services converted: {len(services)}; "
            f"imported as custom website: {sum(fallback_types.values())}"
        ),
        "",
        (
            "NOT MIGRATED: logins, cookies and sessions. Hamsket keeps them in its "
            "own browser partitions; sign in again in every service after the import."
        ),
        "",
    ]
    if fallback_types:
        lines.append(
            "Custom website instead of a recipe: "
            + ", ".join(f"{t} x{n}" for t, n in sorted(fallback_types.items()))
        )
        lines.append("")
    if unknown_keys:
        lines.append("Unknown keys in the input (ignored):")
        for key, where in sorted(unknown_keys.items()):
            lines.append(f"    {key!r} in service(s) " + ", ".join(f"[{o}]" for o in where))
        lines.append("")
    lines.append("Per service:")
    lines.extend(blocks)
    report = "\n".join(lines) + "\n"

    export = {
        "username": "Ferdium",
        "mail": "internal@ferdium.org",
        "services": services,
        "workspaces": [],
    }
    return Result(export, report, custom_files, services)


def _write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode("utf-8"))  # UTF-8, no BOM, text already LF


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="hamsket_to_ferdium",
        description="Convert a Hamsket service backup into a Ferdium import file.",
    )
    parser.add_argument("backup", type=Path, help="hamsket-backup.json")
    parser.add_argument("-o", "--output", type=Path, default=Path("export.ferdium-data"),
                        help="Ferdium import file to write (default: export.ferdium-data)")
    parser.add_argument("--map", type=Path, dest="map_file", metavar="FILE",
                        help="JSON file with extra or overriding type -> recipe id pairs")
    parser.add_argument("--report", type=Path, metavar="FILE",
                        help="write the report here instead of printing it")
    parser.add_argument("--seed", type=int,
                        help="seed for the service ids (reproducible output)")
    args = parser.parse_args(argv)

    try:
        data = _load_json(args.backup, "backup")
        extra = load_extra_map(args.map_file) if args.map_file else None
        result = convert(
            data, extra, args.seed,
            output_name=args.output.name, source_name=args.backup.name,
        )
    except InputError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    try:
        export_text = json.dumps(result.export, ensure_ascii=False, indent=2) + "\n"
        if result.custom_files:
            custom_dir = args.output.with_name(args.output.name + ".custom")
            for fname, text in result.custom_files.items():
                _write_text(custom_dir / fname, text if text.endswith("\n") else text + "\n")
        _write_text(args.output, export_text)
        if args.report:
            _write_text(args.report, result.report)
    except OSError as exc:
        print(f"error: cannot write output: {exc.strerror or exc}", file=sys.stderr)
        return 1

    if args.report:
        print(f"{len(result.services)} service(s) written to {args.output}; "
              f"report in {args.report}")
    else:
        sys.stdout.buffer.write(result.report.encode("utf-8"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
