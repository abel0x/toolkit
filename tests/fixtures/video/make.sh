#!/bin/bash
# Make the small videos tests/tool-vectors.mjs converts to MP4, and
# expected.json, what ffprobe reads from them. Needs ffmpeg with libx264,
# libx265, libaom, libvpx, libopus and libmp3lame, and Python 3.
#   tests/fixtures/video/make.sh
# Encoders change between versions, so the files are kept in the repository
# and this script is only needed to add one.
set -euo pipefail
cd "$(dirname "$0")"
F=(-hide_banner -loglevel error -y)
O=(-map_metadata -1 -fflags +bitexact)
V=(-f lavfi -i testsrc2=size=160x90:rate=10:duration=1.5)
A48=(-f lavfi -i sine=frequency=440:sample_rate=48000:duration=1.5)
A44=(-f lavfi -i sine=frequency=440:sample_rate=44100:duration=1.5)
X264=(-c:v libx264 -preset veryfast -bf 2 -g 5 -pix_fmt yuv420p)
AAC=(-c:a aac -b:a 48k -ac 2)
ffmpeg "${F[@]}" "${V[@]}" "${A44[@]}" "${O[@]}" "${X264[@]}" "${AAC[@]}" h264-aac.mkv
ffmpeg "${F[@]}" "${V[@]}" "${A48[@]}" "${O[@]}" -c:v libx265 -preset ultrafast -x265-params bframes=2:keyint=5:log-level=error -pix_fmt yuv420p -c:a libopus -b:a 32k hevc-opus.mkv
ffmpeg "${F[@]}" "${V[@]}" "${A44[@]}" "${O[@]}" -c:v libaom-av1 -cpu-used 8 -g 5 -pix_fmt yuv420p -c:a libmp3lame -b:a 64k -ac 1 av1-mp3.mkv
ffmpeg "${F[@]}" "${V[@]}" "${A48[@]}" "${O[@]}" -c:v libvpx-vp9 -deadline realtime -g 5 -pix_fmt yuv420p10le -c:a libopus -b:a 32k vp9-10bit-opus.webm
ffmpeg "${F[@]}" "${V[@]}" "${A44[@]}" "${O[@]}" "${X264[@]}" "${AAC[@]}" h264-aac.mov
ffmpeg "${F[@]}" "${V[@]}" "${A44[@]}" "${O[@]}" "${X264[@]}" "${AAC[@]}" -movflags frag_keyframe+empty_moov+default_base_moof fragmented.mp4
# Sound and a picture an MP4 cannot hold: PCM is left out, ProRes refused.
ffmpeg "${F[@]}" -f lavfi -i testsrc2=size=160x90:rate=10:duration=0.5 -f lavfi -i sine=frequency=440:sample_rate=8000:duration=0.5 "${O[@]}" -c:v libx264 -preset veryfast -g 5 -pix_fmt yuv420p -c:a pcm_s16le pcm-sound.mov
ffmpeg "${F[@]}" -f lavfi -i testsrc2=size=160x90:rate=10:duration=0.2 "${O[@]}" -c:v prores_ks -profile:v proxy prores.mov
# Constant-size Opus packets, so every kind of lacing can be used on them.
ffmpeg "${F[@]}" "${V[@]}" "${A48[@]}" "${O[@]}" -c:v libx264 -preset veryfast -bf 0 -g 5 -pix_fmt yuv420p -c:a libopus -b:a 32k -vbr off unlaced.mkv
python3 relace.py unlaced.mkv laced.mkv
python3 expected.py
rm unlaced.mkv
