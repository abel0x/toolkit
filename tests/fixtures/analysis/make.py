#!/usr/bin/env python3
"""Make the archives tests/analysis-vectors.mjs reads, and expected.json: what
Python's zipfile, tarfile and gzip modules find in them.

    python3 tests/fixtures/analysis/make.py

Needs Info-ZIP zip, GNU tar and bsdtar (libarchive). The archives come from
those programs, so the reader is tested against files it had no part in
making. They stay in the repository: the programs' output changes between
versions, and this script is only needed to add one.
"""
import gzip
import hashlib
import io
import json
import os
import struct
import subprocess
import tarfile
import tempfile
import warnings
import zipfile
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
STAMP = 1767225600 + 3723  # 2026-01-01 01:02:03 UTC
ENV = {**os.environ, 'TZ': 'UTC', 'LC_ALL': 'C.UTF-8'}


def out(name):
    return os.path.join(HERE, name)


def write(name, data):
    with open(out(name), 'wb') as handle:
        handle.write(data)


def read(name):
    with open(out(name), 'rb') as handle:
        return handle.read()


def run(args, cwd, **options):
    subprocess.run(args, cwd=cwd, env=ENV, check=True, stdout=options.pop('stdout', subprocess.DEVNULL), **options)


def tree(folder):
    """A small folder with every kind of thing an archive can hold."""
    files = {
        'readme.txt': b'Hello, archive.\n',
        'empty.txt': b'',
        'data/repeat.txt': b'The same line again.\n' * 400,
        'data/noise.bin': b''.join(hashlib.sha256(bytes([n])).digest() for n in range(40)),
        'data/T\u00fcrk\u00e7e \u015feker.txt': '\u011f\u00fc\u015f\u0131\u00f6\u00e7\n'.encode(),
        'long/' + 'folder-with-a-long-name/' * 5 + 'and-a-file-with-a-long-name-too.txt': b'deep\n',
    }
    for name, data in files.items():
        path = os.path.join(folder, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as handle:
            handle.write(data)
        os.chmod(path, 0o644)
    os.chmod(os.path.join(folder, 'readme.txt'), 0o755)
    os.symlink('../readme.txt', os.path.join(folder, 'data', 'link.txt'))
    for root, names, leaves in os.walk(folder, topdown=False):
        for name in names + leaves:
            os.utime(os.path.join(root, name), (STAMP, STAMP), follow_symlinks=False)
    os.utime(folder, (STAMP, STAMP))


def zip_info(name, **fields):
    info = zipfile.ZipInfo(name, (2026, 1, 1, 1, 2, 2))
    info.external_attr = 0o100644 << 16
    info.create_system = 3
    info.compress_type = zipfile.ZIP_DEFLATED
    for key, value in fields.items():
        setattr(info, key, value)
    return info


def make_zip(name, entries, comment=b'', prefix=b''):
    data = io.BytesIO()
    data.write(prefix)
    with zipfile.ZipFile(data, 'a' if prefix else 'w') as archive:
        archive.comment = comment
        for info, content in entries:
            archive.writestr(info, content)
    write(name, data.getvalue())


def tar_header(name, size=0, kind=b'0', mode=b'0000644', link=b'', magic=b'ustar\x0000', number=None, prefix=b''):
    size_field = number if number is not None else b'%011o\0' % size
    block = (name.ljust(100, b'\0') + mode + b'\0' + b'0001750\0' + b'0001750\0' + size_field + b'%011o\0' % STAMP
             + b'        ' + kind + link.ljust(100, b'\0') + magic.ljust(8, b'\0') + bytes(80) + prefix.ljust(155, b'\0')).ljust(512, b'\0')
    return block[:148] + b'%06o\0 ' % sum(block) + block[156:]


def padded(data):
    return data + bytes(-len(data) % 512)


def pax_record(text):
    length = next(n for n in range(100) if n == len(str(n)) + len(text) + 2)
    return b'%d %s\n' % (length, text)


def make_archives(folder):
    run(['zip', '-q', '-r', '-X', '--symlinks', out('infozip.zip'), '.'], folder)
    run(['zip', '-q', '-r', '--symlinks', '-0', out('infozip-stored.zip'), 'readme.txt', 'data'], folder)
    # Written to a pipe: sizes come after the data, in descriptors.
    with open(out('streamed.zip'), 'wb') as handle:
        run(['bsdtar', '--format', 'zip', '-cf', '-', 'readme.txt', 'data', 'empty.txt'], folder, stdout=handle)
    with open(out('streamed64.zip'), 'wb') as handle:
        run('cat data/repeat.txt | zip -q -fz- - -', folder, stdout=handle, shell=True)
    run(['zip', '-q', '-P', 'secret', out('encrypted.zip'), 'readme.txt', 'data/repeat.txt'], folder)
    for bits in (128, 256):
        with open(out(f'aes{bits}.zip'), 'wb') as handle:
            run(['bsdtar', '--format', 'zip', '--options', f'zip:encryption=aes{bits}', '--passphrase', 'secret', '-cf', '-', 'readme.txt'], folder, stdout=handle)
    with zipfile.ZipFile(out('methods.zip'), 'w') as archive:
        for name, method in (('stored.txt', 0), ('deflate.txt', 8), ('bzip2.txt', 12), ('lzma.txt', 14)):
            archive.writestr(zip_info(name, compress_type=method), b'method test ' * 50)
    with zipfile.ZipFile(out('zip64.zip'), 'w') as archive:
        with archive.open(zip_info('forced.txt'), 'w', force_zip64=True) as entry:
            entry.write(b'zip64 sizes ' * 30)

    tar = ['tar', '--sort=name', '--owner=mira:1000', '--group=users:100', '-C', folder]
    for form in ('v7', 'ustar', 'gnu', 'pax'):
        members = ['readme.txt', 'empty.txt', 'data'] if form == 'v7' else ['.']
        run([*tar, f'--format={form}', '-cf', out(f'{form}.tar'), *members], folder)
        # Two blocks of zeros are enough; the rest is only padding.
        data = read(f'{form}.tar').rstrip(b'\0')
        write(f'{form}.tar', padded(data) + bytes(1024))
    run(['bsdtar', '--format', 'pax', '-cf', out('libarchive.tar'), 'readme.txt', 'data'], folder)
    sparse = os.path.join(folder, 'sparse.bin')
    with open(sparse, 'wb') as handle:
        handle.seek(1 << 20)
        handle.write(b'middle')
        handle.truncate(3 << 20)
    os.utime(sparse, (STAMP, STAMP))
    run([*tar, '--format=gnu', '-S', '-cf', out('sparse-gnu.tar'), 'sparse.bin', 'readme.txt'], folder)
    run([*tar, '--format=pax', '-S', '-cf', out('sparse-pax.tar'), 'sparse.bin', 'readme.txt'], folder)
    os.remove(sparse)
    os.link(os.path.join(folder, 'readme.txt'), os.path.join(folder, 'same.txt'))
    run([*tar, '--format=ustar', '-cf', out('hardlink.tar'), 'readme.txt', 'same.txt'], folder)
    os.remove(os.path.join(folder, 'same.txt'))

    # More unpacked data than the reader holds at once, in entries of uneven sizes.
    large = io.BytesIO()
    with tarfile.open(fileobj=large, mode='w', format=tarfile.PAX_FORMAT) as archive:
        for index, count in enumerate((40000, 1, 23456, 0, 99999)):
            info = tarfile.TarInfo(f'part-{index}.txt')
            info.size, info.mtime, info.uname, info.gname = count * 7, STAMP, 'mira', 'users'
            archive.addfile(info, io.BytesIO(b'line %d\n' % index * count))
    # A link target too long for the header, in both ways of writing one, and owners by number only.
    for form, code in (('gnu', tarfile.GNU_FORMAT), ('pax', tarfile.PAX_FORMAT)):
        with tarfile.open(out(f'long-link-{form}.tar'), 'w', format=code) as archive:
            for name, target, owner, team in (('far', '/'.join(['folder'] * 30), 'mira', ''), ('near', 'readme.txt', '', 'users'), ('numbers', 'readme.txt', '', '')):
                info = tarfile.TarInfo(name)
                info.type, info.linkname, info.mtime, info.uid, info.gid, info.uname, info.gname = tarfile.SYMTYPE, target, STAMP, 501, 20, owner, team
                archive.addfile(info)
    write('large.tar.gz', gzip.compress(large.getvalue(), 9, mtime=0))
    write('plain.tar.gz', gzip.compress(read('ustar.tar'), 9, mtime=STAMP))
    named = io.BytesIO()
    with gzip.GzipFile('notes.txt', 'wb', 9, named, STAMP) as handle:
        handle.write(b'one member\n' * 100)
    write('named.gz', named.getvalue())
    write('members.gz', gzip.compress(b'first\n', mtime=0) + gzip.compress(b'second\n' * 50, mtime=0) + gzip.compress(b'', mtime=0))


def raw_zip(name, entries, before_directory=b'', backwards=False, wide_end=False, moved=0):
    """A ZIP written field by field: each entry is a dict, with bytes to put after it."""
    data = bytearray()
    directory = []
    for entry in entries:
        content = entry.get('content', b'x\n')
        crc, size, path = zlib.crc32(content), len(content), entry['name']
        flags = 8 if entry.get('descriptor') else 0
        numbers = (0, 0, 0) if flags else (crc, size, size)
        offset = entry.get('offset', len(data))
        extra = entry.get('extra', b'')
        data += struct.pack('<4s5H3I2H', b'PK\x03\x04', 20, flags, 0, 0x0841, 0x5c21, *numbers, len(path), 0) + path + content
        if flags:
            data += entry['descriptor'](crc, size)
        data += entry.get('after', b'')
        directory.append(struct.pack('<4s6H3I5H2I', b'PK\x01\x02', entry.get('host', 0) << 8 | 20, 20, flags, 0, 0x0841, 0x5c21, crc, size, size, len(path), len(extra), 0, 0, 0, entry.get('attributes', 0), offset) + path + extra)
    directory = b''.join(directory[::-1] if backwards else directory)
    data += before_directory
    end = struct.pack('<4s4H2IH', b'PK\x05\x06', 0, 0, len(entries), len(entries), len(directory), len(data), 0)
    if wide_end:
        # ZIP64: the real numbers in a record of their own, and where that is (moved: said wrong by this much).
        wide = struct.pack('<4sQ2H2I4Q', b'PK\x06\x06', 44, 45, 45, 0, 0, len(entries), len(entries), len(directory), len(data))
        locator = struct.pack('<4sIQI', b'PK\x06\x07', 0, len(data) + len(directory) + moved, 1)
        end = wide + locator + struct.pack('<4s4H2IH', b'PK\x05\x06', 0, 0, 0xffff, 0xffff, 0xffffffff, 0xffffffff, 0)
    write(name, bytes(data + directory + end))


def make_gaps():
    """What can lie between entries, and the extra fields that carry dates and names."""
    raw_zip('gap.zip', [{'name': b'a.txt', 'after': b'SECRET DATA'}, {'name': b'b.txt'}])
    raw_zip('backwards.zip', [{'name': b'first.txt'}, {'name': b'second.txt'}, {'name': b'third.txt'}], backwards=True)
    raw_zip('zip64-end.zip', [{'name': b'one.txt'}, {'name': b'two.txt', 'content': b'second\n'}], wide_end=True)
    raw_zip('zip64-end-moved.zip', [{'name': b'one.txt'}], wide_end=True, moved=9)
    raw_zip('gap-end.zip', [{'name': b'a.txt'}], before_directory=b'MORE SECRETS')
    raw_zip('zero-gap.zip', [{'name': b'a.txt', 'after': bytes(700)}, {'name': b'b.txt'}], before_directory=bytes(70000))
    raw_zip('late-gap.zip', [{'name': b'a.txt', 'after': bytes(70000) + b'!'}, {'name': b'b.txt'}])
    raw_zip('signed.apk.zip', [{'name': b'classes.dex'}], before_directory=bytes(40) + b'APK Sig Block 42')
    raw_zip('lost.zip', [{'name': b'a.txt'}, {'name': b'b.txt', 'offset': 5}, {'name': b'c.txt', 'offset': 1 << 20}])
    descriptors = {'plain': lambda crc, size: struct.pack('<3I', crc, size, size), 'signed': lambda crc, size: struct.pack('<4s3I', b'PK\x07\x08', crc, size, size),
                   'wide': lambda crc, size: struct.pack('<IQQ', crc, size, size), 'signed-wide': lambda crc, size: struct.pack('<4sIQQ', b'PK\x07\x08', crc, size, size)}
    raw_zip('descriptors.zip', [{'name': f'{name}.txt'.encode(), 'descriptor': make} for name, make in descriptors.items()])
    raw_zip('wrong-descriptor.zip', [{'name': b'a.txt', 'descriptor': lambda crc, size: struct.pack('<3I', crc, size, size + 1)}, {'name': b'b.txt'}])
    ticks = (STAMP + 11644473600) * 10 ** 7
    ntfs = struct.pack('<2HI2H3Q', 0x000a, 32, 0, 1, 24, ticks, 0, 0)
    better = '\u015feker.txt'.encode()
    unicode_path = lambda name, check: struct.pack('<2HBI', 0x7075, 5 + len(better), 1, check) + better
    later = struct.pack('<2HBi', 0x5455, 5, 1, STAMP + 86400)
    raw_zip('dates.zip', [{'name': b'ntfs-then-unix', 'extra': ntfs + later}, {'name': b'unix-then-ntfs', 'extra': later + ntfs}, {'name': b'access-only', 'extra': struct.pack('<2HBi', 0x5455, 5, 2, STAMP)},
                          {'name': b'other-ntfs-tag', 'extra': struct.pack('<2HI2H3Q', 0x000a, 32, 0, 2, 24, ticks, 0, 0)}, {'name': b'short-ntfs', 'extra': struct.pack('<2HI2HQ', 0x000a, 16, 0, 1, 8, ticks)},
                          {'name': b'before-1970', 'extra': struct.pack('<2HBi', 0x5455, 5, 1, -86400)}])
    raw_zip('hosts.zip', [{'name': b'unix', 'host': 3, 'attributes': 0o100640 << 16}, {'name': b'mac', 'host': 19, 'attributes': 0o100600 << 16}, {'name': b'unix-none', 'host': 3}, {'name': b'dos', 'host': 0, 'attributes': 0o100640 << 16},
                          {'name': b'dos-folder', 'host': 0, 'attributes': 16, 'content': b''}, {'name': b'unix-16', 'host': 3, 'attributes': 16, 'content': b''}])
    # Names in the old DOS character set, without the flag for UTF-8.
    raw_zip('letters.zip', [{'name': bytes(range(start, start + 16))} for start in range(128, 256, 16)])
    raw_zip('extras.zip', [{'name': b'ntfs.txt', 'extra': struct.pack('<2H', 0x6666, 3) + b'abc' + ntfs}, {'name': b'old.txt', 'extra': unicode_path(b'old.txt', zlib.crc32(b'old.txt'))},
                           {'name': b'stale.txt', 'extra': unicode_path(b'stale.txt', 1)}, {'name': b'\x87a\x8b\xe1.txt'}, {'name': b'cut.txt', 'extra': struct.pack('<2H', 0x5455, 9) + b'\1'}])


def make_hostile():
    """Archives made to harm or to mislead whoever unpacks them."""
    link = zip_info('link', external_attr=0o120777 << 16, compress_type=0)
    make_zip('hostile-names.zip', [
        (zip_info('../../etc/cron.d/job'), b'x'), (zip_info('/etc/passwd'), b'x'), (zip_info('C:/Windows/evil.dll'), b'x'),
        (zip_info('a/../../b.txt'), b'x'), (zip_info('safe/../fine.txt'), b'x'), (zip_info('invoice.pdf.exe'), b'x'),
        (zip_info('photo.jpg            .scr'), b'x'), (zip_info('cod\u202egpj.exe'), b'x'), (zip_info('line\nbreak.txt'), b'x'),
        (zip_info('CON.txt'), b'x'), (zip_info('README'), b'x'), (zip_info('readme'), b'x'), (zip_info('inner.zip'), b'x'), (zip_info('ordinary.txt'), b'x')])
    make_zip('hostile-links.zip', [(link, b'../../outside'), (zip_info('link/planted.txt'), b'x'),
                                   (zip_info('near', external_attr=0o120777 << 16), b'ordinary.txt'), (zip_info('ordinary.txt'), b'x')])
    with warnings.catch_warnings():
        warnings.simplefilter('ignore')
        make_zip('duplicate.zip', [(zip_info('same.txt'), b'first'), (zip_info('same.txt'), b'second')])
    make_zip('prefix.zip', [(zip_info('a.txt'), b'after a program\n')], prefix=b'#!/bin/sh\nexit 0\n')
    make_zip('comment.zip', [(zip_info('a.txt', comment=b'about a'), b'a\n')], comment=b'the archive comment')
    write('trailing.zip', read('comment.zip') + b'MORE DATA AFTER THE END')
    make_zip('bomb.zip', [(zip_info('zeros.bin'), bytes(12 << 20))])
    # Two directories in one file: programs disagree on which one counts.
    inner = read('comment.zip')
    make_zip('two-ends.zip', [(zip_info('shown.txt'), b'shown\n')], comment=inner)
    # The entry's own header names another file.
    data = bytearray(read('comment.zip'))
    data[30:35] = b'b.txt'
    write('mismatch.zip', bytes(data))
    make_gaps()
    # The directory lists the first entry only; the second is still there.
    make_zip('hidden.zip', [(zip_info('shown.txt'), b'shown\n'), (zip_info('hidden.txt'), b'hidden\n')])
    data = read('hidden.zip')
    end = data.rindex(b'PK\x05\x06')
    start = struct.unpack('<I', data[end + 16:end + 20])[0]
    second = data.index(b'PK\x01\x02', start + 4)
    directory = data[start:second]
    write('hidden.zip', data[:start] + directory + struct.pack('<4s4H2IH', b'PK\x05\x06', 0, 0, 1, 1, len(directory), start, 0))
    # The end record states a directory size that covers only its last entry.
    make_zip('directory-size.zip', [(zip_info('one.txt'), b'1\n'), (zip_info('two.txt'), b'2\n')])
    data = read('directory-size.zip')
    end = data.rindex(b'PK\x05\x06')
    write('directory-size.zip', data[:end + 12] + struct.pack('<I', end - data.rindex(b'PK\x01\x02')) + data[end + 16:])
    # Two directory records for the same data, as overlapping bombs have.
    data = read('comment.zip')
    end = data.rindex(b'PK\x05\x06')
    start = struct.unpack('<I', data[end + 16:end + 20])[0]
    directory = data[start:end]
    write('overlap.zip', data[:start] + directory + directory.replace(b'a.txt', b'b.txt') + struct.pack('<4s4H2IH', b'PK\x05\x06', 0, 0, 2, 2, 2 * len(directory), start, 0))
    # One changed byte in stored data: only the checksum shows it.
    make_zip('bad-crc.zip', [(zip_info('good.txt', compress_type=0), b'good\n'), (zip_info('bad.txt', compress_type=0), b'original\n')])
    write('bad-crc.zip', read('bad-crc.zip').replace(b'original\n', b'0riginal\n'))
    # Sizes that promise less than the data holds.
    make_zip('bad-size.zip', [(zip_info('small.txt'), b'z' * 5000)])
    write('bad-size.zip', read('bad-size.zip').replace(struct.pack('<I', 5000), struct.pack('<I', 50)))

    write('hostile.tar', tar_header(b'../up.txt', 2) + padded(b'x\n') + tar_header(b'out', 0, b'2', link=b'/etc') + tar_header(b'out/passwd', 2) + padded(b'x\n')
          + tar_header(b'root', 2, mode=b'0004755') + padded(b'x\n') + tar_header(b'null', 0, b'3') + tar_header(b'hard', 0, b'1', link=b'../../shadow') + bytes(1024))
    write('base256.tar', tar_header(b'binary-size.txt', number=b'\x80' + (5).to_bytes(11, 'big')) + padded(b'five\n') + bytes(1024))
    # Sizes on entries that have no data must not move the reader on.
    write('sizes-without-data.tar', b''.join(tar_header(name, 5, kind, link=b'x') for name, kind in ((b'link', b'2'), (b'hard', b'1'), (b'pipe', b'6'), (b'folder/', b'5'), (b'disk', b'4')))
          + tar_header(b'after.txt', 2) + padded(b'z\n') + bytes(1024))
    # Sizes octal digits cannot hold, a date before 1970, and pax records that are not.
    write('huge.tar', tar_header(b'huge.bin', number=b'\x80' + (9 * 2 ** 33).to_bytes(11, 'big')) + bytes(512))
    write('bad-pax.tar', tar_header(b'pax', 9, b'x') + padded(b'nonsense!') + tar_header(b'a.txt', 2) + padded(b'a\n') + bytes(1024))
    write('bad-pax-length.tar', tar_header(b'pax', 11, b'x') + padded(b'99 path=a.b') + tar_header(b'a.txt', 2) + padded(b'a\n') + bytes(1024))
    write('mixed.tar', tar_header(b'old/', 0, b'\0', magic=b'') + tar_header(b'file', 2, prefix=b'under/a/prefix') + padded(b'a\n') + tar_header(b'pax', 12, b'g') + padded(pax_record(b'uname=me'))
          + tar_header(b'pax', 19, b'x') + padded(pax_record(b'path=from pax/a')) + tar_header(b'ignored', 2) + padded(b'b\n') + tar_header(b'next', 2) + padded(b'c\n') + bytes(1024))
    good = tar_header(b'a.txt', 2) + padded(b'a\n')
    write('no-end.tar', good)
    # 64,000 folders deep in a few hundred bytes, which once froze the page.
    deep = io.BytesIO()
    with tarfile.open(fileobj=deep, mode='w', format=tarfile.PAX_FORMAT) as archive:
        archive.addfile(tarfile.TarInfo('a/' * 64000 + 'x'))
    write('deep.tar.gz', gzip.compress(deep.getvalue(), mtime=0))
    write('cut.tar', tar_header(b'big.bin', 5000) + bytes(700))
    write('damaged.tar', good + b'\1' + tar_header(b'b.txt', 2)[1:] + padded(b'b\n') + bytes(1024))
    write('trailing.tar', good + bytes(1024) + b'extra')
    packed = read('named.gz')
    write('bad-crc.gz', packed[:-8] + bytes([packed[-8] ^ 1]) + packed[-7:])
    write('bad-size.gz', packed[:-4] + struct.pack('<I', 7))
    write('cut.gz', read('plain.tar.gz')[:-200])
    write('trailing.gz', packed + b'not gzip')
    write('padded.gz', packed + bytes(100))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def expected_zip(name):
    with zipfile.ZipFile(out(name)) as archive:
        entries = []
        for info in archive.infolist():
            entry = {'path': info.filename if info.flag_bits & 0x800 or info.filename.isascii() else info.filename.encode('cp437').decode('utf-8'),
                     'size': info.file_size, 'packed': info.compress_size, 'crc': info.CRC, 'method': info.compress_type,
                     'dos': '%04d-%02d-%02d %02d:%02d:%02d' % info.date_time, 'comment': info.comment.decode(), 'directory': info.is_dir(), 'encrypted': bool(info.flag_bits & 1)}
            if not entry['encrypted']:
                try:
                    entry['sha256'] = digest(archive.read(info))
                except Exception as error:  # what the checks must also refuse
                    entry['error'] = type(error).__name__
            entries.append(entry)
        return {'comment': archive.comment.decode('latin-1'), 'entries': entries}


def expected_tar(name):
    entries = []
    kinds = {tarfile.DIRTYPE: 'directory', tarfile.SYMTYPE: 'symlink', tarfile.LNKTYPE: 'hardlink', tarfile.CHRTYPE: 'device', tarfile.BLKTYPE: 'device'}
    with tarfile.open(out(name)) as archive:
        for info in archive:
            entry = {'path': info.name, 'size': info.size, 'mode': info.mode, 'mtime': int(info.mtime), 'type': kinds.get(info.type, 'file'),
                     'link': info.linkname, 'owner': f'{info.uname or info.uid}/{info.gname or info.gid}'}
            if info.isreg() and not info.issparse():
                entry['sha256'] = digest(archive.extractfile(info).read())
            entry['sparse'] = info.issparse()
            entries.append(entry)
    return {'entries': entries}


def main():
    warnings.filterwarnings('ignore', 'Overlapped entries')
    with tempfile.TemporaryDirectory() as folder:
        tree(folder)
        make_archives(folder)
    make_hostile()
    expected = {'cp437': bytes(range(128, 256)).decode('cp437'), 'zip': {}, 'tar': {}, 'gzip': {}}
    for name in sorted(os.listdir(HERE)):
        if name in ('directory-size.zip', 'lost.zip', 'extras.zip', 'dates.zip', 'hosts.zip', 'zip64-end-moved.zip', 'letters.zip'):
            continue  # read differently by zipfile, or built wrong; the suite states what is in them
        if name.endswith('.zip'):
            expected['zip'][name] = expected_zip(name)
        elif name.endswith(('.tar', '.tar.gz')) and not name.startswith(('cut', 'deep', 'damaged', 'sizes', 'huge', 'bad-pax', 'mixed')):
            expected['tar'][name] = expected_tar(name)
        elif name in ('named.gz', 'members.gz', 'padded.gz'):
            data = gzip.decompress(read(name))
            expected['gzip'][name] = {'size': len(data), 'sha256': digest(data)}
    with open(out('expected.json'), 'w', encoding='utf-8') as handle:
        json.dump(expected, handle, indent=1)
        handle.write('\n')


if __name__ == '__main__':
    main()
