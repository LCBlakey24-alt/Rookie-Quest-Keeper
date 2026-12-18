import unittest
from unittest.mock import patch

import verify_backend_release as release


class ReleaseCheckTests(unittest.TestCase):
    def setUp(self):
        self.health = {"status": "healthy", "revision": "0123456789ab"}
        self.ready = {"status": "ready", "database": "available"}

    @patch.object(release, "read_status")
    @patch.object(release, "backend_tree", return_value="same-files")
    def test_frontend_only_commit_accepts_different_live_revision(self, tree, read):
        read.side_effect = [self.health, self.ready] * 2
        self.assertEqual(release.verify(0), 0)
        tree.assert_any_call("0123456789ab")
        for origin in release.ORIGINS:
            read.assert_any_call(origin + "/api/health")
            read.assert_any_call(origin + "/api/ready")

    @patch.object(release, "read_status")
    @patch.object(release, "backend_tree")
    def test_healthy_but_stale_proxy_fails(self, tree, read):
        read.side_effect = [self.health, self.ready, self.health]
        tree.side_effect = ["new", "new", "old"]
        self.assertEqual(release.verify(0), 1)

    @patch.object(release, "read_status")
    @patch.object(release, "backend_tree", return_value="same-files")
    def test_missing_or_invalid_revision_never_reaches_git(self, tree, read):
        read.side_effect = [{"status": "healthy"}, {"status": "healthy", "revision": "--help"}]
        self.assertEqual(release.verify(0), 1)
        tree.assert_called_once_with("HEAD")

    @patch.object(release, "read_status")
    @patch.object(release, "backend_tree", return_value="same-files")
    def test_bad_readiness_and_unavailable_endpoint_fail(self, tree, read):
        read.side_effect = [self.health, {"status": "ready"}, TimeoutError()]
        self.assertEqual(release.verify(0), 1)

    @patch.object(release.time, "sleep")
    @patch.object(release, "read_status")
    @patch.object(release, "backend_tree", return_value="same-files")
    def test_transient_failure_rechecks_both_origins(self, tree, read, sleep):
        read.side_effect = [TimeoutError(), self.health, self.ready] + [self.health, self.ready] * 2
        self.assertEqual(release.verify(60), 0)
        sleep.assert_called_once_with(30)
