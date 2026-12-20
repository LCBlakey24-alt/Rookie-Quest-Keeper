"""Focused admin feedback reads and exports with feedback/testing separation."""
from typing import Optional

from fastapi import APIRouter, Depends

from config import db
from utils.admin_csv import admin_csv
from utils.feedback_privacy import safe_feedback
from utils.admin_identity import require_admin
from utils.auth import get_current_user

router = APIRouter()


testing_note_query = {
    '$or': [
        {'category': 'testing'},
        {'area': {'$in': ['testing', 'mobile-testing']}},
        {'title': {'$regex': r'\[test\]', '$options': 'i'}},
    ]
}

user_feedback_query = {
    '$nor': [
        {'category': 'testing'},
        {'area': {'$in': ['testing', 'mobile-testing']}},
        {'title': {'$regex': r'\[test\]', '$options': 'i'}},
    ]
}


async def verify_admin(username: str):
    await require_admin(username)


def build_feedback_query(status_filter: Optional[str] = None, kind: str = "all") -> dict:
    query = {}
    if kind == "feedback":
        query.update(user_feedback_query)
    elif kind == "testing":
        query.update(testing_note_query)

    if status_filter and status_filter != 'all':
        query['status'] = status_filter
    return query


@router.get("/admin/feedback")
async def admin_get_feedback(status_filter: Optional[str] = None, kind: str = "all", username: str = Depends(get_current_user)):
    """Admin-only list of feedback, optionally separated into user feedback or testing notes."""
    await verify_admin(username)
    query = build_feedback_query(status_filter, kind)
    items = await db.improvement_feedback.find(query, {'_id': 0}).sort('created_at', -1).to_list(300)
    return [safe_feedback(item) for item in items]


@router.get("/admin/export/feedback.csv")
async def admin_export_feedback_csv(kind: str = "feedback", username: str = Depends(get_current_user)):
    """Admin-only CSV export for user feedback by default, or testing/all when requested."""
    await verify_admin(username)
    query = build_feedback_query('all', kind)
    filename = "rook-feedback.csv" if kind == "feedback" else "rook-testing-notes.csv" if kind == "testing" else "rook-feedback-all.csv"

    columns = ("id", "created_at", "username", "category", "area", "priority", "status",
               "page_path", "title", "message", "admin_notes")
    fields = {**dict.fromkeys(columns, 1), "_id": 0}
    records = db.improvement_feedback.find(query, fields).sort('created_at', -1)
    return admin_csv(filename, columns, (safe_feedback(item) async for item in records))
