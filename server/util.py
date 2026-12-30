"""Мелочи, общие для подсистем: журнал и безопасная запись JSON."""
import errno
import json
import os
import sys
import tempfile


def log(msg):
    """Строка в stdout: журнал сервера больше не пишется в корень репозитория."""
    line = msg if msg.endswith("\n") else msg + "\n"
    stdout = sys.stdout
    if _try_log_stream(stdout, line):
        return
    # A detached launcher may leave either/both standard outputs closed.
    # Do not turn the access-log write into an aborted HTTP response.
    if sys.stderr is not stdout:
        _try_log_stream(sys.stderr, line)


def _try_log_stream(stream, line):
    if stream is None or getattr(stream, "closed", False):
        return False
    try:
        stream.write(line)
        stream.flush()
        return True
    except ValueError:
        # A stream can close between the initial check and the write/flush.
        if getattr(stream, "closed", False):
            return False
        raise
    except OSError as err:
        # Closed/broken OS pipe or invalid inherited handle, not arbitrary
        # logging errors and never an error from the actual HTTP socket.
        if (isinstance(err, BrokenPipeError)
                or err.errno in (errno.EPIPE, errno.EBADF)
                or getattr(err, "winerror", None) in (6, 109, 232, 233)):
            return False
        raise


def write_atomic(path, text):
    """Через временный файл: оборванная запись не оставит половину JSON."""
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(path)), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def read_json_file(path):
    """JSON из файла; нет файла или битый JSON — ValueError с именем файла."""
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError) as err:
        raise ValueError("%s: %s" % (os.path.basename(path), err)) from err
