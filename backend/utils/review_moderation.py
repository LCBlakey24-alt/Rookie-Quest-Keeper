"""Shared criteria for counting and presenting public reviews."""
from fastapi import HTTPException

# Legacy auto-approval flags alone never demonstrate a moderation decision.
PUBLIC_REVIEW = {
    "is_approved": True,
    "is_featured": True,
    "moderated_at": {"$type": "string", "$ne": ""},
}


def review_version(review_id, expected_revision):
    # Old records start at "initial" without a bulk migration. Edits and
    # moderation both advance the revision in the very same database write.
    if not expected_revision:
        raise HTTPException(status_code=409, detail="Refresh the review before deciding.")
    return {"id": review_id, "revision": None if expected_revision == "initial" else expected_revision}


def require_current_review(matched):
    if matched != 1:
        raise HTTPException(status_code=409, detail="Review changed. Refresh and read it again.")
