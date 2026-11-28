#!/usr/bin/env python3
"""Speech to text for a clip (11-28). Writes [[start, end, text], ...] segments.
   python tools/transcribe.py clip.m4a out.json [small|turbo]
Apple MLX Whisper (office Mac and GitHub's Mac server, tested 11-28), faster-whisper as a fallback where MLX is not installed. "small" = fast model for reading what a clip is about, "turbo" = large-v3-turbo, the subtitle model."""
import json, sys

src, out = sys.argv[1], sys.argv[2]
size = sys.argv[3] if len(sys.argv) > 3 else 'small'
try:
    import mlx_whisper
    repo = 'mlx-community/whisper-large-v3-turbo' if size == 'turbo' else 'mlx-community/whisper-small.en-mlx'
    r = mlx_whisper.transcribe(src, path_or_hf_repo=repo, language='en', verbose=None)
    segs = [[round(s['start'], 1), round(s['end'], 1), s['text'].strip()] for s in r['segments']]
except ImportError:
    from faster_whisper import WhisperModel
    m = WhisperModel('large-v3-turbo' if size == 'turbo' else 'small.en', device='cpu', compute_type='int8')
    parts, _ = m.transcribe(src, language='en', vad_filter=True)
    segs = [[round(s.start, 1), round(s.end, 1), s.text.strip()] for s in parts]
json.dump(segs, open(out, 'w'))
print(len(segs), 'segments')
