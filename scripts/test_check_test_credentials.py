"""Regression tests for the test-credentials CI guard.

The strings below are synthetic examples, not live credentials.
"""
import importlib.util
import unittest
from pathlib import Path

module_path = Path(__file__).with_name("check_test_credentials.py")
spec = importlib.util.spec_from_file_location("credential_guard", module_path)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class TestCredentialGuard(unittest.TestCase):
    def test_rejects_literal_login_pair_without_printing_values(self):
        source = '/auth/login\nEMAIL = "sample@example.com"\nPASSWORD = "SAMPLE_PASS_XYZ"'
        findings = guard.scan_text(source)
        self.assertIn("literal login email/password pair", findings)
        self.assertNotIn("SAMPLE_PASS_XYZ", str(findings))

    def test_rejects_nonempty_js_fallback(self):
        source = "const password = process.env.RQK_E2E_PASSWORD || 'EXAMPLE_SECRET';"
        self.assertIn("nonempty E2E credential fallback", guard.scan_text(source))

    def test_rejects_nonempty_python_fallback(self):
        source = 'password = os.getenv("RQK_E2E_PASSWORD", "EXAMPLE_SECRET")'
        self.assertIn("nonempty E2E credential fallback", guard.scan_text(source))

    def test_rejects_runtime_email_paired_with_a_literal_password(self):
        source = '''
        email = os.getenv("RQK_E2E_EMAIL", "")
        ADMIN_PASSWORD = "SYNTHETIC_SOURCE_PASSWORD"
        requests.post('/auth/login', json={'email': email, 'password': ADMIN_PASSWORD})
        '''
        findings = guard.scan_text(source)
        self.assertIn("runtime E2E email paired with source password", findings)
        self.assertNotIn("SYNTHETIC_SOURCE_PASSWORD", str(findings))

    def test_rejects_personal_mailbox_even_inside_comment(self):
        source = "# old admin login: someone@outlook.com"
        self.assertIn("personal mailbox address in test source", guard.scan_text(source))

    def test_rejects_key_shaped_provider_secret_without_value_in_report(self):
        secret = "re_" + "A" * 25
        findings = guard.scan_text("password = '" + secret + "'")
        self.assertIn("possible Resend secret", findings)
        self.assertNotIn(secret, str(findings))

    def test_accepts_empty_defaults_or_protected_runtime_environment(self):
        source = """
        const email = process.env.RQK_E2E_EMAIL || '';
        const password = process.env.RQK_E2E_PASSWORD ?? "";
        username = os.getenv("RQK_E2E_EMAIL", "")
        password = os.getenv("RQK_E2E_PASSWORD", "")
        """
        self.assertEqual([], guard.scan_text(source))

    def test_accepts_disposable_registration_credentials(self):
        source = """email = f"player_{uuid4().hex}@example.com"
password = "test-only-randomized"
requests.post('/auth/register', json={'email': email, 'password': password})
"""
        self.assertEqual([], guard.scan_text(source))

class TestCredentialGuardScope(unittest.TestCase):
    def test_scans_every_tracked_text_file_except_its_own_tests(self):
        files = {str(p.relative_to(guard.ROOT)) for p in guard.files_to_check()}
        self.assertIn("frontend/src/components/AuthPage.test.js", files)
        self.assertIn(".github/workflows/build-check.yml", files)
        self.assertIn("README.md", files)
        self.assertIn("frontend/public/index.html", files)
        self.assertIn("frontend/src/App.css", files)
        self.assertNotIn("scripts/test_check_test_credentials.py", files)

    def test_mocked_api_marker_matches_jest_api_client_mock(self):
        self.assertTrue(guard.MOCKED_API.search("jest.mock('@/lib/apiClient', () => ({}))"))
        self.assertFalse(guard.MOCKED_API.search("import apiClient from '@/lib/apiClient';"))


if __name__ == "__main__":
    unittest.main()
