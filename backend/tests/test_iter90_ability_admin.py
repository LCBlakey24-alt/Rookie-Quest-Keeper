"""Optional checks for a disposable admin and member in an isolated environment."""
import os
import io
import csv
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "http://localhost:8000").rstrip("/")


def _test_session(prefix):
    email = os.getenv(prefix + "_EMAIL")
    password = os.getenv(prefix + "_PASSWORD")
    if not email or not password:
        pytest.skip("Supply disposable test credentials for this role")
    session = requests.Session()
    response = session.post(f"{BASE_URL}/api/auth/login", json={"email": email, "password": password}, timeout=30)
    assert response.status_code == 200
    data = response.json()
    session.admin_username = data["username"]
    session.admin_token = data["token"]
    session.headers.update({"Authorization": "Bearer " + session.admin_token})
    return session


@pytest.fixture(scope="module")
def admin_session():
    return _test_session("RQK_E2E")


@pytest.fixture(scope="module")
def nonadmin_session():
    return _test_session("RQK_E2E_MEMBER")


# ============ AUTH & ADMIN CHECK ============
class TestAuthAndAdminCheck:
    def test_login_returns_token_and_username(self, admin_session):
        assert isinstance(admin_session.admin_username, str) and admin_session.admin_username.strip()
        assert isinstance(admin_session.admin_token, str) and len(admin_session.admin_token) > 10

    def test_admin_check_is_true(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/admin/check", timeout=15)
        assert r.status_code == 200
        assert r.json().get("is_admin") is True

    def test_admin_check_false_for_non_admin(self, nonadmin_session):
        r = nonadmin_session.get(f"{BASE_URL}/api/admin/check", timeout=15)
        assert r.status_code == 200
        assert r.json().get("is_admin") is False


# ============ CSV EXPORT ============
class TestCsvExport:
    EXPECTED_USERS_HEADER = "username,email,created_at,character_count,owned_campaign_count,joined_campaign_count,feedback_count,review_count"
    EXPECTED_CAMPAIGNS_HEADER = "id,name,dm_user_id,system,rules_edition,setting,player_count,created_at,updated_at"

    def test_export_users_csv_ok(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/admin/export/users.csv", timeout=30)
        assert r.status_code == 200
        assert "text/csv" in r.headers.get("content-type", "").lower()
        text = r.text
        lines = text.splitlines()
        assert lines, "empty CSV response"
        assert lines[0] == self.EXPECTED_USERS_HEADER
        assert len(lines) >= 2, "no data rows in users.csv"
        # admin's own username should appear somewhere
        assert any(row[0] == admin_session.admin_username for row in csv.reader(lines[1:]))

    def test_export_campaigns_csv_ok(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/admin/export/campaigns.csv", timeout=30)
        assert r.status_code == 200
        assert "text/csv" in r.headers.get("content-type", "").lower()
        lines = r.text.splitlines()
        assert lines[0] == self.EXPECTED_CAMPAIGNS_HEADER
        # At least header present; data row optional if db has campaigns
        # Parse rest via csv reader to ensure valid
        reader = csv.reader(io.StringIO(r.text))
        rows = list(reader)
        assert rows[0] == self.EXPECTED_CAMPAIGNS_HEADER.split(",")
        for row in rows[1:]:
            assert len(row) == 9

    def test_export_users_csv_forbidden_for_non_admin(self, nonadmin_session):
        r = nonadmin_session.get(f"{BASE_URL}/api/admin/export/users.csv", timeout=15)
        assert r.status_code in (401, 403)

    def test_export_campaigns_csv_forbidden_for_non_admin(self, nonadmin_session):
        r = nonadmin_session.get(f"{BASE_URL}/api/admin/export/campaigns.csv", timeout=15)
        assert r.status_code in (401, 403)

    def test_export_users_csv_unauthenticated(self):
        r = requests.get(f"{BASE_URL}/api/admin/export/users.csv", timeout=15)
        assert r.status_code in (401, 403)


class TestRetiredSupportLogin:
    def test_even_admin_cannot_sign_in_as_a_member(self, admin_session):
        response = admin_session.post(f"{BASE_URL}/api/admin/users/fixture/impersonate", timeout=15)
        assert response.status_code == 403
        assert "token" not in response.json()

    def test_member_cannot_issue_a_session(self, nonadmin_session):
        response = nonadmin_session.post(f"{BASE_URL}/api/admin/users/fixture/impersonate", timeout=15)
        assert response.status_code in (401, 403)

    def test_unauthenticated_request_is_denied(self):
        response = requests.post(f"{BASE_URL}/api/admin/users/fixture/impersonate", timeout=15)
        assert response.status_code in (401, 403)


# ============ REGRESSION ============
class TestRegression:
    def test_get_characters(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/characters", timeout=15)
        assert r.status_code == 200
        assert isinstance(r.json(), list)

    def test_get_campaigns(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/campaigns", timeout=15)
        assert r.status_code == 200
        assert isinstance(r.json(), list)

    def test_admin_users_list(self, admin_session):
        r = admin_session.get(f"{BASE_URL}/api/admin/users", timeout=15)
        assert r.status_code == 200
        data = r.json()
        # accept either list or dict with users key
        users = data if isinstance(data, list) else data.get("users", [])
        assert isinstance(users, list)
        assert any(u.get("username") == admin_session.admin_username for u in users)

    def test_levelup_options_still_works(self, admin_session):
        """Regression from iter89."""
        cid = os.getenv("RQK_E2E_CHARACTER_ID")
        if not cid:
            pytest.skip("Supply a disposable character id")
        r = admin_session.get(f"{BASE_URL}/api/characters/{cid}/level-up-options?target_level=2", timeout=30)
        # Accept 200 (has options) or 404 (char was deleted)
        assert r.status_code in (200, 404)
