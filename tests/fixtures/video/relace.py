#!/usr/bin/env python3
"""Rewrite a Matroska file from ffmpeg with its sound frames laced.

    python3 relace.py in.mkv out.mkv

ffmpeg never laces, so this joins every three sound SimpleBlocks of a
cluster into one block, taking Xiph, fixed-size and EBML lacing in turn.
The header, Info and Tracks are copied; the clusters are written again, without
their CRC-32, in a Segment of unknown size, without SeekHead or Cues.
"""
import sys


def read_id(data, at):
    first = data[at]
    length = 1
    while not first & (0x80 >> (length - 1)):
        length += 1
    return int.from_bytes(data[at:at + length], 'big'), at + length


def read_size(data, at):
    first = data[at]
    length = 1
    while not first & (0x80 >> (length - 1)):
        length += 1
    value = first & (0xff >> length)
    for byte in data[at + 1:at + length]:
        value = (value << 8) | byte
    unknown = value == (1 << (7 * length)) - 1
    return (None if unknown else value), at + length


def elements(data, start, end):
    at = start
    while at < end:
        ident, body = read_id(data, at)
        size, body = read_size(data, body)
        stop = end if size is None else body + size
        yield ident, at, body, stop
        at = stop


def vint(value):
    for length in range(1, 9):
        if value < (1 << (7 * length)) - 1:
            return ((1 << (7 * length)) | value).to_bytes(length, 'big')
    raise ValueError(value)


def element(ident, body):
    head = ident.to_bytes((ident.bit_length() + 7) // 8, 'big')
    return head + vint(len(body)) + body


def lace(blocks, kind):
    """blocks: (header, frame) pairs of one track; the first header is kept."""
    frames = [frame for _, frame in blocks]
    header = bytearray(blocks[0][0])
    header[3] = (header[3] & ~0x06) | (kind << 1)
    out = bytes(header) + bytes([len(frames) - 1])
    if kind == 1:  # Xiph
        for frame in frames[:-1]:
            out += b'\xff' * (len(frame) // 255) + bytes([len(frame) % 255])
    elif kind == 3:  # EBML: the first size, then signed differences
        out += vint(len(frames[0]))
        for previous, frame in zip(frames, frames[1:-1]):
            difference = len(frame) - len(previous)
            out += vint(difference + (1 << 6) - 1) if abs(difference) < 63 else vint(difference + (1 << 13) - 1)
    elif kind == 2 and len({len(frame) for frame in frames}) != 1:
        raise ValueError('fixed lacing needs frames of one size')
    return out + b''.join(frames)


def main():
    source, target = sys.argv[1:3]
    data = open(source, 'rb').read()
    (_, header_start, _, header_end), (segment_id, _, body, end) = list(elements(data, 0, len(data)))[:2]
    assert segment_id == 0x18538067
    kept, clusters, sound = [], [], None
    for ident, start, inner, stop in elements(data, body, end):
        if ident == 0x1549A966:  # Info
            kept.append(data[start:stop])
        elif ident == 0x1654AE6B:  # Tracks
            kept.append(data[start:stop])
            for kind, _, entry, entry_end in elements(data, inner, stop):
                if kind != 0xAE:  # TrackEntry; ffmpeg also writes a CRC-32
                    continue
                fields = {i: data[b:s] for i, _, b, s in elements(data, entry, entry_end)}
                if int.from_bytes(fields[0x83], 'big') == 2:
                    sound = int.from_bytes(fields[0xD7], 'big')
        elif ident == 0x1F43B675:  # Cluster
            clusters.append((inner, stop))
    turn = 0
    out = []
    for inner, stop in clusters:
        parts, pending = [], []

        def flush():
            nonlocal turn
            if len(pending) == 3:
                parts.append(element(0xA3, lace(pending, (1, 2, 3)[turn % 3])))
                turn += 1
            else:
                parts.extend(element(0xA3, header + frame) for header, frame in pending)
            pending.clear()

        for ident, start, block, block_end in elements(data, inner, stop):
            if ident == 0xA3 and data[block] & 0x7f == sound and not data[block + 3] & 0x06:
                pending.append((data[block:block + 4], data[block + 4:block_end]))
                if len(pending) == 3:
                    flush()
            elif ident != 0xBF:  # a CRC-32 would no longer match
                flush()
                parts.append(data[start:block_end])
        flush()
        out.append(element(0x1F43B675, b''.join(parts)))
    segment = b'\x18\x53\x80\x67\x01\xff\xff\xff\xff\xff\xff\xff' + b''.join(kept) + b''.join(out)
    open(target, 'wb').write(data[header_start:header_end] + segment)
    print(f'{target}: {turn} laced sound blocks')


if __name__ == '__main__':
    main()
