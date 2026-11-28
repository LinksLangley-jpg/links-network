#!/usr/bin/env python3
"""Word timestamps for a clip (2026-11-10; 11-28: also runs without Apple MLX).
   python tools/words.py clip.mp4 out.json [place names]
Writes [[start, end, word], ...] in clip seconds. Model = whisper large-v3-turbo: Apple MLX (office Mac and GitHub's Mac server,
tested 11-28), faster-whisper as a fallback where MLX is not installed."""
import json, sys
PLACES = ('Calgary, YYC, Edmonton, YEG, St. Albert, Sherwood Park, Strathcona County, Airdrie, Cochrane, Okotoks, Chestermere, '
          'Montreal, Laval, Longueuil, Gatineau, SPVM, Alberta, Quebec, Danielle Smith.')
prompt = PLACES + ' ' + (sys.argv[3] if len(sys.argv) > 3 else '')
try:
    import mlx_whisper
    r = mlx_whisper.transcribe(sys.argv[1], path_or_hf_repo='mlx-community/whisper-large-v3-turbo', word_timestamps=True,
                               initial_prompt=prompt, language='en', condition_on_previous_text=False)
    words = [[round(w['start'], 2), round(w['end'], 2), w['word'].strip()] for s in r.get('segments', []) for w in s.get('words', [])]
except ImportError:
    from faster_whisper import WhisperModel
    m = WhisperModel('large-v3-turbo', device='cpu', compute_type='int8')
    segs, _ = m.transcribe(sys.argv[1], word_timestamps=True, initial_prompt=prompt, language='en', condition_on_previous_text=False)
    words = [[round(w.start, 2), round(w.end, 2), w.word.strip()] for s in segs for w in (s.words or [])]
json.dump(words, open(sys.argv[2], 'w'))
print(len(words), 'words')
