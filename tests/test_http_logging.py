import errno
import io
import sys
import unittest
from unittest.mock import patch

from server.http import Handler
from server.util import log


class BrokenOutput:
    def __init__(self, *, on_flush=False, error=None):
        self.on_flush = on_flush
        self.error = error or BrokenPipeError(errno.EPIPE, "closed pipe")
        self.closed = False

    def write(self, value):
        if not self.on_flush:
            raise self.error
        return len(value)

    def flush(self):
        if self.on_flush:
            raise self.error


class HttpLoggingTests(unittest.TestCase):
    def response(self, stdout, stderr, code=200, *, broken_response=False):
        # The actual handler and inherited send_response/log_request path;
        # intentionally no listener, real connection, or filesystem read.
        handler = Handler.__new__(Handler)
        handler.requestline = "GET /index.html?token=synthetic-token HTTP/1.1"
        handler.request_version = "HTTP/1.1"
        handler.command = "GET"
        handler.client_address = ("127.0.0.1", 1)
        handler.wfile = BrokenOutput() if broken_response else io.BytesIO()
        with patch.object(sys, "stdout", stdout), patch.object(sys, "stderr", stderr):
            handler.send_response(code)
            handler.send_header("Content-Length", "0")
            handler.end_headers()
        return handler.wfile.getvalue()

    def test_healthy_logging_only_stdout_and_redaction(self):
        stdout, stderr = io.StringIO(), io.StringIO()
        wire = self.response(stdout, stderr)
        self.assertTrue(wire.startswith(b"HTTP/1.1 200 OK\r\n"))
        self.assertIn("token=[redacted]", stdout.getvalue())
        self.assertNotIn("synthetic-token", stdout.getvalue())
        self.assertEqual(stderr.getvalue(), "")
        self.assertTrue(wire.endswith(b"\r\n\r\n"))

    def test_broken_write_and_flush_fallback_to_stderr_before_headers(self):
        for output in (BrokenOutput(), BrokenOutput(on_flush=True),
                       BrokenOutput(error=OSError(errno.EBADF, "invalid handle"))):
            with self.subTest(output=output):
                stderr = io.StringIO()
                wire = self.response(output, stderr)
                self.assertTrue(wire.startswith(b"HTTP/1.1 200 OK\r\n"))
                self.assertIn("token=[redacted]", stderr.getvalue())
                self.assertNotIn("synthetic-token", stderr.getvalue())

    def test_closed_or_absent_stdout_and_both_outputs_unavailable(self):
        closed = io.StringIO()
        closed.close()
        for stdout, stderr in ((closed, io.StringIO()), (None, io.StringIO()),
                               (BrokenOutput(), BrokenOutput()), (closed, closed),
                               (None, None)):
            with self.subTest(stdout=stdout, stderr=stderr):
                wire = self.response(stdout, stderr, 404)
                self.assertTrue(wire.startswith(b"HTTP/1.1 404 Not Found\r\n"))
                self.assertTrue(wire.endswith(b"\r\n\r\n"))

    def test_detached_windows_pipe_and_concurrent_close_during_write(self):
        invalid = OSError("invalid inherited Windows handle")
        invalid.winerror = 6
        stderr = io.StringIO()
        self.assertTrue(self.response(BrokenOutput(error=invalid), stderr).startswith(b"HTTP/1.1 200"))
        class Closing:
            closed = False
            def write(self, value):
                self.closed = True
                raise ValueError("I/O operation on closed file")
        self.assertTrue(self.response(Closing(), io.StringIO()).startswith(b"HTTP/1.1 200"))

    def test_real_response_socket_error_and_unexpected_logging_errors_propagate(self):
        with self.assertRaises(BrokenPipeError):
            self.response(io.StringIO(), io.StringIO(), broken_response=True)
        for error in (OSError(errno.EACCES, "unexpected access denial"), ValueError("unexpected value")):
            with self.subTest(error=error), patch.object(sys, "stdout", BrokenOutput(error=error)), patch.object(sys, "stderr", io.StringIO()):
                with self.assertRaises(type(error)):
                    log("test-only message")


if __name__ == "__main__":
    unittest.main()
