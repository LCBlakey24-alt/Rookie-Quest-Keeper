"""Synthetic checks for minimising support records during intake and review."""
import asyncio
import os
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException
from routes import admin, admin_audit, admin_feedback


MARKER = os.urandom(18).hex()
CRASH = {
    'category': 'bug',
    'area': 'app-error-boundary',
    'title': 'App error RQK-A42BC',
    'message': f'Error code: RQK-A42BC\n\nPage: /tv#{MARKER}\n\nComponent stack:\n{MARKER}',
    'page_path': f'/characters/{MARKER}?state={MARKER}',
}


class Records:
    def __init__(self, item):
        self.row = item
        self.insert_one = AsyncMock(return_value=SimpleNamespace(acknowledged=True))
        self.update_one = AsyncMock(return_value=SimpleNamespace(acknowledged=True, matched_count=1))
        self.find_one = AsyncMock(return_value=item)
        self.find = Mock(return_value=self)

    def sort(self, *_args):
        return self

    async def to_list(self, _limit):
        return [self.row]

    async def __aiter__(self):
        yield self.row


@pytest.fixture
def reports(monkeypatch):
    records = Records(dict(CRASH, id='fixture', username='Rook'))
    database = SimpleNamespace(
        site_settings=SimpleNamespace(find_one=AsyncMock(return_value=None)),
        improvement_feedback=records, admin_audit_log=records,
    )
    for module in (admin, admin_feedback, admin_audit):
        monkeypatch.setattr(module, 'db', database)
        monkeypatch.setattr(module, 'verify_admin', AsyncMock())
    return records


def submit(**changes):
    payload = admin.ImprovementFeedbackCreate(**{**CRASH, **changes})
    return asyncio.run(admin.create_improvement_feedback(payload, username='Rook'))


def test_legacy_report_contains_only_a_support_reference(reports):
    receipt = submit()
    saved = reports.insert_one.await_args.args[0]
    assert saved['username'] == 'Rook' and receipt['id'] == saved['id']
    for item in (saved, receipt):
        assert MARKER not in repr(item)
        assert 'RQK-A42BC' in item['message']
        assert item['page_path'] == ''
    assert MARKER not in repr(submit(title='App error ' + MARKER))


@pytest.mark.parametrize(('path', 'expected'), [
    ('/characters/' + MARKER, '/characters'), ('/home?private=' + MARKER, '/home'),
    ('/gm-screen/' + MARKER + '#scene', '/gm-screen'), ('/account', '/account'),
    ('/tv/' + MARKER, ''), ('/reset-password#' + MARKER, ''),
    ('/unknown/' + MARKER, ''), ('https://example.invalid/' + MARKER, ''),
])
def test_ordinary_feedback_keeps_the_writers_words_and_only_the_section(reports, path, expected):
    text = 'A longer description of the problem'
    reply = submit(area='character sheet', message=text, title='My feedback', page_path=path)
    assert reply['message'] == text and reply['page_path'] == expected
    assert MARKER not in repr(reports.insert_one.await_args)


def test_a_missing_write_receipt_cannot_signal_success(reports):
    reports.insert_one.return_value = SimpleNamespace(acknowledged=False)
    with pytest.raises(HTTPException) as failure:
        submit()
    assert failure.value.status_code == 503


def test_existing_reports_remain_unchanged_but_lists_edits_and_csv_do_not_repeat_private_text(reports):
    async def run():
        for module in (admin, admin_feedback):
            result = await module.admin_get_feedback(username='Staff')
            assert MARKER not in repr(result) and 'RQK-A42BC' in repr(result)
            module.verify_admin.assert_awaited_once_with('Staff')
        result = await admin.admin_update_feedback(
            'fixture', admin.ImprovementFeedbackUpdate(status='reviewing'), username='Staff')
        assert MARKER not in repr(result) and 'RQK-A42BC' in repr(result)
        response = await admin_feedback.admin_export_feedback_csv(username='Staff')
        text = ''.join([chunk async for chunk in response.body_iterator])
        assert MARKER not in text and 'RQK-A42BC' in text
        assert reports.row['message'] == CRASH['message']
    asyncio.run(run())


@pytest.mark.parametrize('area', ['feedback', 'testing_notes'])
def test_feedback_administration_does_not_copy_descriptions_into_audit_history(reports, area):
    record = dict(area=area, action='Feedback deleted', target_id='fixture', target_label=MARKER, detail=MARKER)
    entry = asyncio.run(admin_audit.create_admin_audit_log(
        admin_audit.AuditLogCreate(**record), username='Staff'))
    for result in (entry, reports.insert_one.await_args.args[0], admin_audit.safe_audit_entry(record)):
        assert MARKER not in repr(result)
        assert result['action'] == 'Feedback deleted' and result['target_id'] == 'fixture'
    assert record['detail'] == MARKER
