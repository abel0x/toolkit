#!/usr/bin/env python3
"""Write expected.json: what ffprobe reads from each video here.

For every picture and sound track: the codec; the sample entry ffmpeg writes
when it copies the track into an MP4 (-c copy, HEVC as hvc1), with the type and the first
16 hex digits of the SHA-256 of its decoder configuration box (avcC, hvcC,
av1C, vpcC or dOps; of esds only the object type and decoder-specific info); and each packet in decode order as [presentation
time in microseconds, 1 for a keyframe, the first 16 hex digits of its
SHA-256]. laced.mkv is read from unlaced.mkv, which holds the same packets
unlaced.
"""
import hashlib
import json
import os
import struct
import subprocess
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = ['h264-aac.mkv', 'hevc-opus.mkv', 'av1-mp3.mkv', 'vp9-10bit-opus.webm', 'h264-aac.mov', 'fragmented.mp4', 'laced.mkv']


def children(data, start, end):
    while start + 8 <= end:
        size, kind = struct.unpack('>I4s', data[start:start + 8])
        yield kind.decode('latin-1'), start + 8, start + size
        start += size


def find(data, start, end, path):
    for kind, body, stop in children(data, start, end):
        if kind == path[0]:
            if len(path) == 1:
                yield body, stop
            else:
                yield from find(data, body, stop, path[1:])


def decoding_part(kind, payload):
    """For esds only the object type and decoder-specific info: its bit rates vary."""
    if kind != 'esds':
        return payload
    tags, at = {}, 4
    while at < len(payload):
        tag = payload[at]
        at += 1
        size = 0
        for _ in range(4):
            byte = payload[at]
            at += 1
            size = (size << 7) | (byte & 0x7f)
            if not byte & 0x80:
                break
        tags[tag] = payload[at:at + size]
        at = at + 3 if tag == 3 else at + 13 if tag == 4 else at + size
    return bytes([tags[4][0]]) + tags.get(5, b'')


def entries(source, hevc):
    """The sample entry type and configuration box of each track ffmpeg copies to an MP4.

    HEVC as hvc1, the entry Safari needs, which marks the parameter sets complete.
    """
    with tempfile.TemporaryDirectory() as work:
        target = os.path.join(work, 'copy.mp4')
        tag = ['-tag:v', 'hvc1'] if hevc else []
        subprocess.run(['ffmpeg', '-v', 'error', '-i', source, '-map', '0:v', '-map', '0:a', '-c', 'copy', *tag, target], cwd=HERE, check=True)
        data = open(target, 'rb').read()
    out = []
    for body, stop in find(data, 0, len(data), ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd']):
        entry = body + 8
        size, kind = struct.unpack('>I4s', data[entry:entry + 8])
        kind = kind.decode('latin-1')
        fixed = 78 if kind in ('avc1', 'hvc1', 'hev1', 'av01', 'vp09') else 28
        configs = [(k, data[b:e]) for k, b, e in children(data, entry + 8 + fixed, entry + size) if k in ('avcC', 'hvcC', 'av1C', 'vpcC', 'esds', 'dOps')]
        out.append([kind, configs[0][0], hashlib.sha256(decoding_part(*configs[0])).hexdigest()[:16]])
    return out


def probe(name):
    source = 'unlaced.mkv' if name == 'laced.mkv' else name
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-show_packets', '-show_data_hash', 'SHA256', '-of', 'json', source],
                         cwd=HERE, check=True, capture_output=True, text=True).stdout
    info = json.loads(out)
    tracks = []
    copied = iter(entries(source, any(stream['codec_name'] == 'hevc' for stream in info['streams'])))
    for stream in info['streams']:
        if stream['codec_type'] not in ('video', 'audio'):
            continue
        packets = [p for p in info['packets'] if p['stream_index'] == stream['index']]
        tracks.append({
            'kind': stream['codec_type'],
            'codec': stream['codec_name'],
            'entry': next(copied),
            'packets': [[round(float(p['pts_time']) * 1e6), 1 if 'K' in p['flags'] else 0, p['data_hash'].split(':')[1][:16]] for p in packets]
        })
    return tracks


def main():
    expected = {name: probe(name) for name in FILES}
    with open(os.path.join(HERE, 'expected.json'), 'w', encoding='utf-8') as out:
        json.dump(expected, out, separators=(',', ':'))
        out.write('\n')
    print('expected.json:', ', '.join(f'{name} {"+".join(str(len(t["packets"])) for t in tracks)}' for name, tracks in expected.items()))


if __name__ == '__main__':
    main()
