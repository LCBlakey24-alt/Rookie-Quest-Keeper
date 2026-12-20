"""Data minimisation for web feedback, including clients with older cached bundles."""
import re


CRASH_AREA = "app-error-boundary"
CRASH_TITLE = re.compile(r"App error (RQK-[A-Z0-9]{1,12})")
# Keep a general screen for triage. No record identifiers, credentials or query strings.
SCREENS = frozenset({
    "home", "account", "characters", "campaign", "campaigns", "combat", "player",
    "homebrew", "uploads", "admin", "gm-screen", "gm-second-screen",
})


def feedback_page(path):
    if not isinstance(path, str) or not path.startswith('/'):
        return ''
    section = re.split(r'[/#?]', path[1:], maxsplit=1)[0]
    return '/' + section if section in SCREENS else ''


def safe_feedback(record):
    """Return a copy safe for storage, admin lists, mutation receipts and CSV."""
    item = dict(record)
    item.pop('_id', None)
    item['page_path'] = feedback_page(item.get('page_path'))
    if item.get('area') == CRASH_AREA:
        # Never forward the old message. It could contain a full link,
        # browser details, exception text and multiple stack traces.
        match = CRASH_TITLE.fullmatch(str(item.get('title', '')))
        reference = match[1] if match else None
        item.update(
            title=f'App error {reference}' if reference else 'App error',
            message='Keeper could not display a screen. ' + (
                f'Error code {reference}.' if reference else 'No error code available.'
            ),
            page_path='',
        )
    return item
