#!/usr/bin/env python3
"""Lossless compaction of old standalone SQLite backups; never touch live data."""
import gzip
import hashlib
import os
import shutil
import sqlite3
import stat
import subprocess
import tempfile
from contextlib import closing
from pathlib import Path

MIB = 1024 * 1024
RESERVE = 256 * MIB


def need(ok, message):
    if not ok:
        raise RuntimeError(message)


def ro(file, immutable=False):
    return sqlite3.connect(file.as_uri() + '?mode=ro' + ('&immutable=1' if immutable else ''), uri=True, timeout=30)


def requirement(root, db, ledger):
    with closing(ro(db)) as c:
        size = c.execute('PRAGMA page_count').fetchone()[0] * c.execute('PRAGMA page_size').fetchone()[0]
    ledger_size = sum(p.stat().st_size for p in ledger.rglob('*') if p.is_file() and not p.is_symlink())
    return size + ledger_size + 1024 * MIB + 128 * MIB


def candidate(root, file):
    try:
        s = file.lstat()
        return (file.resolve() == file and file.parent.resolve() == file.parent
                and stat.S_ISREG(s.st_mode) and s.st_nlink == 1 and s.st_size > 0
                and s.st_dev == root.stat().st_dev and not any(os.path.lexists(str(file) + ext)
                for ext in ('-wal', '-shm', '-journal', '.gz')))
    except OSError:
        return False


def verified(file):
    try:
        with closing(ro(file, immutable=True)) as c:
            c.execute('PRAGMA cache_size=-8192')
            return c.execute('PRAGMA quick_check').fetchall() == [('ok',)]
    except sqlite3.Error:
        return False


def signature(file):
    s = file.lstat()
    return s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns


def sync_directory(directory):
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def compact(root, file):
    need(candidate(root, file), 'BACKUP_CHANGED ' + str(file))
    original = signature(file)
    need(verified(file), 'BACKUP_NOT_VERIFIED ' + str(file))
    dest = file.with_name(file.name + '.gz')
    fd, name = tempfile.mkstemp(prefix='.' + file.name + '.', suffix='.tmp', dir=file.parent)
    tmp = Path(name)
    digest = hashlib.sha256()
    try:
        with os.fdopen(fd, 'wb') as out, file.open('rb') as src:
            with gzip.GzipFile(filename='', fileobj=out, mode='wb', compresslevel=1, mtime=0) as zipped:
                while True:
                    chunk = src.read(MIB)
                    if not chunk:
                        break
                    need(shutil.disk_usage(root).free > RESERVE + 2 * MIB, 'COMPRESSION_SPACE_TOO_LOW')
                    digest.update(chunk)
                    zipped.write(chunk)
            out.flush()
            os.fsync(out.fileno())
        need(tmp.stat().st_size < original[2], 'COMPRESSION_NOT_SMALLER')
        checked = hashlib.sha256()
        with gzip.open(tmp, 'rb') as src:
            for chunk in iter(lambda: src.read(MIB), b''):
                checked.update(chunk)
        need(checked.digest() == digest.digest(), 'COMPRESSED_HASH_MISMATCH')
        need(signature(file) == original and candidate(root, file), 'BACKUP_CHANGED')
        # Publish without overwriting an existing archive, and sync it
        # before unlinking the redundant uncompressed representation.
        os.link(tmp, dest)
        tmp.unlink()
        sync_directory(file.parent)
        need(signature(file) == original, 'BACKUP_CHANGED_BEFORE_COMPACTION')
        file.unlink()
        sync_directory(file.parent)
        print('BACKUP_COMPRESSED_VERIFIED', str(dest), 'saved_mib=' + str((original[2] - dest.stat().st_size) // MIB), 'sha256=' + digest.hexdigest(), flush=True)
    finally:
        tmp.unlink(missing_ok=True)


def prepare_space(root, db, ledger, required=None):
    need(root.resolve() == root and root.is_dir() and db.is_file() and ledger.is_dir(), 'PATH_CHECK_FAILED')
    required = requirement(root, db, ledger) if required is None else required
    def enough():
        free = shutil.disk_usage(root).free
        print('DISK_SPACE_MIB', 'available=' + str(free // MIB), 'required=' + str((required + MIB - 1) // MIB), flush=True)
        return free > required
    if enough():
        return
    files = sorted((p for p in root.glob('*/*.sqlite')
                    if p.name in ('checkpoints.sqlite', 'after-stop.sqlite', 'before-stop.sqlite')
                    and candidate(root, p)), key=lambda p: p.stat().st_mtime_ns, reverse=True)
    # Retain a complete verified standalone database in its original
    # path. Existing archives and all other backup files are untouched.
    keep = next((p for p in files if verified(p)), None)
    need(keep is not None, 'NO_VERIFIED_UNCOMPRESSED_BACKUP')
    print('RETAIN_UNCOMPRESSED', keep, flush=True)
    for p in reversed(files):
        if p == keep:
            continue
        if not verified(p):
            print('SKIP_UNVERIFIED', p, flush=True)
            continue
        compact(root, p)
        if enough():
            return
    need(enough(), 'INSUFFICIENT_SPACE_AFTER_COMPACTION')


def main():
    need(os.geteuid() == 0, 'RUN_AS_ROOT')
    app = Path('/opt/regionalresearch')
    # Check that the already downloaded recovery installer is unchanged.
    updater = Path('/root/regionalresearch-recover-ryazan-receipt.sh')
    blob = subprocess.check_output(['git', 'hash-object', '--no-filters', str(updater)], text=True, cwd='/root').strip()
    need(blob == 'ad59a7a73ba4d542e6e8a4d60f7287388071bd8c', 'RECOVERY_INSTALLER_CHANGED')
    prepare_space(Path('/var/backups/regionalresearch'), app / 'data/checkpoints.sqlite', app / 'data/saby-native-exports')
    print('BACKUP_SPACE_READY', flush=True)


if __name__ == '__main__':
    main()
