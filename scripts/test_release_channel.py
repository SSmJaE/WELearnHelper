import hashlib
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import release_channel as ch
from check_distribution import validate


def script(version):
    return ("// ==UserScript==\n// @name WELearn网课助手\n// @namespace " + ch.WEB
            + "\n// @version " + version + "\n// ==/UserScript==\n").encode()


class TestChannel(unittest.TestCase):
    def test_channel_wrapper(self):
        source = script("1.3.0")
        meta = b"// @downloadURL https://update.greasyfork.org/scripts/398601/test.user.js\n" \
               b"// @updateURL https://update.greasyfork.org/scripts/398601/test.meta.js\n"
        decorated = source.replace(b"// ==/UserScript==", meta+b"// ==/UserScript==")
        validate("Greasy Fork", decorated, source, "v1.3.0")
        for body in (decorated+b"alert(1)", decorated.replace(b"398601", b"1234"),
                     decorated.replace(b"1.3.0", b"1.2.0")):
            with self.assertRaises(ValueError):
                validate("Greasy Fork", body, source, "v1.3.0")
        with self.assertRaises(ValueError):
            validate("ScriptCat", decorated, source, "v1.3.0")

    def test_guard(self):
        data = script("1.3.0")
        asset = {"size": len(data), "digest": "sha256:" + hashlib.sha256(data).hexdigest()}
        for prev, expected in ((None, "initialize"), (data, "unchanged"), (script("1.2.9"), "advance")):
            self.assertEqual(ch.decide("v1.3.0", asset, data, prev), expected)
        for prev in (script("1.4.0"), data+b" ", b"unexpected"):
            with self.assertRaises(ValueError):
                ch.decide("v1.3.0", asset, data, prev)
        with self.assertRaises(ValueError):
            ch.decide("v1.3.0", asset, data+b" ", None)
        with self.assertRaises(ValueError):
            ch.decide("v1.3.1", asset, data, None)

    def test_git(self):
        with tempfile.TemporaryDirectory() as temp:
            repo = Path(temp)
            remote = str(repo / "remote.git")
            subprocess.run(["git", "init", "-q", "--bare", remote], check=True)
            subprocess.run(["git", "init", "-q", str(repo / "work")], check=True)
            with patch.object(ch, "ROOT", repo / "work"), patch.object(ch, "GIT", remote):
                self.assertIsNone(ch.head())
                for tag in ("1.2.0", "1.3.0"):
                    data = script(tag)
                    commit = ch.publish(ch.head(), data, "v"+tag)
                    ch.git("push", remote, commit + ":" + ch.BRANCH)
                    self.assertEqual(ch.read(ch.head()), data)
                self.assertFalse(ch.git("status", "--porcelain"))


if __name__ == "__main__":
    unittest.main()
