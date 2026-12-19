"""Shared checks for the original invite links and character join codes."""
from datetime import datetime, timezone

from fastapi import HTTPException


def ensure_invite_usable(invite: dict) -> None:
    expires = invite.get('expires_at')
    if expires is not None:
        try:
            # Dates saved by the original server were naive UTC.
            cutoff = datetime.fromisoformat(expires)
            if cutoff.tzinfo is None:
                cutoff = cutoff.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail='Invalid invite expiry') from None
        if cutoff <= datetime.now(timezone.utc):
            raise HTTPException(status_code=400, detail='Invite has expired')
    if invite.get('max_uses') and invite.get('uses', 0) >= invite['max_uses']:
        raise HTTPException(status_code=400, detail='Invite has reached max uses')


def requested_membership_status(campaign: dict) -> str:
    if campaign.get('join_code_enabled', True) is not True:
        raise HTTPException(status_code=403, detail='This campaign join code is currently disabled')
    return 'active' if campaign.get('join_mode') == 'auto_accept' else 'pending'
